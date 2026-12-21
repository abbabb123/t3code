/**
 * ext · team-service：临时编队业务唯一入口。
 * 角色 md 解析校验、调用方标识、成员/任务板状态机、回执与失败升级、终态收口都在这里；
 * 低层持久化见 store/team.ts，不把 ExtStore 句柄泄给调用方。
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  CALLER_KINDS,
  canTransitionMember,
  canTransitionTask,
  ESCALATION_REASONS,
  isCallerKind,
  isMemberKind,
  MEMBER_KINDS,
  newEscalationId,
  newMemberId,
  newTaskId,
  newTeamId,
  parseRoleMarkdown,
  RECEIPT_OUTCOMES,
  TASK_STATUSES,
  type CallerKind,
  type EscalationReason,
  type MemberKind,
  type MemberReceipt,
  type ReceiptOutcome,
  type RoleDefinition,
  type RoleLoadError,
  type TeamCall,
  type TeamEscalation,
  type TeamMember,
  type TeamTask,
  type TeamView,
} from "../domain/team.ts";
import {
  getMember,
  getTask,
  getTeam as storeGetTeam,
  insertEscalation,
  insertMember,
  insertTask,
  insertTeam,
  listEscalations,
  listMembers,
  listTasks,
  listTeams as storeListTeams,
  updateMember,
  updateTask,
  updateTeam,
} from "../store/team.ts";
import { openExtStore, type ExtStore } from "../store/sqlite.ts";
import { receiptPathFor, readWorkerReceipt, type WorkerReceipt } from "./teamWorker.ts";

export class TeamNotFoundError extends Error {
  readonly _tag = "TeamNotFoundError";

  constructor(readonly teamId: string) {
    super(`team not found: ${teamId}`);
    this.name = "TeamNotFoundError";
  }
}

export class TeamValidationError extends Error {
  readonly _tag = "TeamValidationError";

  constructor(message: string) {
    super(message);
    this.name = "TeamValidationError";
  }
}

export class TeamRoleNotFoundError extends Error {
  readonly _tag = "TeamRoleNotFoundError";

  constructor(readonly roleName: string) {
    super(`team role not found: ${roleName}`);
    this.name = "TeamRoleNotFoundError";
  }
}

export class TeamRoleValidationError extends Error {
  readonly _tag = "TeamRoleValidationError";

  constructor(message: string) {
    super(message);
    this.name = "TeamRoleValidationError";
  }
}

export interface FormMemberInput {
  readonly roleName: string;
  readonly kind?: string;
  readonly botId?: string | null;
}

export interface FormTaskInput {
  readonly title: string;
  readonly description?: string;
  readonly roleName?: string;
}

export interface FormTeamInput {
  readonly callerKind: string;
  readonly callerId: string;
  readonly projectDir: string;
  readonly members: ReadonlyArray<FormMemberInput>;
  readonly tasks?: ReadonlyArray<FormTaskInput>;
  readonly note?: string | null;
}

export interface ReceiptInput {
  readonly outcome: string;
  readonly summary: string;
  readonly artifacts?: ReadonlyArray<string>;
}

export interface TeamDispatchInput {
  readonly memberId: string;
  readonly roleName: string;
  readonly prompt: string;
  readonly tools: ReadonlyArray<string>;
  readonly model: string | null;
  readonly permissionMode: string;
  readonly kind: MemberKind;
  readonly botId: string | null;
  readonly projectDir: string;
}

/**
 * 执行器边界：可注入真实本机子进程执行器，或由 serve 进程装配核心线程执行器
 * （ThreadLaunchService 起真实线程，终态写成员回执，由扫描链路收编）。
 */
export interface TeamExecutor {
  dispatch(input: TeamDispatchInput): { readonly externalRef: string | null };
}

function rolesDir(projectDir: string): string {
  return NodePath.join(projectDir, ".t3", "team", "roles");
}

function resolveProjectDir(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) throw new TeamValidationError("projectDir must not be empty");
  return NodePath.resolve(trimmed);
}

function sanitizeRoleName(roleName: string): string {
  const trimmed = roleName.trim();
  if (trimmed.length === 0) throw new TeamValidationError("roleName must not be empty");
  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed === "..") {
    throw new TeamValidationError(`invalid roleName: ${roleName}`);
  }
  return trimmed;
}

function withStore<T>(stateDir: string, use: (store: ExtStore) => T): T {
  const store = openExtStore(stateDir);
  try {
    return use(store);
  } finally {
    store.close();
  }
}

export function listRoles(
  projectDir: string,
): { readonly roles: ReadonlyArray<RoleDefinition>; readonly errors: ReadonlyArray<RoleLoadError> } {
  const dir = rolesDir(resolveProjectDir(projectDir));
  if (!NodeFS.existsSync(dir)) return { roles: [], errors: [] };
  const entries = NodeFS.readdirSync(dir, { withFileTypes: true });
  const roles: RoleDefinition[] = [];
  const errors: RoleLoadError[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const sourcePath = NodePath.join(dir, entry.name);
    try {
      const raw = NodeFS.readFileSync(sourcePath, "utf8");
      roles.push(parseRoleMarkdown(sourcePath, raw));
    } catch (error) {
      errors.push({ file: entry.name, message: (error as Error).message });
    }
  }
  return { roles, errors };
}

export function readRole(projectDir: string, rawRoleName: string): RoleDefinition {
  const roleName = sanitizeRoleName(rawRoleName);
  const sourcePath = NodePath.join(rolesDir(resolveProjectDir(projectDir)), `${roleName}.md`);
  if (!NodeFS.existsSync(sourcePath)) throw new TeamRoleNotFoundError(roleName);
  try {
    return parseRoleMarkdown(sourcePath, NodeFS.readFileSync(sourcePath, "utf8"));
  } catch (error) {
    throw new TeamRoleValidationError((error as Error).message);
  }
}

function view(store: ExtStore, teamId: string): TeamView {
  const team = storeGetTeam(store, teamId);
  if (team === null) throw new TeamNotFoundError(teamId);
  return {
    team,
    members: listMembers(store, teamId),
    tasks: listTasks(store, teamId),
    escalations: listEscalations(store, teamId),
  };
}

export function listTeams(stateDir: string): ReadonlyArray<TeamCall> {
  return withStore(stateDir, (store) => storeListTeams(store));
}

export function getTeam(stateDir: string, teamId: string): TeamView {
  return withStore(stateDir, (store) => view(store, teamId));
}

export function formTeam(
  stateDir: string,
  input: FormTeamInput,
  executor?: TeamExecutor,
): TeamView {
  if (!isCallerKind(input.callerKind)) {
    throw new TeamValidationError(`callerKind must be one of: ${CALLER_KIND_LIST}`);
  }
  const callerId = input.callerId.trim();
  if (callerId.length === 0) throw new TeamValidationError("callerId must not be empty");
  const projectDir = resolveProjectDir(input.projectDir);
  if (input.members.length === 0) throw new TeamValidationError("at least one member is required");

  const now = new Date().toISOString();
  const teamId = newTeamId();
  const team: TeamCall = {
    id: teamId,
    callerKind: input.callerKind,
    callerId,
    projectDir,
    status: "active",
    note: input.note ?? null,
    createdAt: now,
    finishedAt: null,
  };

  const members: TeamMember[] = input.members.map((memberInput, index) => {
    const roleName = sanitizeRoleName(memberInput.roleName);
    const role = readRole(projectDir, roleName);
    const kind: MemberKind = memberInput.kind === undefined ? "thread" : memberInput.kind;
    if (!isMemberKind(kind)) {
      throw new TeamValidationError(`member kind must be one of: ${MEMBER_KIND_LIST}`);
    }
    const botId = kind === "bot" ? (memberInput.botId ?? "").trim() : null;
    if (kind === "bot" && botId.length === 0) {
      throw new TeamValidationError(`bot member ${roleName} requires botId`);
    }
    const member: TeamMember = {
      id: newMemberId(),
      teamId,
      roleName,
      kind,
      botId,
      externalRef: null,
      status: "pending",
      receipt: null,
      createdAt: now,
      updatedAt: now,
    };
    const dispatchRef = executor?.dispatch({
      memberId: member.id,
      roleName,
      prompt: role.prompt,
      tools: role.tools,
      model: role.model,
      permissionMode: role.permissionMode,
      kind,
      botId,
      projectDir,
    });
    return { ...member, externalRef: dispatchRef?.externalRef ?? null };
  });

  const taskInputs = input.tasks ?? [];
  const tasks: TeamTask[] =
    taskInputs.length > 0
      ? taskInputs.map((taskInput, index) => {
          const title = taskInput.title.trim();
          if (title.length === 0) throw new TeamValidationError("task title must not be empty");
          const fallbackRole = members[index]?.roleName ?? members[0]?.roleName ?? "";
          const roleName = (taskInput.roleName ?? fallbackRole).trim();
          const assignee = members.find((member) => member.roleName === roleName);
          return {
            id: newTaskId(),
            teamId,
            title,
            description: (taskInput.description ?? "").trim(),
            roleName,
            assigneeMemberId: assignee?.id ?? null,
            status: "todo" as const,
            receiptSummary: null,
            receiptArtifacts: [],
            receiptAt: null,
            createdAt: now,
            updatedAt: now,
          };
        })
      : members.map((member) => ({
          id: newTaskId(),
          teamId,
          title: `完成 ${member.roleName} 职责`,
          description: "",
          roleName: member.roleName,
          assigneeMemberId: member.id,
          status: "todo" as const,
          receiptSummary: null,
          receiptArtifacts: [],
          receiptAt: null,
          createdAt: now,
          updatedAt: now,
        }));

  return withStore(stateDir, (store) => {
    insertTeam(store, team);
    for (const member of members) insertMember(store, member);
    for (const task of tasks) insertTask(store, task);
    return view(store, teamId);
  });
}

export function updateTaskStatus(
  stateDir: string,
  teamId: string,
  taskId: string,
  rawStatus: string,
): TeamTask {
  if (!TASK_STATUSES.includes(rawStatus as TeamTask["status"])) {
    throw new TeamValidationError(`task status must be one of: ${TASK_STATUSES.join(", ")}`);
  }
  const status = rawStatus as TeamTask["status"];
  return withStore(stateDir, (store) => {
    const team = storeGetTeam(store, teamId);
    if (team === null) throw new TeamNotFoundError(teamId);
    if (team.finishedAt !== null) throw new TeamValidationError(`team ${teamId} already finished`);
    const task = getTask(store, teamId, taskId);
    if (task === null) throw new TeamNotFoundError(teamId);
    if (!canTransitionTask(task.status, status)) {
      throw new TeamValidationError(`cannot transition task ${taskId} from ${task.status} to ${status}`);
    }
    const updated: TeamTask = { ...task, status, updatedAt: new Date().toISOString() };
    updateTask(store, updated);
    return updated;
  });
}

function recordEscalation(
  store: ExtStore,
  teamId: string,
  memberId: string | null,
  reason: EscalationReason,
  detail: string,
): TeamEscalation {
  const escalation: TeamEscalation = {
    id: newEscalationId(),
    teamId,
    memberId,
    reason,
    detail,
    createdAt: new Date().toISOString(),
  };
  insertEscalation(store, escalation);
  return escalation;
}

/** 扫描链路复用：记一条升级记录。 */
export function recordTeamEscalation(
  store: ExtStore,
  teamId: string,
  memberId: string | null,
  reason: EscalationReason,
  detail: string,
): TeamEscalation {
  return recordEscalation(store, teamId, memberId, reason, detail);
}

/**
 * 统一回执链路：成员状态机前进、指派任务同步、失败记 `member_failed` 升级并把
 * active 编队转 escalated。直接回执与子进程回执收编共用这一条路径。
 */
function applyReceiptToMember(
  store: ExtStore,
  team: TeamCall,
  member: TeamMember,
  receipt: MemberReceipt,
): TeamMember {
  const nextMemberStatus: TeamMember["status"] = receipt.outcome === "success" ? "done" : "failed";
  if (!canTransitionMember(member.status, nextMemberStatus)) {
    throw new TeamValidationError(`cannot transition member ${member.id} to ${nextMemberStatus}`);
  }
  const nextMember: TeamMember = {
    ...member,
    status: nextMemberStatus,
    receipt,
    updatedAt: receipt.reportedAt,
  };
  updateMember(store, nextMember);

  const tasks = listTasks(store, team.id);
  for (const task of tasks) {
    if (task.assigneeMemberId !== member.id) continue;
    const nextTaskStatus: TeamTask["status"] = receipt.outcome === "success" ? "done" : "failed";
    const updatedTask: TeamTask = {
      ...task,
      status: nextTaskStatus,
      receiptSummary: receipt.summary,
      receiptArtifacts: receipt.artifacts,
      receiptAt: receipt.reportedAt,
      updatedAt: receipt.reportedAt,
    };
    updateTask(store, updatedTask);
  }

  if (receipt.outcome === "failure") {
    recordEscalation(
      store,
      team.id,
      member.id,
      "member_failed",
      `成员 ${member.roleName} 回执失败：${receipt.summary}`,
    );
    if (team.status === "active") {
      updateTeam(store, { ...team, status: "escalated" });
    }
  }
  return nextMember;
}

function toMemberReceipt(receipt: WorkerReceipt): MemberReceipt {
  return {
    outcome: receipt.outcome,
    summary: receipt.summary,
    artifacts: receipt.artifacts,
    reportedAt: receipt.reportedAt,
  };
}

export function submitReceipt(
  stateDir: string,
  teamId: string,
  memberId: string,
  receiptInput: ReceiptInput,
): TeamView {
  if (!RECEIPT_OUTCOMES.includes(receiptInput.outcome as ReceiptOutcome)) {
    throw new TeamValidationError(`outcome must be one of: ${RECEIPT_OUTCOMES.join(", ")}`);
  }
  const summary = receiptInput.summary.trim();
  if (summary.length === 0) throw new TeamValidationError("receipt summary must not be empty");
  const artifacts = (receiptInput.artifacts ?? [])
    .map((artifact) => artifact.trim())
    .filter((artifact) => artifact.length > 0);
  const receipt: MemberReceipt = {
    outcome: receiptInput.outcome as ReceiptOutcome,
    summary,
    artifacts,
    reportedAt: new Date().toISOString(),
  };

  return withStore(stateDir, (store) => {
    const team = storeGetTeam(store, teamId);
    if (team === null) throw new TeamNotFoundError(teamId);
    if (team.finishedAt !== null) throw new TeamValidationError(`team ${teamId} already finished`);
    if (team.status !== "active") {
      throw new TeamValidationError(`team ${teamId} is ${team.status}, cannot accept receipt`);
    }
    const member = getMember(store, teamId, memberId);
    if (member === null) throw new TeamNotFoundError(teamId);
    if (member.status === "done" || member.status === "failed") {
      throw new TeamValidationError(`member ${memberId} already finished`);
    }
    applyReceiptToMember(store, team, member, receipt);
    return view(store, teamId);
  });
}

/**
 * 收编子进程落盘回执：只收未回执成员；回执文件缺失 / 非法跳过，已收编的不重复入库。
 * 返回本次收编的回执条数。
 */
export function collectWorkerReceipts(stateDir: string): { readonly ingested: number } {
  return withStore(stateDir, (store) => {
    let ingested = 0;
    for (const team of storeListTeams(store)) {
      if (team.status !== "active") continue;
      for (const member of listMembers(store, team.id)) {
        if (member.receipt !== null) continue;
        const receiptPath = receiptPathFor(stateDir, member.id);
        if (!NodeFS.existsSync(receiptPath)) continue;
        let workerReceipt: WorkerReceipt;
        try {
          workerReceipt = readWorkerReceipt(receiptPath);
        } catch {
          continue;
        }
        applyReceiptToMember(store, team, member, toMemberReceipt(workerReceipt));
        ingested += 1;
      }
    }
    return { ingested };
  });
}

export function escalateTeam(
  stateDir: string,
  teamId: string,
  reason: string,
  detail: string,
): TeamEscalation {
  if (!ESCALATION_REASONS.includes(reason as EscalationReason)) {
    throw new TeamValidationError(`reason must be one of: ${ESCALATION_REASONS.join(", ")}`);
  }
  const trimmedDetail = detail.trim();
  if (trimmedDetail.length === 0) throw new TeamValidationError("escalation detail must not be empty");
  return withStore(stateDir, (store) => {
    const team = storeGetTeam(store, teamId);
    if (team === null) throw new TeamNotFoundError(teamId);
    const escalation = recordEscalation(store, teamId, null, reason as EscalationReason, trimmedDetail);
    if (team.status === "active") {
      updateTeam(store, { ...team, status: "escalated" });
    }
    return escalation;
  });
}

export function finishTeam(
  stateDir: string,
  teamId: string,
  rawStatus: string,
): TeamCall {
  const terminal: ReadonlyArray<string> = ["completed", "degraded", "escalated"];
  if (!terminal.includes(rawStatus)) {
    throw new TeamValidationError(`finish status must be one of: ${terminal.join(", ")}`);
  }
  const status = rawStatus as TeamCall["status"];
  return withStore(stateDir, (store) => {
    const team = storeGetTeam(store, teamId);
    if (team === null) throw new TeamNotFoundError(teamId);
    if (team.finishedAt !== null) throw new TeamValidationError(`team ${teamId} already finished`);
    const finished: TeamCall = { ...team, status, finishedAt: new Date().toISOString() };
    updateTeam(store, finished);
    return finished;
  });
}

const CALLER_KIND_LIST = CALLER_KINDS.join(", ");
const MEMBER_KIND_LIST = MEMBER_KINDS.join(", ");

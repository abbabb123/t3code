/**
 * ext · team store：编队 / 成员 / 任务板 / 回执 / 升级的低层持久化。
 * 只做纯 INSERT / 等值读取 / 字段更新；状态机、校验、幂等与错误语义归 team-service。
 * 连接由 sqlite.ts 的 openExtStore 统一打开，本文件不自行持有句柄。
 */
import type { DatabaseSync } from "node:sqlite";

import type { ExtStore } from "./sqlite.ts";

import type {
  TeamCall,
  TeamEscalation,
  TeamMember,
  TeamTask,
} from "../domain/team.ts";

export const TEAM_SCHEMA = `
CREATE TABLE IF NOT EXISTS ext_team (
  id TEXT PRIMARY KEY,
  caller_kind TEXT NOT NULL,
  caller_id TEXT NOT NULL,
  project_dir TEXT NOT NULL,
  status TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS ext_team_member (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  role_name TEXT NOT NULL,
  kind TEXT NOT NULL,
  bot_id TEXT,
  external_ref TEXT,
  status TEXT NOT NULL,
  receipt_outcome TEXT,
  receipt_summary TEXT,
  receipt_artifacts TEXT,
  receipt_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ext_team_task (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  role_name TEXT NOT NULL,
  assignee_member_id TEXT,
  status TEXT NOT NULL,
  receipt_summary TEXT,
  receipt_artifacts TEXT,
  receipt_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ext_team_escalation (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  member_id TEXT,
  reason TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at TEXT NOT NULL
)
`;

export function execTeamSchema(db: DatabaseSync): void {
  db.exec(TEAM_SCHEMA);
}

interface TeamRow {
  readonly id: string;
  readonly caller_kind: string;
  readonly caller_id: string;
  readonly project_dir: string;
  readonly status: string;
  readonly note: string | null;
  readonly created_at: string;
  readonly finished_at: string | null;
}

interface MemberRow {
  readonly id: string;
  readonly team_id: string;
  readonly role_name: string;
  readonly kind: string;
  readonly bot_id: string | null;
  readonly external_ref: string | null;
  readonly status: string;
  readonly receipt_outcome: string | null;
  readonly receipt_summary: string | null;
  readonly receipt_artifacts: string | null;
  readonly receipt_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface TaskRow {
  readonly id: string;
  readonly team_id: string;
  readonly title: string;
  readonly description: string;
  readonly role_name: string;
  readonly assignee_member_id: string | null;
  readonly status: string;
  readonly receipt_summary: string | null;
  readonly receipt_artifacts: string | null;
  readonly receipt_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface EscalationRow {
  readonly id: string;
  readonly team_id: string;
  readonly member_id: string | null;
  readonly reason: string;
  readonly detail: string;
  readonly created_at: string;
}

function readArtifacts(json: string | null): ReadonlyArray<string> {
  if (json === null || json.length === 0) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

function toTeam(row: TeamRow): TeamCall {
  return {
    id: row.id,
    callerKind: row.caller_kind as TeamCall["callerKind"],
    callerId: row.caller_id,
    projectDir: row.project_dir,
    status: row.status as TeamCall["status"],
    note: row.note,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

function toMember(row: MemberRow): TeamMember {
  const receipt =
    row.receipt_outcome === null
      ? null
      : {
          outcome: row.receipt_outcome as NonNullable<TeamMember["receipt"]>["outcome"],
          summary: row.receipt_summary ?? "",
          artifacts: readArtifacts(row.receipt_artifacts),
          reportedAt: row.receipt_at ?? "",
        };
  return {
    id: row.id,
    teamId: row.team_id,
    roleName: row.role_name,
    kind: row.kind as TeamMember["kind"],
    botId: row.bot_id,
    externalRef: row.external_ref,
    status: row.status as TeamMember["status"],
    receipt,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toTask(row: TaskRow): TeamTask {
  return {
    id: row.id,
    teamId: row.team_id,
    title: row.title,
    description: row.description,
    roleName: row.role_name,
    assigneeMemberId: row.assignee_member_id,
    status: row.status as TeamTask["status"],
    receiptSummary: row.receipt_summary,
    receiptArtifacts: readArtifacts(row.receipt_artifacts),
    receiptAt: row.receipt_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toEscalation(row: EscalationRow): TeamEscalation {
  return {
    id: row.id,
    teamId: row.team_id,
    memberId: row.member_id,
    reason: row.reason as TeamEscalation["reason"],
    detail: row.detail,
    createdAt: row.created_at,
  };
}

export function listTeams(store: ExtStore): ReadonlyArray<TeamCall> {
  const rows = store.db
    .prepare("SELECT id, caller_kind, caller_id, project_dir, status, note, created_at, finished_at FROM ext_team ORDER BY created_at, id")
    .all() as unknown as TeamRow[];
  return rows.map(toTeam);
}

export function getTeam(store: ExtStore, teamId: string): TeamCall | null {
  const row = store.db
    .prepare("SELECT id, caller_kind, caller_id, project_dir, status, note, created_at, finished_at FROM ext_team WHERE id = ?")
    .get(teamId) as unknown as TeamRow | undefined;
  return row === undefined ? null : toTeam(row);
}

export function insertTeam(store: ExtStore, team: TeamCall): TeamCall {
  store.db.prepare(
    "INSERT INTO ext_team (id, caller_kind, caller_id, project_dir, status, note, created_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    team.id,
    team.callerKind,
    team.callerId,
    team.projectDir,
    team.status,
    team.note,
    team.createdAt,
    team.finishedAt,
  );
  return team;
}

export function updateTeam(store: ExtStore, team: TeamCall): TeamCall {
  store.db.prepare(
    "UPDATE ext_team SET caller_kind = ?, caller_id = ?, project_dir = ?, status = ?, note = ?, finished_at = ? WHERE id = ?",
  ).run(
    team.callerKind,
    team.callerId,
    team.projectDir,
    team.status,
    team.note,
    team.finishedAt,
    team.id,
  );
  return team;
}

export function listMembers(store: ExtStore, teamId: string): ReadonlyArray<TeamMember> {
  const rows = store.db
    .prepare("SELECT id, team_id, role_name, kind, bot_id, external_ref, status, receipt_outcome, receipt_summary, receipt_artifacts, receipt_at, created_at, updated_at FROM ext_team_member WHERE team_id = ? ORDER BY created_at, id")
    .all(teamId) as unknown as MemberRow[];
  return rows.map(toMember);
}

export function getMember(
  store: ExtStore,
  teamId: string,
  memberId: string,
): TeamMember | null {
  const row = store.db
    .prepare("SELECT id, team_id, role_name, kind, bot_id, external_ref, status, receipt_outcome, receipt_summary, receipt_artifacts, receipt_at, created_at, updated_at FROM ext_team_member WHERE team_id = ? AND id = ?")
    .get(teamId, memberId) as unknown as MemberRow | undefined;
  return row === undefined ? null : toMember(row);
}

export function insertMember(store: ExtStore, member: TeamMember): TeamMember {
  const receipt = member.receipt;
  store.db.prepare(
    "INSERT INTO ext_team_member (id, team_id, role_name, kind, bot_id, external_ref, status, receipt_outcome, receipt_summary, receipt_artifacts, receipt_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    member.id,
    member.teamId,
    member.roleName,
    member.kind,
    member.botId,
    member.externalRef,
    member.status,
    receipt?.outcome ?? null,
    receipt?.summary ?? null,
    receipt === null ? null : JSON.stringify(receipt.artifacts),
    receipt?.reportedAt ?? null,
    member.createdAt,
    member.updatedAt,
  );
  return member;
}

export function updateMember(store: ExtStore, member: TeamMember): TeamMember {
  const receipt = member.receipt;
  store.db.prepare(
    "UPDATE ext_team_member SET role_name = ?, kind = ?, bot_id = ?, external_ref = ?, status = ?, receipt_outcome = ?, receipt_summary = ?, receipt_artifacts = ?, receipt_at = ?, updated_at = ? WHERE id = ?",
  ).run(
    member.roleName,
    member.kind,
    member.botId,
    member.externalRef,
    member.status,
    receipt?.outcome ?? null,
    receipt?.summary ?? null,
    receipt === null ? null : JSON.stringify(receipt.artifacts),
    receipt?.reportedAt ?? null,
    member.updatedAt,
    member.id,
  );
  return member;
}

export function listTasks(store: ExtStore, teamId: string): ReadonlyArray<TeamTask> {
  const rows = store.db
    .prepare("SELECT id, team_id, title, description, role_name, assignee_member_id, status, receipt_summary, receipt_artifacts, receipt_at, created_at, updated_at FROM ext_team_task WHERE team_id = ? ORDER BY created_at, id")
    .all(teamId) as unknown as TaskRow[];
  return rows.map(toTask);
}

export function getTask(
  store: ExtStore,
  teamId: string,
  taskId: string,
): TeamTask | null {
  const row = store.db
    .prepare("SELECT id, team_id, title, description, role_name, assignee_member_id, status, receipt_summary, receipt_artifacts, receipt_at, created_at, updated_at FROM ext_team_task WHERE team_id = ? AND id = ?")
    .get(teamId, taskId) as unknown as TaskRow | undefined;
  return row === undefined ? null : toTask(row);
}

export function insertTask(store: ExtStore, task: TeamTask): TeamTask {
  store.db.prepare(
    "INSERT INTO ext_team_task (id, team_id, title, description, role_name, assignee_member_id, status, receipt_summary, receipt_artifacts, receipt_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    task.id,
    task.teamId,
    task.title,
    task.description,
    task.roleName,
    task.assigneeMemberId,
    task.status,
    task.receiptSummary,
    JSON.stringify(task.receiptArtifacts),
    task.receiptAt,
    task.createdAt,
    task.updatedAt,
  );
  return task;
}

export function updateTask(store: ExtStore, task: TeamTask): TeamTask {
  store.db.prepare(
    "UPDATE ext_team_task SET title = ?, description = ?, role_name = ?, assignee_member_id = ?, status = ?, receipt_summary = ?, receipt_artifacts = ?, receipt_at = ?, updated_at = ? WHERE id = ?",
  ).run(
    task.title,
    task.description,
    task.roleName,
    task.assigneeMemberId,
    task.status,
    task.receiptSummary,
    JSON.stringify(task.receiptArtifacts),
    task.receiptAt,
    task.updatedAt,
    task.id,
  );
  return task;
}

export function listEscalations(
  store: ExtStore,
  teamId: string,
): ReadonlyArray<TeamEscalation> {
  const rows = store.db
    .prepare("SELECT id, team_id, member_id, reason, detail, created_at FROM ext_team_escalation WHERE team_id = ? ORDER BY created_at, id")
    .all(teamId) as unknown as EscalationRow[];
  return rows.map(toEscalation);
}

export function insertEscalation(
  store: ExtStore,
  escalation: TeamEscalation,
): TeamEscalation {
  store.db.prepare(
    "INSERT INTO ext_team_escalation (id, team_id, member_id, reason, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(
    escalation.id,
    escalation.teamId,
    escalation.memberId,
    escalation.reason,
    escalation.detail,
    escalation.createdAt,
  );
  return escalation;
}

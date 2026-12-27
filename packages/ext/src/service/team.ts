/**
 * ext · team-flow service：固定流程发起前的入参校验、角色解析、薄索引记录与读取。
 * Workflows 的启动 / 查询 / 状态归编排层；本层不复制状态、不建成员 / 任务表。
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  findTeamFlow,
  isCallerKind,
  newTeamId,
  parseRoleMarkdown,
  snapshotRole,
  TEAM_FLOW_SLOTS,
  type CallerKind,
  type RoleDefinition,
  type RoleLoadError,
  type TeamFlowIndex,
  type TeamFlowSlot,
  type TeamRoleSnapshot,
} from "../domain/team.ts";
import {
  getTeamFlowByRunId,
  getTeamFlowByTeamId,
  insertTeamFlow,
  listTeamFlows,
} from "../store/team.ts";
import { openExtStore, type ExtStore } from "../store/sqlite.ts";

export class TeamValidationError extends Error {
  readonly _tag = "TeamValidationError";

  constructor(message: string) {
    super(message);
    this.name = "TeamValidationError";
  }
}

export class TeamRoleNotFoundError extends Error {
  readonly _tag = "TeamRoleNotFoundError";
  readonly roleName: string;

  constructor(roleName: string) {
    super(`team role not found: ${roleName}`);
    this.name = "TeamRoleNotFoundError";
    this.roleName = roleName;
  }
}

export class TeamRoleValidationError extends Error {
  readonly _tag = "TeamRoleValidationError";

  constructor(message: string) {
    super(message);
    this.name = "TeamRoleValidationError";
  }
}

export class TeamFlowNotFoundError extends Error {
  readonly _tag = "TeamFlowNotFoundError";

  constructor(message: string) {
    super(message);
    this.name = "TeamFlowNotFoundError";
  }
}

export class TeamFlowDisabledError extends Error {
  readonly _tag = "TeamFlowDisabledError";

  constructor(message: string) {
    super(message);
    this.name = "TeamFlowDisabledError";
  }
}

export class TeamFlowNotRegisteredError extends Error {
  readonly _tag = "TeamFlowNotRegisteredError";

  constructor(message: string) {
    super(message);
    this.name = "TeamFlowNotRegisteredError";
  }
}

export class TeamFlowStartError extends Error {
  readonly _tag = "TeamFlowStartError";

  constructor(message: string) {
    super(message);
    this.name = "TeamFlowStartError";
  }
}

export interface TeamFlowFormInput {
  readonly flow?: string;
  readonly callerKind: string;
  readonly callerId: string;
  readonly projectDir: string;
  readonly task: string;
  readonly roles: Readonly<Record<string, string>>;
  readonly idempotencyKey?: string;
}

export interface PreparedTeamFlowStart {
  readonly teamId: string;
  readonly flow: string;
  readonly workflow: string;
  readonly projectDir: string;
  readonly callerKind: CallerKind;
  readonly callerId: string;
  readonly createdAt: string;
  readonly idempotencyKey: string;
  readonly payload: {
    readonly teamId: string;
    readonly projectDir: string;
    readonly task: string;
    readonly roles: Readonly<Record<TeamFlowSlot, TeamRoleSnapshot>>;
  };
}

const ROLE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/u;
const CALLER_KIND_LIST = ["owner", "bot", "thread"].join(", ");
const AVAILABLE_FLOW_KEYS = "feature-dev";

function rolesDir(projectDir: string): string {
  return NodePath.join(projectDir, ".t3", "team", "roles");
}

function withStore<T>(stateDir: string, use: (store: ExtStore) => T): T {
  const store = openExtStore(stateDir);
  try {
    return use(store);
  } finally {
    store.close();
  }
}

export function listRoles(projectDir: string): {
  readonly roles: ReadonlyArray<RoleDefinition>;
  readonly errors: ReadonlyArray<RoleLoadError>;
} {
  const trimmed = projectDir.trim();
  if (trimmed.length === 0) return { roles: [], errors: [] };
  const dir = rolesDir(NodePath.resolve(trimmed));
  if (!NodeFS.existsSync(dir) || !NodeFS.statSync(dir).isDirectory()) {
    return { roles: [], errors: [] };
  }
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
  roles.sort((left, right) => left.name.localeCompare(right.name));
  return { roles, errors };
}

function readRoleFile(projectDir: string, roleName: string): RoleDefinition {
  const sourcePath = NodePath.join(rolesDir(projectDir), `${roleName}.md`);
  if (!NodeFS.existsSync(sourcePath)) throw new TeamRoleNotFoundError(roleName);
  try {
    return parseRoleMarkdown(sourcePath, NodeFS.readFileSync(sourcePath, "utf8"));
  } catch (error) {
    if (error instanceof TeamRoleNotFoundError) throw error;
    throw new TeamRoleValidationError(`role "${roleName}": ${(error as Error).message}`);
  }
}

export function prepareTeamFlowStart(input: TeamFlowFormInput): PreparedTeamFlowStart {
  const flowKey = input.flow?.trim() || AVAILABLE_FLOW_KEYS;
  const flowDef = findTeamFlow(flowKey);
  if (flowDef === undefined) {
    throw new TeamValidationError(
      `unknown team flow "${flowKey}" (available: ${AVAILABLE_FLOW_KEYS})`,
    );
  }

  if (!isCallerKind(input.callerKind)) {
    throw new TeamValidationError(`callerKind must be one of: ${CALLER_KIND_LIST}`);
  }
  const callerId = input.callerId.trim();
  if (callerId.length === 0) throw new TeamValidationError("callerId must not be empty");
  const projectDirRaw = input.projectDir.trim();
  if (projectDirRaw.length === 0) throw new TeamValidationError("projectDir must not be empty");
  const task = input.task.trim();
  if (task.length === 0) throw new TeamValidationError("task must not be empty");
  const projectDir = NodePath.resolve(projectDirRaw);

  const roles = input.roles ?? {};
  for (const key of Object.keys(roles)) {
    if (!TEAM_FLOW_SLOTS.includes(key as TeamFlowSlot)) {
      throw new TeamValidationError(`roles: unknown key "${key}"`);
    }
  }

  const resolvedRoles = {} as Record<TeamFlowSlot, RoleDefinition>;
  for (const slot of TEAM_FLOW_SLOTS) {
    const rawName = roles[slot];
    if (typeof rawName !== "string" || rawName.trim().length === 0) {
      throw new TeamValidationError(`roles.${slot} is required`);
    }
    const roleName = rawName.trim();
    if (!ROLE_NAME_PATTERN.test(roleName)) {
      throw new TeamValidationError(`invalid role name "${roleName}"`);
    }
    resolvedRoles[slot] = readRoleFile(projectDir, roleName);
  }

  const teamId = newTeamId();
  const createdAt = new Date().toISOString();
  const idempotencyKeyRaw = input.idempotencyKey?.trim() ?? "";
  const idempotencyKey = idempotencyKeyRaw.length > 0 ? idempotencyKeyRaw : `team-flow:${teamId}`;

  return {
    teamId,
    flow: flowDef.key,
    workflow: flowDef.workflow,
    projectDir,
    callerKind: input.callerKind,
    callerId,
    createdAt,
    idempotencyKey,
    payload: {
      teamId,
      projectDir,
      task,
      roles: {
        planner: snapshotRole(resolvedRoles.planner),
        builder: snapshotRole(resolvedRoles.builder),
        reviewer: snapshotRole(resolvedRoles.reviewer),
      },
    },
  };
}

export function recordTeamFlowRun(
  stateDir: string,
  prepared: PreparedTeamFlowStart,
  runId: string,
): TeamFlowIndex {
  return withStore(stateDir, (store) => {
    const existing = getTeamFlowByRunId(store.db, runId);
    if (existing !== undefined) return existing;
    const row: TeamFlowIndex = {
      teamId: prepared.teamId,
      runId,
      flow: prepared.flow,
      projectDir: prepared.projectDir,
      callerKind: prepared.callerKind,
      callerId: prepared.callerId,
      createdAt: prepared.createdAt,
    };
    insertTeamFlow(store.db, row);
    return row;
  });
}

export function getTeamFlowRecord(stateDir: string, id: string): TeamFlowIndex | undefined {
  return withStore(stateDir, (store) => {
    return getTeamFlowByTeamId(store.db, id) ?? getTeamFlowByRunId(store.db, id);
  });
}

export function listTeamFlowRecords(stateDir: string): ReadonlyArray<TeamFlowIndex> {
  return withStore(stateDir, (store) => listTeamFlows(store.db));
}

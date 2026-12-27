/**
 * ext · team domain：纯类型、角色 md 解析、薄索引投影与状态映射。
 * 不碰 IO、不引用核心；编排 / 重试 / 暂停 / 审批状态归 T3 原生 Workflows。
 */

export type CallerKind = "owner" | "bot" | "thread";

export const CALLER_KINDS: ReadonlyArray<CallerKind> = ["owner", "bot", "thread"];

export function isCallerKind(value: string): value is CallerKind {
  return CALLER_KINDS.includes(value as CallerKind);
}

export type RuntimeMode = "full-access" | "auto" | "auto-accept-edits" | "approval-required";
export type InteractionMode = "default" | "plan";

export const RUNTIME_MODES: ReadonlyArray<RuntimeMode> = [
  "full-access",
  "auto",
  "auto-accept-edits",
  "approval-required",
];
export const INTERACTION_MODES: ReadonlyArray<InteractionMode> = ["default", "plan"];

export interface RoleModelOption {
  readonly id: string;
  readonly value: string;
}

export interface RoleModelSpec {
  readonly instanceId: string;
  readonly model: string;
  readonly options?: ReadonlyArray<RoleModelOption>;
}

export interface RoleDefinition {
  readonly name: string;
  readonly description: string;
  readonly prompt: string;
  readonly tools: ReadonlyArray<string>;
  readonly model: RoleModelSpec | null;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: InteractionMode;
  readonly sourcePath: string;
}

export interface TeamRoleSnapshot {
  readonly name: string;
  readonly prompt: string;
  readonly tools: ReadonlyArray<string>;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: InteractionMode;
  readonly model: RoleModelSpec | null;
}

export interface RoleLoadError {
  readonly file: string;
  readonly message: string;
}

export class RoleParseError extends Error {
  readonly _tag = "RoleParseError";

  constructor(message: string) {
    super(message);
    this.name = "RoleParseError";
  }
}

export const TEAM_FLOW_SLOTS = ["planner", "builder", "reviewer"] as const;
export type TeamFlowSlot = (typeof TEAM_FLOW_SLOTS)[number];

export interface TeamFlowDef {
  readonly key: string;
  readonly workflow: string;
  readonly title: string;
  readonly slots: ReadonlyArray<TeamFlowSlot>;
}

export const TEAM_FLOWS: ReadonlyArray<TeamFlowDef> = [
  { key: "feature-dev", workflow: "team-feature-dev", title: "功能开发", slots: TEAM_FLOW_SLOTS },
];

export const DEFAULT_TEAM_FLOW = "feature-dev";

export function findTeamFlow(flow: string | undefined): TeamFlowDef | undefined {
  if (flow === undefined) return undefined;
  return TEAM_FLOWS.find((def) => def.key === flow);
}

export type TeamFlowStatus =
  | "active"
  | "waiting_approval"
  | "escalated"
  | "completed"
  | "stopped"
  | "skipped"
  | "cancelled"
  | "unknown";

export interface TeamFlowIndex {
  readonly teamId: string;
  readonly runId: string;
  readonly flow: string;
  readonly projectDir: string;
  readonly callerKind: CallerKind;
  readonly callerId: string;
  readonly createdAt: string;
}

export interface TeamFlowStep {
  readonly name: string;
  readonly kind: string;
  readonly status: string;
  readonly attempts: number;
  readonly detail: string | null;
  readonly threadId: string | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
}

export interface TeamFlowQuestion {
  readonly name: string;
  readonly title: string | null;
  readonly kind: string | null;
  readonly choices: ReadonlyArray<string>;
  readonly askedAt: string;
}

export interface TeamFlowRunDetail {
  readonly status: string;
  readonly title: string;
  readonly detail: string | null;
  readonly result: unknown;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly steps: ReadonlyArray<TeamFlowStep>;
  readonly questions: ReadonlyArray<TeamFlowQuestion>;
}

export interface TeamFlowSummary extends TeamFlowIndex {
  readonly status: TeamFlowStatus;
  readonly title: string | null;
  readonly detail: string | null;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
}

export interface TeamFlowView extends TeamFlowSummary {
  readonly result: unknown;
  readonly steps: ReadonlyArray<TeamFlowStep>;
  readonly questions: ReadonlyArray<TeamFlowQuestion>;
}

export interface TeamFlowStartPayload {
  readonly teamId: string;
  readonly projectDir: string;
  readonly task: string;
  readonly roles: Readonly<Record<TeamFlowSlot, TeamRoleSnapshot>>;
}

export function newTeamId(): string {
  return `tm_${crypto.randomUUID().replace(/-/gu, "").slice(0, 8)}`;
}

interface Frontmatter {
  readonly fields: ReadonlyMap<string, string>;
  readonly body: string;
}

function splitFrontmatter(raw: string): Frontmatter {
  const lines = raw.replace(/^﻿/u, "").split(/\r?\n/u);
  if (lines[0]?.trim() !== "---") {
    throw new RoleParseError("role markdown must start with a --- frontmatter block");
  }
  let close = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index]?.trim() === "---") {
      close = index;
      break;
    }
  }
  if (close === -1) throw new RoleParseError("frontmatter block is not closed with ---");
  const fields = new Map<string, string>();
  for (const line of lines.slice(1, close)) {
    const match = /^([A-Za-z0-9_]+)\s*:\s*(.*)$/u.exec(line);
    if (match === null) continue;
    fields.set(match[1] ?? "", (match[2] ?? "").trim());
  }
  const body = lines
    .slice(close + 1)
    .join("\n")
    .trim();
  return { fields, body };
}

function parseScalar(value: string): string {
  return value.trim().replace(/^["']|["']$/gu, "");
}

function parseTools(value: string): ReadonlyArray<string> {
  const inner = value.trim().replace(/^\[/u, "").replace(/\]$/u, "");
  if (inner.length === 0) return [];
  return inner
    .split(",")
    .map((entry) => parseScalar(entry))
    .filter((entry) => entry.length > 0);
}

function requireString(fields: ReadonlyMap<string, string>, key: string): string {
  const value = parseScalar(fields.get(key) ?? "");
  if (value.length === 0)
    throw new RoleParseError(`role field "${key}" must be a non-empty string`);
  return value;
}

function parseModelOptions(raw: string): ReadonlyArray<RoleModelOption> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new RoleParseError('role field "modelOptions" must be a JSON array of { id, value }');
  }
  if (!Array.isArray(parsed)) {
    throw new RoleParseError('role field "modelOptions" must be a JSON array of { id, value }');
  }
  return parsed.map((entry, index) => {
    if (
      typeof entry !== "object" ||
      entry === null ||
      typeof (entry as { id?: unknown }).id !== "string" ||
      typeof (entry as { value?: unknown }).value !== "string"
    ) {
      throw new RoleParseError(
        `role field "modelOptions" item ${index} must be { id: string, value: string }`,
      );
    }
    return {
      id: (entry as { id: string }).id,
      value: (entry as { value: string }).value,
    };
  });
}

/**
 * 解析角色 md 文本；frontmatter 缺字段 / 类型不符抛 RoleParseError。
 * 正文非空时追加到 prompt 末尾作为补充上下文。旧字段 permissionMode 不读取。
 */
export function parseRoleMarkdown(sourcePath: string, raw: string): RoleDefinition {
  const { fields, body } = splitFrontmatter(raw);
  const name = requireString(fields, "name");
  const description = requireString(fields, "description");
  const prompt = requireString(fields, "prompt");

  const toolsValue = fields.get("tools");
  if (toolsValue === undefined) throw new RoleParseError('role field "tools" is required');
  const tools = parseTools(toolsValue);
  if (tools.length === 0)
    throw new RoleParseError('role field "tools" must list at least one tool');

  const runtimeModeRaw = fields.get("runtimeMode");
  const runtimeModeScalar = runtimeModeRaw === undefined ? "" : parseScalar(runtimeModeRaw);
  if (!RUNTIME_MODES.includes(runtimeModeScalar as RuntimeMode)) {
    throw new RoleParseError(
      `role field "runtimeMode" must be one of: ${RUNTIME_MODES.join(", ")}`,
    );
  }
  const runtimeMode = runtimeModeScalar as RuntimeMode;

  let interactionMode: InteractionMode = "default";
  const interactionModeRaw = fields.get("interactionMode");
  if (interactionModeRaw !== undefined) {
    const scalar = parseScalar(interactionModeRaw);
    if (!INTERACTION_MODES.includes(scalar as InteractionMode)) {
      throw new RoleParseError(
        `role field "interactionMode" must be one of: ${INTERACTION_MODES.join(", ")}`,
      );
    }
    interactionMode = scalar as InteractionMode;
  }

  const instanceId = parseScalar(fields.get("modelInstance") ?? "");
  const modelName = parseScalar(fields.get("model") ?? "");
  const hasInstance = instanceId.length > 0;
  const hasModel = modelName.length > 0;
  if (hasInstance !== hasModel) {
    throw new RoleParseError('role fields "modelInstance" and "model" must be given together');
  }

  let model: RoleModelSpec | null = null;
  const modelOptionsRaw = fields.get("modelOptions");
  if (hasInstance && hasModel) {
    const options = modelOptionsRaw === undefined ? undefined : parseModelOptions(modelOptionsRaw);
    model =
      options === undefined
        ? { instanceId, model: modelName }
        : { instanceId, model: modelName, options };
  } else if (modelOptionsRaw !== undefined) {
    throw new RoleParseError('role field "modelOptions" requires "modelInstance" and "model"');
  }

  const promptText = body.length === 0 ? prompt : `${prompt}\n\n${body}`;
  return {
    name,
    description,
    prompt: promptText,
    tools,
    model,
    runtimeMode,
    interactionMode,
    sourcePath,
  };
}

export function snapshotRole(role: RoleDefinition): TeamRoleSnapshot {
  return {
    name: role.name,
    prompt: role.prompt,
    tools: role.tools,
    runtimeMode: role.runtimeMode,
    interactionMode: role.interactionMode,
    model: role.model,
  };
}

export function deriveTeamFlowStatus(runStatus: string, openQuestions: number): TeamFlowStatus {
  switch (runStatus) {
    case "running":
      return "active";
    case "waiting":
      return openQuestions > 0 ? "waiting_approval" : "active";
    case "paused":
      return "escalated";
    case "completed":
    case "stopped":
    case "skipped":
    case "cancelled":
      return runStatus;
    default:
      return "unknown";
  }
}

function summarizeIndex(
  index: TeamFlowIndex,
  status: TeamFlowStatus,
  title: string | null,
  detail: string | null,
  startedAt: string | null,
  endedAt: string | null,
): TeamFlowSummary {
  return {
    ...index,
    status,
    title,
    detail,
    startedAt,
    endedAt,
  };
}

export function projectTeamFlowView(index: TeamFlowIndex, detail: TeamFlowRunDetail): TeamFlowView {
  const summary = summarizeIndex(
    index,
    deriveTeamFlowStatus(detail.status, detail.questions.length),
    detail.title,
    detail.detail,
    detail.startedAt,
    detail.endedAt,
  );
  return {
    ...summary,
    result: detail.result,
    steps: detail.steps,
    questions: detail.questions,
  };
}

export function summarizeTeamFlow(
  index: TeamFlowIndex,
  run: TeamFlowRunDetail | undefined,
  openQuestions: number,
): TeamFlowSummary {
  if (run === undefined) {
    return summarizeIndex(index, "unknown", null, null, null, null);
  }
  return summarizeIndex(
    index,
    deriveTeamFlowStatus(run.status, openQuestions),
    run.title,
    run.detail,
    run.startedAt,
    run.endedAt,
  );
}

/**
 * ext · team domain：纯类型、状态机守卫与角色 md 解析，不碰 IO、不引用核心。
 * 一次调用 = 一个临时编队：任务板、成员、回执与升级记录全部落 ext.sqlite，
 * 编队无家目录、无跨次记忆。
 */

export type CallerKind = "owner" | "bot" | "thread";
export type MemberKind = "thread" | "bot";
export type TeamStatus = "active" | "completed" | "degraded" | "escalated";
export type MemberStatus = "pending" | "in_progress" | "done" | "failed";
export type TaskStatus = "todo" | "in_progress" | "done" | "failed";
export type ReceiptOutcome = "success" | "failure";
export type EscalationReason = "member_failed" | "timeout" | "missing_receipt";

export const CALLER_KINDS: ReadonlyArray<CallerKind> = ["owner", "bot", "thread"];
export const MEMBER_KINDS: ReadonlyArray<MemberKind> = ["thread", "bot"];
export const TEAM_STATUSES: ReadonlyArray<TeamStatus> = [
  "active",
  "completed",
  "degraded",
  "escalated",
];
export const MEMBER_STATUSES: ReadonlyArray<MemberStatus> = [
  "pending",
  "in_progress",
  "done",
  "failed",
];
export const TASK_STATUSES: ReadonlyArray<TaskStatus> = [
  "todo",
  "in_progress",
  "done",
  "failed",
];
export const RECEIPT_OUTCOMES: ReadonlyArray<ReceiptOutcome> = ["success", "failure"];
export const ESCALATION_REASONS: ReadonlyArray<EscalationReason> = [
  "member_failed",
  "timeout",
  "missing_receipt",
];

export interface RoleDefinition {
  readonly name: string;
  readonly description: string;
  readonly prompt: string;
  readonly tools: ReadonlyArray<string>;
  readonly model: string | null;
  readonly permissionMode: string;
  readonly sourcePath: string;
}

export interface TeamCall {
  readonly id: string;
  readonly callerKind: CallerKind;
  readonly callerId: string;
  readonly projectDir: string;
  readonly status: TeamStatus;
  readonly note: string | null;
  readonly createdAt: string;
  readonly finishedAt: string | null;
}

export interface TeamMember {
  readonly id: string;
  readonly teamId: string;
  readonly roleName: string;
  readonly kind: MemberKind;
  readonly botId: string | null;
  readonly externalRef: string | null;
  readonly status: MemberStatus;
  readonly receipt: MemberReceipt | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface MemberReceipt {
  readonly outcome: ReceiptOutcome;
  readonly summary: string;
  readonly artifacts: ReadonlyArray<string>;
  readonly reportedAt: string;
}

export interface TeamTask {
  readonly id: string;
  readonly teamId: string;
  readonly title: string;
  readonly description: string;
  readonly roleName: string;
  readonly assigneeMemberId: string | null;
  readonly status: TaskStatus;
  readonly receiptSummary: string | null;
  readonly receiptArtifacts: ReadonlyArray<string>;
  readonly receiptAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface TeamEscalation {
  readonly id: string;
  readonly teamId: string;
  readonly memberId: string | null;
  readonly reason: EscalationReason;
  readonly detail: string;
  readonly createdAt: string;
}

export interface TeamView {
  readonly team: TeamCall;
  readonly members: ReadonlyArray<TeamMember>;
  readonly tasks: ReadonlyArray<TeamTask>;
  readonly escalations: ReadonlyArray<TeamEscalation>;
}

export interface RoleLoadError {
  readonly file: string;
  readonly message: string;
}

export function isCallerKind(value: string): value is CallerKind {
  return CALLER_KINDS.includes(value as CallerKind);
}

export function isMemberKind(value: string): value is MemberKind {
  return MEMBER_KINDS.includes(value as MemberKind);
}

const TERMINAL_MEMBER_STATUSES: ReadonlySet<MemberStatus> = new Set(["done", "failed"]);
const TERMINAL_TASK_STATUSES: ReadonlySet<TaskStatus> = new Set(["done", "failed"]);

export function canTransitionMember(from: MemberStatus, to: MemberStatus): boolean {
  if (TERMINAL_MEMBER_STATUSES.has(from)) return false;
  return MEMBER_STATUSES.includes(to);
}

export function canTransitionTask(from: TaskStatus, to: TaskStatus): boolean {
  if (TERMINAL_TASK_STATUSES.has(from)) return false;
  return TASK_STATUSES.includes(to);
}

function id(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

export function newTeamId(): string {
  return id("tm");
}

export function newMemberId(): string {
  return id("mem");
}

export function newTaskId(): string {
  return id("task");
}

export function newEscalationId(): string {
  return id("esc");
}

export class RoleParseError extends Error {
  readonly _tag = "RoleParseError";

  constructor(message: string) {
    super(message);
    this.name = "RoleParseError";
  }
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
  const body = lines.slice(close + 1).join("\n").trim();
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
  if (value.length === 0) throw new RoleParseError(`role field "${key}" must be a non-empty string`);
  return value;
}

/**
 * 解析角色 md 文本；frontmatter 缺字段 / 类型不符抛 RoleParseError。
 * 正文非空时追加到 prompt 末尾作为补充上下文。
 */
export function parseRoleMarkdown(sourcePath: string, raw: string): RoleDefinition {
  const { fields, body } = splitFrontmatter(raw);
  const name = requireString(fields, "name");
  const description = requireString(fields, "description");
  const prompt = requireString(fields, "prompt");
  const permissionMode = requireString(fields, "permissionMode");
  const toolsValue = fields.get("tools");
  if (toolsValue === undefined) throw new RoleParseError('role field "tools" is required');
  const tools = parseTools(toolsValue);
  if (tools.length === 0) throw new RoleParseError('role field "tools" must list at least one tool');
  const modelRaw = parseScalar(fields.get("model") ?? "");
  const model = modelRaw.length === 0 ? null : modelRaw;
  const promptText = body.length === 0 ? prompt : `${prompt}\n\n${body}`;
  return {
    name,
    description,
    prompt: promptText,
    tools,
    model,
    permissionMode,
    sourcePath,
  };
}

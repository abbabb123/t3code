/**
 * ext · bot domain：纯类型与纯函数，不碰 IO、不引用核心。
 * 承载 bot 身份配置、信箱消息、写操作审批三类实体的字段语义与 id 生成。
 */

export const BOT_OP_TYPES = [
  "merge",
  "close",
  "comment",
  "delete_branch",
  "delete_file",
  "clean_worktree",
] as const;

export type BotOpType = (typeof BOT_OP_TYPES)[number];

export type BotMessageDirection = "inbound" | "outbound";
export type BotMessageKind = "dispatch" | "reply";
export type BotMessageStatus = "pending" | "replied" | "archived";
export type ApprovalStatus = "pending" | "approved" | "rejected" | "withdrawn";
export type WakeupState = "queued" | "waking" | "replied";

export interface BotRecord {
  readonly id: string;
  readonly name: string;
  readonly role: string | null;
  readonly model: string | null;
  readonly tools: ReadonlyArray<string>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BotMessageRecord {
  readonly id: string;
  readonly botId: string;
  readonly direction: BotMessageDirection;
  readonly kind: BotMessageKind;
  readonly status: BotMessageStatus;
  readonly text: string;
  readonly replyToId: string | null;
  readonly threadId: string | null;
  readonly wakeupState: WakeupState | null;
  readonly receiptAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ApprovalRecord {
  readonly id: string;
  readonly botId: string | null;
  readonly opType: BotOpType;
  readonly target: string;
  readonly payload: string | null;
  readonly status: ApprovalStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly decidedAt: string | null;
}

export function newBotId(): string {
  return `bot_${crypto.randomUUID().slice(0, 8)}`;
}

export function newMessageId(): string {
  return `msg_${crypto.randomUUID().slice(0, 8)}`;
}

export function newApprovalId(): string {
  return `apr_${crypto.randomUUID().slice(0, 8)}`;
}

export function newMemoryNoteId(): string {
  return `mem_${crypto.randomUUID().slice(0, 8)}`;
}

export function isBotOpType(value: string): value is BotOpType {
  return BOT_OP_TYPES.includes(value as BotOpType);
}

export function trimTools(tools: ReadonlyArray<string>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tool of tools) {
    const trimmed = tool.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

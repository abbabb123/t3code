/**
 * ext · bot-service：bot 业务唯一入口。
 * 身份校验、信箱状态流转、唤醒/回执记录、审批闸门状态机与 not-found typed error 都收口在这里；
 * 低层持久化见 store/bot.ts，bot 自家记忆与唤醒命令落在家目录文件，不进核心库。
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  isBotOpType,
  newApprovalId,
  newBotId,
  newMemoryNoteId,
  newMessageId,
  trimTools,
  type ApprovalRecord,
  type ApprovalStatus,
  type BotMessageRecord,
  type BotOpType,
  type BotRecord,
  type BotMessageStatus,
  type WakeupState,
} from "../domain/bot.ts";
import {
  botHomeDir,
  deleteBotApprovals,
  deleteBotMessages,
  deleteBotRecord,
  getApproval as storeGetApproval,
  getBot as storeGetBot,
  getBotMessage,
  insertApproval,
  insertBotMessage,
  insertBotRecord,
  listApprovals,
  listBotMessages,
  listBots as storeListBots,
  updateApproval,
  updateBot as storeUpdateBot,
  updateBotMessage,
  type ApprovalFilter,
} from "../store/bot.ts";
import { openExtStore, type ExtStore } from "../store/sqlite.ts";
import type { BotCoreBridge } from "../bridge/index.ts";

export class BotNotFoundError extends Error {
  readonly _tag = "BotNotFoundError";
  readonly botId: string;

  constructor(botId: string) {
    super(`bot not found: ${botId}`);
    this.name = "BotNotFoundError";
    this.botId = botId;
  }
}

export class BotMessageNotFoundError extends Error {
  readonly _tag = "BotMessageNotFoundError";
  readonly messageId: string;

  constructor(messageId: string) {
    super(`bot message not found: ${messageId}`);
    this.name = "BotMessageNotFoundError";
    this.messageId = messageId;
  }
}

export class ApprovalNotFoundError extends Error {
  readonly _tag = "ApprovalNotFoundError";
  readonly approvalId: string;

  constructor(approvalId: string) {
    super(`approval not found: ${approvalId}`);
    this.name = "ApprovalNotFoundError";
    this.approvalId = approvalId;
  }
}

export class BotValidationError extends Error {
  readonly _tag = "BotValidationError";

  constructor(message: string) {
    super(message);
    this.name = "BotValidationError";
  }
}

export class ApprovalInvalidStateError extends Error {
  readonly _tag = "ApprovalInvalidStateError";

  constructor(message: string) {
    super(message);
    this.name = "ApprovalInvalidStateError";
  }
}

export interface CreateBotInput {
  readonly name: string;
  readonly role?: string;
  readonly model?: string;
  readonly tools?: ReadonlyArray<string>;
}

export interface BotPatch {
  readonly name?: string;
  readonly role?: string | null;
  readonly model?: string | null;
  readonly tools?: ReadonlyArray<string>;
}

export interface DispatchInput {
  readonly text: string;
  readonly threadId?: string;
}

export interface ReplyInput {
  readonly replyToId: string;
  readonly text: string;
  readonly threadId?: string;
}

export interface SubmitApprovalInput {
  readonly botId?: string;
  readonly opType: string;
  readonly target: string;
  readonly payload?: string;
}

function withStore<T>(stateDir: string, use: (store: ExtStore) => T): T {
  const store = openExtStore(stateDir);
  try {
    return use(store);
  } finally {
    store.close();
  }
}

function requireBot(store: ExtStore, botId: string): BotRecord {
  const bot = storeGetBot(store, botId);
  if (bot === null) throw new BotNotFoundError(botId);
  return bot;
}

function memoryFile(home: string): string {
  return NodePath.join(home, "memory.json");
}

function outboxFile(home: string, messageId: string): string {
  return NodePath.join(home, "outbox", `${messageId}.json`);
}

function readMemoryNotes(home: string): ReadonlyArray<{ id: string; at: string; text: string }> {
  const file = memoryFile(home);
  if (!NodeFS.existsSync(file)) return [];
  try {
    const parsed: unknown = JSON.parse(NodeFS.readFileSync(file, "utf8"));
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      Array.isArray((parsed as { notes?: unknown }).notes)
    ) {
      return (parsed as { notes: Array<{ id: string; at: string; text: string }> }).notes;
    }
  } catch {
    // 记忆文件损坏时按空记忆处理，不阻断信箱与审批链路。
  }
  return [];
}

function writeOutboxCommand(
  home: string,
  message: BotMessageRecord,
  wakeupState: WakeupState,
): void {
  const file = outboxFile(home, message.id);
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(
    file,
    JSON.stringify(
      {
        version: 1,
        messageId: message.id,
        botId: message.botId,
        text: message.text,
        threadId: message.threadId,
        wakeupState,
        createdAt: message.createdAt,
      },
      null,
      2,
    ),
    "utf8",
  );
}

export function listBots(stateDir: string): ReadonlyArray<BotRecord> {
  return withStore(stateDir, (store) => storeListBots(store));
}

export function getBotById(stateDir: string, botId: string): BotRecord {
  return withStore(stateDir, (store) => {
    const bot = storeGetBot(store, botId);
    if (bot === null) throw new BotNotFoundError(botId);
    return bot;
  });
}

export function createBot(stateDir: string, input: CreateBotInput): BotRecord {
  const name = input.name.trim();
  if (name.length === 0) throw new BotValidationError("bot name must not be empty");
  const tools = trimTools(input.tools ?? []);
  const now = new Date().toISOString();
  return withStore(stateDir, (store) => {
    const record: BotRecord = {
      id: newBotId(),
      name,
      role: input.role?.trim() || null,
      model: input.model?.trim() || null,
      tools,
      createdAt: now,
      updatedAt: now,
    };
    insertBotRecord(store, record);
    const home = botHomeDir(store, record.id);
    NodeFS.mkdirSync(NodePath.join(home, "outbox"), { recursive: true });
    NodeFS.writeFileSync(memoryFile(home), JSON.stringify({ notes: [] }, null, 2), "utf8");
    return record;
  });
}

export function updateBotById(stateDir: string, botId: string, patch: BotPatch): BotRecord {
  if (patch.name !== undefined && patch.name.trim().length === 0) {
    throw new BotValidationError("bot name must not be empty");
  }
  return withStore(stateDir, (store) => {
    requireBot(store, botId);
    const updated = storeUpdateBot(store, botId, {
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.role !== undefined ? { role: patch.role } : {}),
      ...(patch.model !== undefined ? { model: patch.model } : {}),
      ...(patch.tools !== undefined ? { tools: trimTools(patch.tools) } : {}),
      updatedAt: new Date().toISOString(),
    });
    if (updated === null) throw new BotNotFoundError(botId);
    return updated;
  });
}

export function removeBot(stateDir: string, botId: string): void {
  withStore(stateDir, (store) => {
    requireBot(store, botId);
    deleteBotMessages(store, botId);
    deleteBotApprovals(store, botId);
    deleteBotRecord(store, botId);
    const home = botHomeDir(store, botId);
    NodeFS.rmSync(home, { recursive: true, force: true });
  });
}

export interface MemoryNote {
  readonly id: string;
  readonly at: string;
  readonly text: string;
}

export function listBotMemory(stateDir: string, botId: string): ReadonlyArray<MemoryNote> {
  return withStore(stateDir, (store) => {
    requireBot(store, botId);
    const home = botHomeDir(store, botId);
    return readMemoryNotes(home);
  });
}

export function rememberBot(stateDir: string, botId: string, text: string): MemoryNote {
  const trimmed = text.trim();
  if (trimmed.length === 0) throw new BotValidationError("memory text must not be empty");
  return withStore(stateDir, (store) => {
    requireBot(store, botId);
    const home = botHomeDir(store, botId);
    const note: MemoryNote = { id: newMemoryNoteId(), at: new Date().toISOString(), text: trimmed };
    const notes = [...readMemoryNotes(home), note];
    NodeFS.writeFileSync(memoryFile(home), JSON.stringify({ notes }, null, 2), "utf8");
    return note;
  });
}

export function dispatchToBot(
  stateDir: string,
  botId: string,
  input: DispatchInput,
): BotMessageRecord {
  const text = input.text.trim();
  if (text.length === 0) throw new BotValidationError("message text must not be empty");
  const now = new Date().toISOString();
  return withStore(stateDir, (store) => {
    requireBot(store, botId);
    const message: BotMessageRecord = {
      id: newMessageId(),
      botId,
      direction: "inbound",
      kind: "dispatch",
      status: "pending",
      text,
      replyToId: null,
      threadId: input.threadId?.trim() || null,
      wakeupState: "queued",
      receiptAt: null,
      createdAt: now,
      updatedAt: now,
    };
    insertBotMessage(store, message);
    writeOutboxCommand(botHomeDir(store, botId), message, "queued");
    return message;
  });
}

export function listBotMessageRecords(
  stateDir: string,
  botId: string,
  status?: BotMessageStatus,
): ReadonlyArray<BotMessageRecord> {
  return withStore(stateDir, (store) => {
    requireBot(store, botId);
    return listBotMessages(store, botId, status);
  });
}

function requireWakeableMessage(
  store: ExtStore,
  botId: string,
  messageId: string,
): BotMessageRecord {
  const existing = getBotMessage(store, messageId);
  if (existing === null || existing.botId !== botId) {
    throw new BotMessageNotFoundError(messageId);
  }
  if (
    existing.direction !== "inbound" ||
    existing.status !== "pending" ||
    existing.wakeupState !== "queued"
  ) {
    throw new BotValidationError(
      `message ${messageId} is ${existing.status}/${existing.wakeupState ?? "null"}, cannot be woken`,
    );
  }
  return existing;
}

export function markWaking(stateDir: string, botId: string, messageId: string): BotMessageRecord {
  const now = new Date().toISOString();
  return withStore(stateDir, (store) => {
    requireBot(store, botId);
    const existing = requireWakeableMessage(store, botId, messageId);
    const updated = updateBotMessage(store, messageId, {
      status: existing.status,
      wakeupState: "waking",
      receiptAt: existing.receiptAt,
      updatedAt: now,
    });
    if (updated === null) throw new BotMessageNotFoundError(messageId);
    writeOutboxCommand(botHomeDir(store, botId), updated, "waking");
    return updated;
  });
}

/** 只读校验：归属与可唤醒状态；供 RPC 层在判断核心可用性之前先抛 404/400。 */
export function getWakeableMessage(
  stateDir: string,
  botId: string,
  messageId: string,
): BotMessageRecord {
  return withStore(stateDir, (store) => {
    requireBot(store, botId);
    return requireWakeableMessage(store, botId, messageId);
  });
}

/**
 * 经核心桥接唤醒：先在扩展库校验归属与可唤醒状态，再经真实核心派发器派消息，
 * 派发成功后才把信箱流转为 waking。核心不可用 / 拒绝派发时错误向上抛，不静默落盘冒充唤醒。
 */
export async function wakeViaBridge(
  stateDir: string,
  botId: string,
  messageId: string,
  bridge: BotCoreBridge,
): Promise<BotMessageRecord> {
  const existing = withStore(stateDir, (store) => {
    requireBot(store, botId);
    return requireWakeableMessage(store, botId, messageId);
  });
  await bridge.wake({
    botId,
    messageId,
    text: existing.text,
    threadId: existing.threadId,
  });
  return markWaking(stateDir, botId, messageId);
}

/** 核心 run 终态回执回调：把回复写回原 inbound 消息（复用 reply 状态机与回执语义）。 */
export function recordBridgeReply(
  stateDir: string,
  botId: string,
  replyToId: string,
  text: string,
  threadId?: string,
): { reply: BotMessageRecord; original: BotMessageRecord } {
  const messages = listBotMessageRecords(stateDir, botId);
  const existing = messages.find((message) => message.id === replyToId);
  if (existing !== undefined && existing.status !== "pending") {
    const prior = messages.find(
      (message) =>
        message.direction === "outbound" &&
        message.kind === "reply" &&
        message.replyToId === replyToId,
    );
    if (prior !== undefined) return { reply: prior, original: existing };
    throw new BotValidationError(`message ${replyToId} is already ${existing.status}`);
  }
  return replyToBot(stateDir, botId, { replyToId, text, threadId });
}

export function replyToBot(
  stateDir: string,
  botId: string,
  input: ReplyInput,
): { reply: BotMessageRecord; original: BotMessageRecord } {
  const text = input.text.trim();
  if (text.length === 0) throw new BotValidationError("message text must not be empty");
  const now = new Date().toISOString();
  return withStore(stateDir, (store) => {
    requireBot(store, botId);
    const original = getBotMessage(store, input.replyToId);
    if (original === null || original.botId !== botId) {
      throw new BotMessageNotFoundError(input.replyToId);
    }
    if (original.direction !== "inbound") {
      throw new BotValidationError("can only reply to an inbound dispatch message");
    }
    const threadId = input.threadId?.trim() || original.threadId;
    const reply: BotMessageRecord = {
      id: newMessageId(),
      botId,
      direction: "outbound",
      kind: "reply",
      status: "replied",
      text,
      replyToId: original.id,
      threadId,
      wakeupState: null,
      receiptAt: now,
      createdAt: now,
      updatedAt: now,
    };
    insertBotMessage(store, reply);
    const answered = updateBotMessage(store, original.id, {
      status: "replied",
      wakeupState: "replied",
      receiptAt: now,
      updatedAt: now,
    });
    if (answered === null) throw new BotMessageNotFoundError(original.id);
    writeOutboxCommand(botHomeDir(store, botId), answered, "replied");
    return { reply, original: answered };
  });
}

export function archiveMessage(
  stateDir: string,
  botId: string,
  messageId: string,
): BotMessageRecord {
  const now = new Date().toISOString();
  return withStore(stateDir, (store) => {
    requireBot(store, botId);
    const existing = getBotMessage(store, messageId);
    if (existing === null || existing.botId !== botId) throw new BotMessageNotFoundError(messageId);
    const archived = updateBotMessage(store, messageId, {
      status: "archived",
      wakeupState: existing.wakeupState,
      receiptAt: existing.receiptAt,
      updatedAt: now,
    });
    if (archived === null) throw new BotMessageNotFoundError(messageId);
    return archived;
  });
}

export function submitApproval(stateDir: string, input: SubmitApprovalInput): ApprovalRecord {
  const opType = input.opType.trim();
  const target = input.target.trim();
  if (!isBotOpType(opType)) throw new BotValidationError(`unknown op type: ${opType}`);
  if (target.length === 0) throw new BotValidationError("approval target must not be empty");
  const now = new Date().toISOString();
  return withStore(stateDir, (store) => {
    if (input.botId !== undefined) requireBot(store, input.botId);
    const record: ApprovalRecord = {
      id: newApprovalId(),
      botId: input.botId?.trim() || null,
      opType,
      target,
      payload: input.payload?.trim() || null,
      status: "pending",
      createdAt: now,
      updatedAt: now,
      decidedAt: null,
    };
    insertApproval(store, record);
    return record;
  });
}

export function listApprovalRecords(
  stateDir: string,
  filter: ApprovalFilter,
): ReadonlyArray<ApprovalRecord> {
  return withStore(stateDir, (store) => listApprovals(store, filter));
}

export function getApprovalById(stateDir: string, approvalId: string): ApprovalRecord {
  return withStore(stateDir, (store) => {
    const approval = storeGetApproval(store, approvalId);
    if (approval === null) throw new ApprovalNotFoundError(approvalId);
    return approval;
  });
}

function decideApproval(
  store: ExtStore,
  approvalId: string,
  status: ApprovalStatus,
): ApprovalRecord {
  const existing = storeGetApproval(store, approvalId);
  if (existing === null) throw new ApprovalNotFoundError(approvalId);
  if (existing.status !== "pending") {
    throw new ApprovalInvalidStateError(
      `approval ${approvalId} is ${existing.status}, not pending`,
    );
  }
  const decided = updateApproval(store, approvalId, {
    status,
    decidedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  if (decided === null) throw new ApprovalNotFoundError(approvalId);
  return decided;
}

export function approveApproval(stateDir: string, approvalId: string): ApprovalRecord {
  return withStore(stateDir, (store) => decideApproval(store, approvalId, "approved"));
}

export function rejectApproval(stateDir: string, approvalId: string): ApprovalRecord {
  return withStore(stateDir, (store) => decideApproval(store, approvalId, "rejected"));
}

export function withdrawApproval(stateDir: string, approvalId: string): ApprovalRecord {
  return withStore(stateDir, (store) => decideApproval(store, approvalId, "withdrawn"));
}

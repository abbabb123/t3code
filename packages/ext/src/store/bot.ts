/**
 * ext · bot-store：bot 身份 / 信箱 / 审批的低层持久化，挂在共享 `ext.sqlite` 上。
 * 本层只做 INSERT / 等值读取 / 字段更新 / 删除；幂等、校验、状态流转与 not-found 文案归 bot-service。
 */
import * as NodePath from "node:path";

import {
  type ApprovalRecord,
  type BotMessageRecord,
  type BotOpType,
  type BotRecord,
  type BotMessageStatus,
  type ApprovalStatus,
  type WakeupState,
} from "../domain/bot.ts";
import type { ExtStore } from "./sqlite.ts";

export function botHomeDir(store: ExtStore, botId: string): string {
  return NodePath.join(store.paths.dir, "bots", botId);
}

interface BotRow {
  readonly id: string;
  readonly name: string;
  readonly role: string | null;
  readonly model: string | null;
  readonly tools_json: string;
  readonly created_at: string;
  readonly updated_at: string;
}

function toBotRecord(row: BotRow): BotRecord {
  let tools: ReadonlyArray<string> = [];
  try {
    const parsed: unknown = JSON.parse(row.tools_json);
    if (Array.isArray(parsed)) tools = parsed.filter((t): t is string => typeof t === "string");
  } catch {
    tools = [];
  }
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    model: row.model,
    tools,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function insertBotRecord(store: ExtStore, record: BotRecord): BotRecord {
  store.db
    .prepare(
      "INSERT INTO ext_bot (id, name, role, model, tools_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      record.id,
      record.name,
      record.role,
      record.model,
      JSON.stringify(record.tools),
      record.createdAt,
      record.updatedAt,
    );
  return record;
}

export function listBots(store: ExtStore): ReadonlyArray<BotRecord> {
  const rows = store.db
    .prepare(
      "SELECT id, name, role, model, tools_json, created_at, updated_at FROM ext_bot ORDER BY created_at, id",
    )
    .all() as unknown as BotRow[];
  return rows.map(toBotRecord);
}

export function getBot(store: ExtStore, botId: string): BotRecord | null {
  const row = store.db
    .prepare(
      "SELECT id, name, role, model, tools_json, created_at, updated_at FROM ext_bot WHERE id = ?",
    )
    .get(botId) as unknown as BotRow | undefined;
  return row === undefined ? null : toBotRecord(row);
}

export interface BotRecordPatch {
  readonly name?: string;
  readonly role?: string | null;
  readonly model?: string | null;
  readonly tools?: ReadonlyArray<string>;
  readonly updatedAt: string;
}

export function updateBot(store: ExtStore, botId: string, patch: BotRecordPatch): BotRecord | null {
  const sets: string[] = [];
  const params: unknown[] = [];
  if (patch.name !== undefined) {
    sets.push("name = ?");
    params.push(patch.name);
  }
  if (patch.role !== undefined) {
    sets.push("role = ?");
    params.push(patch.role);
  }
  if (patch.model !== undefined) {
    sets.push("model = ?");
    params.push(patch.model);
  }
  if (patch.tools !== undefined) {
    sets.push("tools_json = ?");
    params.push(JSON.stringify(patch.tools));
  }
  sets.push("updated_at = ?");
  params.push(patch.updatedAt);
  params.push(botId);
  store.db.prepare(`UPDATE ext_bot SET ${sets.join(", ")} WHERE id = ?`).run(...params);
  return getBot(store, botId);
}

export function deleteBotRecord(store: ExtStore, botId: string): boolean {
  const result = store.db.prepare("DELETE FROM ext_bot WHERE id = ?").run(botId);
  return Number(result.changes) > 0;
}

interface MessageRow {
  readonly id: string;
  readonly bot_id: string;
  readonly direction: string;
  readonly kind: string;
  readonly status: string;
  readonly text: string;
  readonly reply_to_id: string | null;
  readonly thread_id: string | null;
  readonly wakeup_state: string | null;
  readonly receipt_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

function toMessageRecord(row: MessageRow): BotMessageRecord {
  return {
    id: row.id,
    botId: row.bot_id,
    direction: row.direction as BotMessageRecord["direction"],
    kind: row.kind as BotMessageRecord["kind"],
    status: row.status as BotMessageStatus,
    text: row.text,
    replyToId: row.reply_to_id,
    threadId: row.thread_id,
    wakeupState: row.wakeup_state as WakeupState | null,
    receiptAt: row.receipt_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function insertBotMessage(store: ExtStore, record: BotMessageRecord): BotMessageRecord {
  store.db
    .prepare(
      "INSERT INTO ext_bot_message (id, bot_id, direction, kind, status, text, reply_to_id, thread_id, wakeup_state, receipt_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      record.id,
      record.botId,
      record.direction,
      record.kind,
      record.status,
      record.text,
      record.replyToId,
      record.threadId,
      record.wakeupState,
      record.receiptAt,
      record.createdAt,
      record.updatedAt,
    );
  return record;
}

export function listBotMessages(
  store: ExtStore,
  botId: string,
  status?: BotMessageStatus,
): ReadonlyArray<BotMessageRecord> {
  let sql =
    "SELECT id, bot_id, direction, kind, status, text, reply_to_id, thread_id, wakeup_state, receipt_at, created_at, updated_at FROM ext_bot_message WHERE bot_id = ?";
  const params: unknown[] = [botId];
  if (status !== undefined) {
    sql += " AND status = ?";
    params.push(status);
  }
  sql += " ORDER BY created_at, id";
  const rows = store.db.prepare(sql).all(...params) as unknown as MessageRow[];
  return rows.map(toMessageRecord);
}

export function getBotMessage(store: ExtStore, messageId: string): BotMessageRecord | null {
  const row = store.db
    .prepare(
      "SELECT id, bot_id, direction, kind, status, text, reply_to_id, thread_id, wakeup_state, receipt_at, created_at, updated_at FROM ext_bot_message WHERE id = ?",
    )
    .get(messageId) as unknown as MessageRow | undefined;
  return row === undefined ? null : toMessageRecord(row);
}

export interface MessageRecordPatch {
  readonly status?: BotMessageStatus;
  readonly wakeupState?: WakeupState | null;
  readonly receiptAt?: string | null;
  readonly updatedAt: string;
}

export function updateBotMessage(
  store: ExtStore,
  messageId: string,
  patch: MessageRecordPatch,
): BotMessageRecord | null {
  const sets: string[] = [];
  const params: unknown[] = [];
  if (patch.status !== undefined) {
    sets.push("status = ?");
    params.push(patch.status);
  }
  if (patch.wakeupState !== undefined) {
    sets.push("wakeup_state = ?");
    params.push(patch.wakeupState);
  }
  if (patch.receiptAt !== undefined) {
    sets.push("receipt_at = ?");
    params.push(patch.receiptAt);
  }
  sets.push("updated_at = ?");
  params.push(patch.updatedAt);
  params.push(messageId);
  store.db.prepare(`UPDATE ext_bot_message SET ${sets.join(", ")} WHERE id = ?`).run(...params);
  return getBotMessage(store, messageId);
}

export function deleteBotMessages(store: ExtStore, botId: string): void {
  store.db.prepare("DELETE FROM ext_bot_message WHERE bot_id = ?").run(botId);
}

interface ApprovalRow {
  readonly id: string;
  readonly bot_id: string | null;
  readonly op_type: string;
  readonly target: string;
  readonly payload: string | null;
  readonly status: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly decided_at: string | null;
}

function toApprovalRecord(row: ApprovalRow): ApprovalRecord {
  return {
    id: row.id,
    botId: row.bot_id,
    opType: row.op_type as BotOpType,
    target: row.target,
    payload: row.payload,
    status: row.status as ApprovalStatus,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    decidedAt: row.decided_at,
  };
}

export function insertApproval(store: ExtStore, record: ApprovalRecord): ApprovalRecord {
  store.db
    .prepare(
      "INSERT INTO ext_bot_approval (id, bot_id, op_type, target, payload, status, created_at, updated_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      record.id,
      record.botId,
      record.opType,
      record.target,
      record.payload,
      record.status,
      record.createdAt,
      record.updatedAt,
      record.decidedAt,
    );
  return record;
}

export interface ApprovalFilter {
  readonly botId?: string;
  readonly status?: ApprovalStatus;
}

export function listApprovals(
  store: ExtStore,
  filter: ApprovalFilter,
): ReadonlyArray<ApprovalRecord> {
  let sql =
    "SELECT id, bot_id, op_type, target, payload, status, created_at, updated_at, decided_at FROM ext_bot_approval WHERE 1 = 1";
  const params: unknown[] = [];
  if (filter.botId !== undefined) {
    sql += " AND bot_id = ?";
    params.push(filter.botId);
  }
  if (filter.status !== undefined) {
    sql += " AND status = ?";
    params.push(filter.status);
  }
  sql += " ORDER BY created_at, id";
  const rows = store.db.prepare(sql).all(...params) as unknown as ApprovalRow[];
  return rows.map(toApprovalRecord);
}

export function getApproval(store: ExtStore, approvalId: string): ApprovalRecord | null {
  const row = store.db
    .prepare(
      "SELECT id, bot_id, op_type, target, payload, status, created_at, updated_at, decided_at FROM ext_bot_approval WHERE id = ?",
    )
    .get(approvalId) as unknown as ApprovalRow | undefined;
  return row === undefined ? null : toApprovalRecord(row);
}

export interface ApprovalRecordPatch {
  readonly status: ApprovalStatus;
  readonly decidedAt: string | null;
  readonly updatedAt: string;
}

export function updateApproval(
  store: ExtStore,
  approvalId: string,
  patch: ApprovalRecordPatch,
): ApprovalRecord | null {
  store.db
    .prepare("UPDATE ext_bot_approval SET status = ?, decided_at = ?, updated_at = ? WHERE id = ?")
    .run(patch.status, patch.decidedAt, patch.updatedAt, approvalId);
  return getApproval(store, approvalId);
}

export function deleteBotApprovals(store: ExtStore, botId: string): void {
  store.db.prepare("DELETE FROM ext_bot_approval WHERE bot_id = ?").run(botId);
}

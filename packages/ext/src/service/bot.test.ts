import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  approveApproval,
  archiveMessage,
  createBot,
  dispatchToBot,
  getApprovalById,
  getBotById,
  listApprovalRecords,
  listBotMemory,
  listBotMessageRecords,
  listBots,
  markWaking,
  rejectApproval,
  rememberBot,
  removeBot,
  replyToBot,
  submitApproval,
  updateBotById,
  recordBridgeReply,
  wakeViaBridge,
  withdrawApproval,
  ApprovalInvalidStateError,
  ApprovalNotFoundError,
  BotMessageNotFoundError,
  BotNotFoundError,
  BotValidationError,
} from "./bot.ts";
import { openExtStore } from "../store/sqlite.ts";

function makeStateDir(): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-bot-service-"));
}

describe("bot-service", () => {
  it("createBot persists identity, creates the home directory and an empty memory file", () => {
    const stateDir = makeStateDir();

    const bot = createBot(stateDir, {
      name: "Reviewer",
      role: "reviewer",
      model: "haiku",
      tools: ["git", "git", "shell"],
    });

    expect(bot.id).toMatch(/^bot_[a-z0-9]+$/);
    expect(bot.name).toEqual("Reviewer");
    expect(bot.role).toEqual("reviewer");
    expect(bot.model).toEqual("haiku");
    expect(bot.tools).toEqual(["git", "shell"]);

    const home = NodePath.join(stateDir, "ext", "bots", bot.id);
    expect(NodeFS.existsSync(NodePath.join(home, "memory.json"))).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(home, "outbox"))).toBe(true);

    const fetched = getBotById(stateDir, bot.id);
    expect(fetched).toEqual(bot);
    expect(listBots(stateDir)).toHaveLength(1);
  });

  it("an empty bot name is rejected and leaves no record", () => {
    const stateDir = makeStateDir();

    expect(() => createBot(stateDir, { name: "   " })).toThrow(BotValidationError);
    expect(listBots(stateDir)).toHaveLength(0);
  });

  it("updateBot patches fields, keeps omitted ones and clears nullable fields with null", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Demo", role: "r", model: "m", tools: ["a"] });

    const updated = updateBotById(stateDir, bot.id, { role: "triage", tools: ["b", "c"] });

    expect(updated.name).toEqual("Demo");
    expect(updated.role).toEqual("triage");
    expect(updated.model).toEqual("m");
    expect(updated.tools).toEqual(["b", "c"]);

    const cleared = updateBotById(stateDir, bot.id, { role: null, model: null });
    expect(cleared.role).toBeNull();
    expect(cleared.model).toBeNull();
  });

  it("updateBot on a missing bot throws BotNotFoundError", () => {
    const stateDir = makeStateDir();
    expect(() => updateBotById(stateDir, "bot_missing", { name: "X" })).toThrow(BotNotFoundError);
  });

  it("removeBot drops the record, its messages, approvals and the home directory", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Disposable" });
    dispatchToBot(stateDir, bot.id, { text: "hello" });
    submitApproval(stateDir, { botId: bot.id, opType: "merge", target: "main" });
    const home = NodePath.join(stateDir, "ext", "bots", bot.id);
    expect(NodeFS.existsSync(home)).toBe(true);

    removeBot(stateDir, bot.id);

    expect(NodeFS.existsSync(home)).toBe(false);
    expect(listBots(stateDir)).toHaveLength(0);
    expect(listApprovalRecords(stateDir, {})).toHaveLength(0);
  });

  it("memory notes persist to the bot's own memory file and read back", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Memory" });

    const note = rememberBot(stateDir, bot.id, "prefers concise replies");
    const notes = listBotMemory(stateDir, bot.id);

    expect(notes).toHaveLength(1);
    expect(notes[0]?.text).toEqual("prefers concise replies");
    expect(note.id).toEqual(notes[0]?.id);

    const memoryFile = NodePath.join(stateDir, "ext", "bots", bot.id, "memory.json");
    const parsed = JSON.parse(NodeFS.readFileSync(memoryFile, "utf8")) as {
      notes: Array<{ text: string }>;
    };
    expect(parsed.notes[0]?.text).toEqual("prefers concise replies");
  });

  it("blank memory text is rejected", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Memory" });
    expect(() => rememberBot(stateDir, bot.id, "  ")).toThrow(BotValidationError);
    expect(listBotMemory(stateDir, bot.id)).toHaveLength(0);
  });

  it("dispatchToBot records an inbound queued message and writes an outbox command file", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Worker" });

    const message = dispatchToBot(stateDir, bot.id, {
      text: "fix the flaky test",
      threadId: "thread_1",
    });

    expect(message.direction).toEqual("inbound");
    expect(message.kind).toEqual("dispatch");
    expect(message.status).toEqual("pending");
    expect(message.wakeupState).toEqual("queued");
    expect(message.threadId).toEqual("thread_1");

    const outbox = NodePath.join(stateDir, "ext", "bots", bot.id, "outbox", `${message.id}.json`);
    expect(NodeFS.existsSync(outbox)).toBe(true);
    const command = JSON.parse(NodeFS.readFileSync(outbox, "utf8")) as {
      wakeupState: string;
      threadId: string | null;
    };
    expect(command.wakeupState).toEqual("queued");
    expect(command.threadId).toEqual("thread_1");

    const messages = listBotMessageRecords(stateDir, bot.id);
    expect(messages).toHaveLength(1);
  });

  it("markWaking moves the wakeup state to waking and updates the outbox command", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Worker" });
    const message = dispatchToBot(stateDir, bot.id, { text: "wake me" });

    const waking = markWaking(stateDir, bot.id, message.id);

    expect(waking.wakeupState).toEqual("waking");
    const outbox = NodePath.join(stateDir, "ext", "bots", bot.id, "outbox", `${message.id}.json`);
    const command = JSON.parse(NodeFS.readFileSync(outbox, "utf8")) as { wakeupState: string };
    expect(command.wakeupState).toEqual("waking");
  });

  it("markWaking rejects a message that is no longer pending", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Worker" });
    const pending = dispatchToBot(stateDir, bot.id, { text: "wake me" });

    // 已回复的消息不可再唤醒。
    replyToBot(stateDir, bot.id, { replyToId: pending.id, text: "done" });
    expect(() => markWaking(stateDir, bot.id, pending.id)).toThrow(BotValidationError);

    // 归档消息不可再唤醒。
    const archived = dispatchToBot(stateDir, bot.id, { text: "archive me" });
    archiveMessage(stateDir, bot.id, archived.id);
    expect(() => markWaking(stateDir, bot.id, archived.id)).toThrow(BotValidationError);

    // 已处于 waking 的消息不可重复唤醒。
    const waking = dispatchToBot(stateDir, bot.id, { text: "once" });
    markWaking(stateDir, bot.id, waking.id);
    expect(() => markWaking(stateDir, bot.id, waking.id)).toThrow(BotValidationError);
  });

  it("wakeViaBridge dispatches through the injected bridge before flipping waking", async () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Worker" });
    const message = dispatchToBot(stateDir, bot.id, { text: "fix the test", threadId: "thread_9" });
    const dispatched: Array<{ threadId: string; text: string; messageId: string }> = [];
    const bridge = {
      wake: async (input: {
        botId: string;
        messageId: string;
        text: string;
        threadId: string | null;
      }) => {
        dispatched.push({
          threadId: input.threadId ?? "",
          text: input.text,
          messageId: input.messageId,
        });
        return {
          threadId: input.threadId ?? "",
          commandId: "cmd_1",
          messageId: "msg_1",
          sequence: 3,
        };
      },
      subscribeRunReceipts: async () => () => {},
    };

    const waking = await wakeViaBridge(stateDir, bot.id, message.id, bridge);

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.threadId).toEqual("thread_9");
    expect(dispatched[0]?.text).toEqual("fix the test");
    expect(waking.wakeupState).toEqual("waking");
  });

  it("recordBridgeReply marks the original message replied with a receipt", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Worker" });
    const original = dispatchToBot(stateDir, bot.id, { text: "answer" });

    const { reply, original: answered } = recordBridgeReply(
      stateDir,
      bot.id,
      original.id,
      "bridge output",
    );

    expect(reply.direction).toEqual("outbound");
    expect(answered.status).toEqual("replied");
    expect(answered.receiptAt).not.toBeNull();
  });

  it("recordBridgeReply is idempotent for repeated terminal events", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Worker" });
    const original = dispatchToBot(stateDir, bot.id, { text: "answer" });

    const first = recordBridgeReply(stateDir, bot.id, original.id, "bridge output");
    const second = recordBridgeReply(stateDir, bot.id, original.id, "bridge output again");

    expect(second.reply.id).toEqual(first.reply.id);
    expect(
      listBotMessageRecords(stateDir, bot.id).filter((m) => m.direction === "outbound"),
    ).toHaveLength(1);
  });

  it("recordBridgeReply rejects a replied/archived message that has no prior reply", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Worker" });
    const original = dispatchToBot(stateDir, bot.id, { text: "answer" });
    archiveMessage(stateDir, bot.id, original.id);

    expect(() => recordBridgeReply(stateDir, bot.id, original.id, "late output")).toThrow(
      BotValidationError,
    );
  });

  it("replyToBot records an outbound reply, links it and marks the original replied with a receipt", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Worker" });
    const original = dispatchToBot(stateDir, bot.id, { text: "answer this", threadId: "thread_9" });

    const { reply, original: answered } = replyToBot(stateDir, bot.id, {
      replyToId: original.id,
      text: "done",
    });

    expect(reply.direction).toEqual("outbound");
    expect(reply.kind).toEqual("reply");
    expect(reply.replyToId).toEqual(original.id);
    expect(reply.receiptAt).not.toBeNull();
    expect(answered.status).toEqual("replied");
    expect(answered.wakeupState).toEqual("replied");
    expect(answered.receiptAt).not.toBeNull();
    expect(answered.threadId).toEqual("thread_9");

    const messages = listBotMessageRecords(stateDir, bot.id);
    expect(messages).toHaveLength(2);
  });

  it("replying to a missing or non-dispatch message throws", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Worker" });
    const other = createBot(stateDir, { name: "Other" });
    const original = dispatchToBot(stateDir, bot.id, { text: "inbound" });
    const outbound = replyToBot(stateDir, bot.id, { replyToId: original.id, text: "reply" }).reply;

    expect(() => replyToBot(stateDir, bot.id, { replyToId: "msg_missing", text: "x" })).toThrow(
      BotMessageNotFoundError,
    );
    expect(() => replyToBot(stateDir, other.id, { replyToId: original.id, text: "x" })).toThrow(
      BotMessageNotFoundError,
    );
    expect(() => replyToBot(stateDir, bot.id, { replyToId: outbound.id, text: "x" })).toThrow(
      BotValidationError,
    );
  });

  it("archiveMessage moves a message to archived", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Worker" });
    const message = dispatchToBot(stateDir, bot.id, { text: "archived soon" });

    const archived = archiveMessage(stateDir, bot.id, message.id);

    expect(archived.status).toEqual("archived");
    expect(listBotMessageRecords(stateDir, bot.id, "archived")).toHaveLength(1);
  });

  it("submitApproval queues a pending request tied to a bot", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Gate" });

    const approval = submitApproval(stateDir, {
      botId: bot.id,
      opType: "delete_branch",
      target: "feature/x",
      payload: '{"reason":"stale"}',
    });

    expect(approval.id).toMatch(/^apr_[a-z0-9]+$/);
    expect(approval.status).toEqual("pending");
    expect(approval.botId).toEqual(bot.id);
    expect(approval.decidedAt).toBeNull();
    expect(getApprovalById(stateDir, approval.id)).toEqual(approval);
  });

  it("submitApproval rejects unknown op types and blank targets, and an unknown bot", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Gate" });

    expect(() => submitApproval(stateDir, { opType: "merge", target: "  " })).toThrow(
      BotValidationError,
    );
    expect(() => submitApproval(stateDir, { opType: "push", target: "main" })).toThrow(
      BotValidationError,
    );
    expect(() =>
      submitApproval(stateDir, { botId: "bot_missing", opType: "merge", target: "main" }),
    ).toThrow(BotNotFoundError);
    expect(listApprovalRecords(stateDir, {})).toHaveLength(0);
  });

  it("approve/reject/withdraw decide a pending request; a second decision is invalid", () => {
    const stateDir = makeStateDir();
    const approved = submitApproval(stateDir, { opType: "merge", target: "main" });
    const rejected = submitApproval(stateDir, { opType: "close", target: "thread_1" });
    const withdrawn = submitApproval(stateDir, { opType: "comment", target: "thread_2" });

    expect(approveApproval(stateDir, approved.id).status).toEqual("approved");
    expect(rejectApproval(stateDir, rejected.id).status).toEqual("rejected");
    expect(withdrawApproval(stateDir, withdrawn.id).status).toEqual("withdrawn");

    for (const decided of [approved, rejected, withdrawn]) {
      expect(() => approveApproval(stateDir, decided.id)).toThrow(ApprovalInvalidStateError);
    }
    expect(() => getApprovalById(stateDir, "apr_missing")).toThrow(ApprovalNotFoundError);
  });

  it("approval list filters by status and botId", () => {
    const stateDir = makeStateDir();
    const bot = createBot(stateDir, { name: "Gate" });
    const pending = submitApproval(stateDir, { botId: bot.id, opType: "merge", target: "a" });
    const done = submitApproval(stateDir, { opType: "clean_worktree", target: "wt" });
    approveApproval(stateDir, done.id);

    expect(listApprovalRecords(stateDir, { status: "pending" })).toHaveLength(1);
    expect(listApprovalRecords(stateDir, { botId: bot.id })).toHaveLength(1);
    expect(listApprovalRecords(stateDir, { status: "approved" }).map((item) => item.id)).toEqual([
      done.id,
    ]);
    expect(pending.botId).toEqual(bot.id);
  });

  it("creates the bot tables with the expected columns", () => {
    const stateDir = makeStateDir();
    const store = openExtStore(stateDir);
    try {
      const botColumns = store.db
        .prepare("PRAGMA table_info(ext_bot)")
        .all() as unknown as ReadonlyArray<{ name: string }>;
      expect(botColumns.map((column) => column.name)).toEqual([
        "id",
        "name",
        "role",
        "model",
        "tools_json",
        "created_at",
        "updated_at",
      ]);
      const messageColumns = store.db
        .prepare("PRAGMA table_info(ext_bot_message)")
        .all() as unknown as ReadonlyArray<{ name: string }>;
      expect(messageColumns.map((column) => column.name)).toEqual([
        "id",
        "bot_id",
        "direction",
        "kind",
        "status",
        "text",
        "reply_to_id",
        "thread_id",
        "wakeup_state",
        "receipt_at",
        "created_at",
        "updated_at",
      ]);
      const approvalColumns = store.db
        .prepare("PRAGMA table_info(ext_bot_approval)")
        .all() as unknown as ReadonlyArray<{ name: string }>;
      expect(approvalColumns.map((column) => column.name)).toEqual([
        "id",
        "bot_id",
        "op_type",
        "target",
        "payload",
        "status",
        "created_at",
        "updated_at",
        "decided_at",
      ]);
    } finally {
      store.close();
    }
  });

  it("bot state persists in ext.sqlite and does not create the core statev2.sqlite", () => {
    const stateDir = makeStateDir();
    createBot(stateDir, { name: "Isolated" });

    expect(NodeFS.existsSync(NodePath.join(stateDir, "ext", "ext.sqlite"))).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(stateDir, "statev2.sqlite"))).toBe(false);
  });
});

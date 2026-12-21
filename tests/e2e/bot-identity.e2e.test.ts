// 功能点「bot 身份 / 家目录 / 记忆 / 信箱 / 审批闸门」
// L4 真进程：独立 Node 子进程跑真实 CLI `bin.ts ext bot ...`，断言身份落库、家目录与记忆文件、
// 信箱状态流转、审批闸门与扩展库隔离；不 mock 自身代码，临时 base-dir 用例结束清理。
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  extDb,
  makeBaseDir,
  removeBaseDir,
  runExtBot,
} from "../helpers/extCliHelper.ts";

describe("ext bot identity and mailbox (real subprocess)", () => {
  it("create persists the bot, home directory and memory file; list/show read it back", () => {
    const baseDir = makeBaseDir();
    try {
      const created = runExtBot(
        ["create", "--name", "Reviewer", "--role", "reviewer", "--tools", "git,shell", "--json"],
        baseDir,
      );
      expect(created.exit).toBe(0);
      const bot = JSON.parse(created.stdout) as {
        id: string;
        name: string;
        tools: string[];
      };
      expect(bot.id).toMatch(/^bot_[a-z0-9]+$/);
      expect(bot.name).toBe("Reviewer");
      expect(bot.tools).toEqual(["git", "shell"]);

      const home = NodePath.join(baseDir, "userdata", "ext", "bots", bot.id);
      expect(NodeFS.existsSync(NodePath.join(home, "memory.json"))).toBe(true);
      expect(NodeFS.existsSync(NodePath.join(home, "outbox"))).toBe(true);

      const list = runExtBot(["list", "--json"], baseDir);
      expect(list.exit).toBe(0);
      const listed = JSON.parse(list.stdout) as { bots: Array<{ id: string }> };
      expect(listed.bots).toHaveLength(1);

      const show = runExtBot(["show", bot.id, "--json"], baseDir);
      expect(show.exit).toBe(0);
      const showBody = JSON.parse(show.stdout) as { id: string };
      expect(showBody.id).toBe(bot.id);
    } finally {
      removeBaseDir(baseDir);
    }
  });

  it("memory add writes the bot's own memory file; dispatch wakes, reply receipts, archive closes", () => {
    const baseDir = makeBaseDir();
    try {
      const created = JSON.parse(
        runExtBot(["create", "--name", "Worker", "--json"], baseDir).stdout,
      ) as { id: string };

      const memory = runExtBot(["memory", "add", created.id, "likes short replies"], baseDir);
      expect(memory.exit).toBe(0);
      const memoryList = runExtBot(["memory", "list", created.id, "--json"], baseDir);
      const notes = JSON.parse(memoryList.stdout) as { notes: Array<{ text: string }> };
      expect(notes.notes[0]?.text).toBe("likes short replies");

      const dispatched = JSON.parse(
        runExtBot(
          ["msg", "dispatch", created.id, "fix the test", "--thread", "thread_1", "--json"],
          baseDir,
        ).stdout,
      ) as { id: string; status: string; wakeupState: string };
      expect(dispatched.status).toBe("pending");
      expect(dispatched.wakeupState).toBe("queued");

      const outbox = NodePath.join(
        baseDir,
        "userdata",
        "ext",
        "bots",
        created.id,
        "outbox",
        `${dispatched.id}.json`,
      );
      expect(NodeFS.existsSync(outbox)).toBe(true);

      const wake = JSON.parse(
        runExtBot(["msg", "wake", created.id, dispatched.id, "--json"], baseDir).stdout,
      ) as { wakeupState: string };
      expect(wake.wakeupState).toBe("waking");

      const reply = JSON.parse(
        runExtBot(
          ["msg", "reply", created.id, dispatched.id, "done", "--json"],
          baseDir,
        ).stdout,
      ) as { original: { status: string; receiptAt: string | null } };
      expect(reply.original.status).toBe("replied");
      expect(reply.original.receiptAt).not.toBeNull();

      const archived = JSON.parse(
        runExtBot(["msg", "archive", created.id, dispatched.id, "--json"], baseDir).stdout,
      ) as { status: string };
      expect(archived.status).toBe("archived");
    } finally {
      removeBaseDir(baseDir);
    }
  });

  it("approval gate queues pending, approves, and refuses a second decision", () => {
    const baseDir = makeBaseDir();
    try {
      const submitted = JSON.parse(
        runExtBot(["approval", "submit", "merge", "main", "--json"], baseDir).stdout,
      ) as { id: string; status: string };
      expect(submitted.status).toBe("pending");

      const approved = runExtBot(["approval", "approve", submitted.id], baseDir);
      expect(approved.exit).toBe(0);
      expect(approved.stdout).toContain("approved");

      const double = runExtBot(["approval", "approve", submitted.id], baseDir);
      expect(double.exit).not.toBe(0);
      expect(double.stderr).toContain("not pending");

      const missing = runExtBot(["approval", "get", "apr_missing"], baseDir);
      expect(missing.exit).not.toBe(0);
      expect(missing.stderr).toContain("approval not found");
    } finally {
      removeBaseDir(baseDir);
    }
  });

  it("bot state persists to ext.sqlite and does not create the core statev2.sqlite", () => {
    const baseDir = makeBaseDir();
    try {
      expect(runExtBot(["create", "--name", "Isolated", "--json"], baseDir).exit).toBe(0);
      expect(NodeFS.existsSync(extDb(baseDir))).toBe(true);
      expect(NodeFS.existsSync(NodePath.join(baseDir, "userdata", "statev2.sqlite"))).toBe(false);
    } finally {
      removeBaseDir(baseDir);
    }
  });

  it("rm drops the bot record and its home directory", () => {
    const baseDir = makeBaseDir();
    try {
      const bot = JSON.parse(
        runExtBot(["create", "--name", "Disposable", "--json"], baseDir).stdout,
      ) as { id: string };
      const home = NodePath.join(baseDir, "userdata", "ext", "bots", bot.id);
      expect(NodeFS.existsSync(home)).toBe(true);

      const removed = runExtBot(["rm", bot.id], baseDir);
      expect(removed.exit).toBe(0);
      expect(removed.stdout).toBe("removed");
      expect(NodeFS.existsSync(home)).toBe(false);

      const list = runExtBot(["list"], baseDir);
      expect(list.stdout).toBe("no bots tracked");
    } finally {
      removeBaseDir(baseDir);
    }
  });
});

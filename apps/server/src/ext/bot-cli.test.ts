import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NetService from "@t3tools/shared/Net";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { Command } from "effect/cli";
import * as TestConsole from "effect/testing/TestConsole";

import { extCommand } from "./cli.ts";
import type {
  ApprovalRecord,
  BotMessageRecord,
  BotRecord,
} from "../../../../packages/ext/src/service/bot.ts";

const CliTestLayer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  FetchHttpClient.layer,
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
);

function runExt(args: ReadonlyArray<string>) {
  return Command.runWith(extCommand, { version: "0.0.0" })(args);
}

function lastJson<T>(lines: ReadonlyArray<string>): T {
  return JSON.parse(lines.at(-1) ?? "") as T;
}

it.effect("create then show --json returns the bot record and list reads it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-cli-" });

    yield* runExt([
      "bot",
      "create",
      "--base-dir",
      baseDir,
      "--name",
      "Reviewer",
      "--role",
      "reviewer",
      "--model",
      "haiku",
      "--tools",
      "git,shell",
    ]);
    yield* runExt(["bot", "list", "--json", "--base-dir", baseDir]);

    const lines = yield* TestConsole.logLines;
    const listed = lastJson<{ bots: BotRecord[] }>(lines);
    assert.equal(listed.bots.length, 1);
    const bot = listed.bots[0] as BotRecord;
    assert.equal(bot.name, "Reviewer");
    assert.equal(bot.role, "reviewer");
    assert.deepEqual(bot.tools, ["git", "shell"]);

    yield* runExt(["bot", "show", bot.id, "--json", "--base-dir", baseDir]);
    const showLines = yield* TestConsole.logLines;
    const shown = lastJson<BotRecord>(showLines);
    assert.equal(shown.id, bot.id);
    assert.equal(shown.name, "Reviewer");

    const home = NodePath.join(baseDir, "userdata", "ext", "bots", bot.id);
    assert.isTrue(NodeFS.existsSync(NodePath.join(home, "memory.json")));
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("update patches role and tools while keeping the omitted fields", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-cli-" });

    yield* runExt(["bot", "create", "--base-dir", baseDir, "--name", "Demo", "--role", "r"]);
    yield* runExt(["bot", "list", "--json", "--base-dir", baseDir]);
    const lines = yield* TestConsole.logLines;
    const bot = lastJson<{ bots: BotRecord[] }>(lines).bots[0] as BotRecord;

    yield* runExt([
      "bot",
      "update",
      bot.id,
      "--role",
      "triage",
      "--tools",
      "a,b",
      "--json",
      "--base-dir",
      baseDir,
    ]);
    const updateLines = yield* TestConsole.logLines;
    const updated = lastJson<BotRecord>(updateLines);
    assert.equal(updated.name, "Demo");
    assert.equal(updated.role, "triage");
    assert.deepEqual(updated.tools, ["a", "b"]);
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("create without a name exits non-zero and leaves no bot", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-cli-" });

    yield* runExt(["bot", "create", "--base-dir", baseDir]);
    assert.equal(process.exitCode, 1);
    const errors = yield* TestConsole.errorLines;
    assert.include(errors.join("\n"), "bot name must not be empty");

    yield* runExt(["bot", "list", "--base-dir", baseDir]);
    const lines = yield* TestConsole.logLines;
    assert.equal(lines.at(-1), "no bots tracked");
    process.exitCode = 0;
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("memory add and list round-trip through the bot's own file", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-cli-" });

    yield* runExt(["bot", "create", "--base-dir", baseDir, "--name", "Memory"]);
    yield* runExt(["bot", "list", "--json", "--base-dir", baseDir]);
    const lines = yield* TestConsole.logLines;
    const bot = lastJson<{ bots: BotRecord[] }>(lines).bots[0] as BotRecord;

    yield* runExt(["bot", "memory", "add", bot.id, "likes short replies", "--base-dir", baseDir]);
    yield* runExt(["bot", "memory", "list", bot.id, "--json", "--base-dir", baseDir]);
    const memoryLines = yield* TestConsole.logLines;
    const notes = lastJson<{ notes: Array<{ text: string }> }>(memoryLines).notes;
    assert.equal(notes.length, 1);
    assert.equal(notes[0]?.text, "likes short replies");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("mailbox dispatch, wake, reply and archive flow through statuses", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-cli-" });

    yield* runExt(["bot", "create", "--base-dir", baseDir, "--name", "Worker"]);
    yield* runExt(["bot", "list", "--json", "--base-dir", baseDir]);
    const listLines = yield* TestConsole.logLines;
    const bot = lastJson<{ bots: BotRecord[] }>(listLines).bots[0] as BotRecord;

    yield* runExt([
      "bot",
      "msg",
      "dispatch",
      bot.id,
      "fix the test",
      "--thread",
      "thread_1",
      "--base-dir",
      baseDir,
    ]);
    const dispatchLines = yield* TestConsole.logLines;
    const dispatch = lastJson<BotMessageRecord>(dispatchLines);
    assert.equal(dispatch.status, "pending");
    assert.equal(dispatch.wakeupState, "queued");
    assert.equal(dispatch.threadId, "thread_1");

    yield* runExt(["bot", "msg", "wake", bot.id, dispatch.id, "--base-dir", baseDir]);
    assert.equal(process.exitCode, 1);
    const wakeErrors = yield* TestConsole.errorLines;
    assert.include(wakeErrors.join("\n"), "requires the running server");
    process.exitCode = 0;

    yield* runExt([
      "bot",
      "msg",
      "reply",
      bot.id,
      dispatch.id,
      "done",
      "--json",
      "--base-dir",
      baseDir,
    ]);
    const replyLines = yield* TestConsole.logLines;
    const replyResult = lastJson<{ reply: BotMessageRecord; original: BotMessageRecord }>(replyLines);
    assert.equal(replyResult.original.status, "replied");
    assert.equal(replyResult.reply.replyToId, dispatch.id);

    yield* runExt(["bot", "msg", "archive", bot.id, dispatch.id, "--base-dir", baseDir]);
    const archiveLines = yield* TestConsole.logLines;
    const archived = lastJson<BotMessageRecord>(archiveLines);
    assert.equal(archived.status, "archived");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("approval submit, approve and double-decide invalidation through the gate", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-cli-" });

    yield* runExt([
      "bot",
      "approval",
      "submit",
      "merge",
      "main",
      "--base-dir",
      baseDir,
      "--json",
    ]);
    const submitLines = yield* TestConsole.logLines;
    const approval = lastJson<ApprovalRecord>(submitLines);
    assert.equal(approval.status, "pending");

    yield* runExt(["bot", "approval", "approve", approval.id, "--base-dir", baseDir]);
    const approveLines = yield* TestConsole.logLines;
    assert.include(approveLines.at(-1) ?? "", "approved");

    yield* runExt(["bot", "approval", "approve", approval.id, "--base-dir", baseDir]);
    assert.equal(process.exitCode, 1);
    const errors = yield* TestConsole.errorLines;
    assert.include(errors.join("\n"), "not pending");
    process.exitCode = 0;

    yield* runExt(["bot", "approval", "get", "apr_missing", "--base-dir", baseDir]);
    assert.equal(process.exitCode, 1);
    const missing = yield* TestConsole.errorLines;
    assert.include(missing.join("\n"), "approval not found");
    process.exitCode = 0;
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("rm drops the bot record and its home directory", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-cli-" });

    yield* runExt(["bot", "create", "--base-dir", baseDir, "--name", "Disposable"]);
    yield* runExt(["bot", "list", "--json", "--base-dir", baseDir]);
    const lines = yield* TestConsole.logLines;
    const bot = lastJson<{ bots: BotRecord[] }>(lines).bots[0] as BotRecord;
    const home = NodePath.join(baseDir, "userdata", "ext", "bots", bot.id);
    assert.isTrue(NodeFS.existsSync(home));

    yield* runExt(["bot", "rm", bot.id, "--base-dir", baseDir]);
    assert.isFalse(NodeFS.existsSync(home));

    yield* runExt(["bot", "list", "--base-dir", baseDir]);
    const after = yield* TestConsole.logLines;
    assert.equal(after.at(-1), "no bots tracked");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

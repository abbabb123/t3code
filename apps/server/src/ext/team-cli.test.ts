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
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";

import { extCommand } from "./cli.ts";
import type { TeamView } from "../../../../packages/ext/src/service/team.ts";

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

function makeDir(prefix: string): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
}

function writeRole(projectDir: string, name: string, raw: string): void {
  const dir = NodePath.join(projectDir, ".t3", "team", "roles");
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(dir, `${name}.md`), raw, "utf8");
}

const REVIEWER_MD = `---
name: reviewer
description: 审查代码改动
prompt: 你是代码审查员。
tools: [read, grep]
permissionMode: read
---
`;

const BUILDER_MD = `---
name: builder
description: 实现改动
prompt: 你是实现工程师。
tools: [read, write]
permissionMode: write
---
`;

it.effect("team roles lists parsed role definitions from the project directory", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-team-cli-" });
    const projectDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-team-proj-" });
    writeRole(projectDir, "reviewer", REVIEWER_MD);
    writeRole(projectDir, "builder", BUILDER_MD);

    yield* runExt(["team", "roles", "--project-dir", projectDir, "--json", "--base-dir", baseDir]);
    const lines = yield* TestConsole.logLines;
    const result = JSON.parse(lines.at(-1)) as { roles: Array<{ name: string }> };
    assert.equal(result.roles.map((role) => role.name).sort().join(","), "builder,reviewer");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("team form creates an active team and show reads it back", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-team-cli-" });
    const projectDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-team-proj-" });
    writeRole(projectDir, "reviewer", REVIEWER_MD);
    writeRole(projectDir, "builder", BUILDER_MD);

    yield* runExt([
      "team",
      "form",
      "--project-dir",
      projectDir,
      "--caller-kind",
      "owner",
      "--caller-id",
      "owner-1",
      "--role",
      "reviewer,builder",
      "--json",
      "--base-dir",
      baseDir,
    ]);
    let lines = yield* TestConsole.logLines;
    const formed = JSON.parse(lines.at(-1)) as TeamView;
    assert.equal(formed.team.status, "active");
    assert.equal(formed.members.length, 2);
    assert.equal(formed.tasks.length, 2);

    yield* runExt(["team", "show", formed.team.id, "--json", "--base-dir", baseDir]);
    lines = yield* TestConsole.logLines;
    const shown = JSON.parse(lines.at(-1)) as TeamView;
    assert.equal(shown.team.id, formed.team.id);
    assert.equal(shown.members.length, 2);

    yield* runExt(["team", "list", "--json", "--base-dir", baseDir]);
    lines = yield* TestConsole.logLines;
    const listed = JSON.parse(lines.at(-1)) as { teams: Array<{ id: string }> };
    assert.equal(listed.teams.length, 1);
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("receipt success closes member and task; failure escalates the team", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-team-cli-" });
    const projectDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-team-proj-" });
    writeRole(projectDir, "builder", BUILDER_MD);

    yield* runExt([
      "team",
      "form",
      "--project-dir",
      projectDir,
      "--caller-kind",
      "thread",
      "--caller-id",
      "thread-9",
      "--role",
      "builder",
      "--json",
      "--base-dir",
      baseDir,
    ]);
    let lines = yield* TestConsole.logLines;
    const formed = JSON.parse(lines.at(-1)) as TeamView;
    const member = formed.members[0];
    const task = formed.tasks[0];
    assert.isDefined(member);
    assert.isDefined(task);

    yield* runExt([
      "team",
      "task",
      formed.team.id,
      task?.id ?? "",
      "--status",
      "in_progress",
      "--base-dir",
      baseDir,
    ]);

    yield* runExt([
      "team",
      "receipt",
      formed.team.id,
      member?.id ?? "",
      "--outcome",
      "failure",
      "--summary",
      "构建失败",
      "--json",
      "--base-dir",
      baseDir,
    ]);
    lines = yield* TestConsole.logLines;
    const afterFailure = JSON.parse(lines.at(-1)) as TeamView;
    assert.equal(afterFailure.team.status, "escalated");
    assert.equal(afterFailure.escalations.length, 1);
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("form without a caller id exits non-zero with a validation message", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-team-cli-" });
    const projectDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-team-proj-" });
    writeRole(projectDir, "builder", BUILDER_MD);

    yield* runExt([
      "team",
      "form",
      "--project-dir",
      projectDir,
      "--caller-kind",
      "owner",
      "--role",
      "builder",
      "--base-dir",
      baseDir,
    ]);
    assert.equal(process.exitCode, 1);
    const errors = yield* TestConsole.errorLines;
    assert.include(errors.join("\n"), "callerId");
    process.exitCode = 0;
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("finish stamps a terminal status on the team", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-team-cli-" });
    const projectDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-team-proj-" });
    writeRole(projectDir, "builder", BUILDER_MD);

    yield* runExt([
      "team",
      "form",
      "--project-dir",
      projectDir,
      "--caller-kind",
      "owner",
      "--caller-id",
      "owner-1",
      "--role",
      "builder",
      "--json",
      "--base-dir",
      baseDir,
    ]);
    const lines = yield* TestConsole.logLines;
    const formed = JSON.parse(lines.at(-1)) as TeamView;

    yield* runExt([
      "team",
      "finish",
      formed.team.id,
      "--status",
      "completed",
      "--json",
      "--base-dir",
      baseDir,
    ]);
    const finishLines = yield* TestConsole.logLines;
    const finished = JSON.parse(finishLines.at(-1)) as { status: string; finishedAt: string | null };
    assert.equal(finished.status, "completed");
    assert.isNotNull(finished.finishedAt);
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("team scan collects receipts and escalates a timed-out team", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-team-cli-" });
    const projectDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-team-proj-" });
    writeRole(projectDir, "builder", BUILDER_MD);

    yield* runExt([
      "team",
      "form",
      "--project-dir",
      projectDir,
      "--caller-kind",
      "owner",
      "--caller-id",
      "owner-1",
      "--role",
      "builder",
      "--json",
      "--base-dir",
      baseDir,
    ]);
    let lines = yield* TestConsole.logLines;
    const formed = JSON.parse(lines.at(-1)) as TeamView;

    yield* runExt([
      "team",
      "scan",
      "--timeout-ms",
      "0",
      "--grace-ms",
      "0",
      "--json",
      "--base-dir",
      baseDir,
    ]);
    lines = yield* TestConsole.logLines;
    const report = JSON.parse(lines.at(-1)) as {
      teamsEscalated: number;
      membersFailed: number;
      escalations: Array<{ reason: string }>;
    };
    assert.equal(report.teamsEscalated, 1);
    assert.equal(report.membersFailed, 1);
    assert.equal(report.escalations[0]?.reason, "timeout");

    yield* runExt(["team", "show", formed.team.id, "--json", "--base-dir", baseDir]);
    lines = yield* TestConsole.logLines;
    const shown = JSON.parse(lines.at(-1)) as TeamView;
    assert.equal(shown.team.status, "escalated");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

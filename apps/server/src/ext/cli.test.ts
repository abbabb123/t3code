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
import type { WorktreeRecord } from "../../../../packages/ext/src/service/worktree.ts";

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

it.effect("add then show --json returns the full record", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
    const worktreePath = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-wt-" }),
    );

    yield* runExt([
      "worktree",
      "add",
      worktreePath,
      "--base-dir",
      baseDir,
      "--label",
      "Demo",
      "--project",
      "proj_1",
    ]);
    yield* runExt(["worktree", "show", worktreePath, "--json", "--base-dir", baseDir]);

    const lines = yield* TestConsole.logLines;
    const record = JSON.parse(lines.at(-1)) as WorktreeRecord;
    assert.equal(record.path, worktreePath);
    assert.equal(record.label, "Demo");
    assert.equal(record.projectId, "proj_1");
    assert.equal(record.protected, false);
    assert.isString(record.id);
    assert.isString(record.createdAt);
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect(
  "add without a label falls back to the path basename and leaves owner/projectId null",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
      const worktreePath = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-wt-" }),
      );

      yield* runExt(["worktree", "add", worktreePath, "--base-dir", baseDir]);
      yield* runExt(["worktree", "show", worktreePath, "--json", "--base-dir", baseDir]);

      const lines = yield* TestConsole.logLines;
      const record = JSON.parse(lines.at(-1)) as WorktreeRecord;
      assert.equal(record.path, worktreePath);
      assert.equal(record.label, NodePath.basename(worktreePath));
      assert.equal(record.owner, null);
      assert.equal(record.projectId, null);
    }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("list on a fresh base dir reports no worktrees tracked", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });

    yield* runExt(["worktree", "list", "--base-dir", baseDir]);

    const lines = yield* TestConsole.logLines;
    assert.equal(lines.at(-1), "no worktrees tracked");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("show on an unregistered path exits non-zero with worktree not found", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
    const missing = `${baseDir}/does-not-exist`;

    const exit = yield* Effect.exit(runExt(["worktree", "show", missing, "--base-dir", baseDir]));
    assert.equal(exit._tag, "Success");
    assert.equal(process.exitCode, 1);

    const errors = yield* TestConsole.errorLines;
    assert.include(errors.join("\n"), "worktree not found");
    process.exitCode = 0;
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("protect/unprotect/rm round-trip through the service", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
    const worktreePath = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-wt-" }),
    );

    yield* runExt(["worktree", "add", worktreePath, "--base-dir", baseDir]);

    yield* runExt(["worktree", "list", "--base-dir", baseDir]);
    let lines = yield* TestConsole.logLines;
    assert.include(lines.at(-1) ?? "", worktreePath);

    yield* runExt(["worktree", "protect", worktreePath, "--base-dir", baseDir]);
    yield* runExt(["worktree", "show", worktreePath, "--json", "--base-dir", baseDir]);
    lines = yield* TestConsole.logLines;
    let record = JSON.parse(lines.at(-1)) as WorktreeRecord;
    assert.equal(record.protected, true);

    yield* runExt(["worktree", "unprotect", worktreePath, "--base-dir", baseDir]);
    yield* runExt(["worktree", "show", worktreePath, "--json", "--base-dir", baseDir]);
    lines = yield* TestConsole.logLines;
    record = JSON.parse(lines.at(-1)) as WorktreeRecord;
    assert.equal(record.protected, false);

    yield* runExt(["worktree", "rm", worktreePath, "--base-dir", baseDir]);
    yield* runExt(["worktree", "list", "--base-dir", baseDir]);
    lines = yield* TestConsole.logLines;
    assert.equal(lines.at(-1), "no worktrees tracked");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("trailing slash and relative forms resolve to the same record", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
    const worktreePath = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-wt-" }),
    );
    const relative = NodePath.relative(process.cwd(), worktreePath);

    yield* runExt(["worktree", "add", `${worktreePath}/`, "--base-dir", baseDir]);
    yield* runExt(["worktree", "show", relative, "--json", "--base-dir", baseDir]);

    let lines = yield* TestConsole.logLines;
    const record = JSON.parse(lines.at(-1)) as WorktreeRecord;
    assert.equal(record.path, worktreePath);

    yield* runExt(["worktree", "list", "--base-dir", baseDir]);
    lines = yield* TestConsole.logLines;
    assert.equal(lines.at(-1)?.split("\n").length, 1);
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("set updates parent/owner and keeps other fields", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
    const worktreePath = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-wt-" }),
    );

    yield* runExt([
      "worktree",
      "add",
      worktreePath,
      "--base-dir",
      baseDir,
      "--label",
      "Demo",
      "--project",
      "proj_1",
    ]);
    yield* runExt([
      "worktree",
      "set",
      worktreePath,
      "--base-dir",
      baseDir,
      "--parent",
      "wt_x",
      "--owner",
      "bot_y",
    ]);
    yield* runExt(["worktree", "show", worktreePath, "--json", "--base-dir", baseDir]);

    const lines = yield* TestConsole.logLines;
    const record = JSON.parse(lines.at(-1)) as WorktreeRecord;
    assert.equal(record.parentId, "wt_x");
    assert.equal(record.owner, "bot_y");
    assert.equal(record.label, "Demo");
    assert.equal(record.projectId, "proj_1");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("set updates label/project and clears nullable fields with empty strings", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
    const worktreePath = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-wt-" }),
    );

    yield* runExt(["worktree", "add", worktreePath, "--base-dir", baseDir]);
    yield* runExt([
      "worktree",
      "set",
      worktreePath,
      "--base-dir",
      baseDir,
      "--label",
      "新名",
      "--project",
      "proj_1",
    ]);
    yield* runExt([
      "worktree",
      "set",
      worktreePath,
      "--base-dir",
      baseDir,
      "--project",
      "",
      "--parent",
      "",
      "--owner",
      "",
    ]);
    yield* runExt(["worktree", "show", worktreePath, "--json", "--base-dir", baseDir]);

    const lines = yield* TestConsole.logLines;
    const record = JSON.parse(lines.at(-1)) as WorktreeRecord;
    assert.equal(record.label, "新名");
    assert.equal(record.projectId, null);
    assert.equal(record.parentId, null);
    assert.equal(record.owner, null);
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("set with an empty label exits non-zero and leaves the record unchanged", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
    const worktreePath = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-wt-" }),
    );

    yield* runExt(["worktree", "add", worktreePath, "--base-dir", baseDir, "--label", "Demo"]);
    yield* runExt(["worktree", "set", worktreePath, "--base-dir", baseDir, "--label", ""]);
    assert.equal(process.exitCode, 1);
    const errors = yield* TestConsole.errorLines;
    assert.include(errors.join("\n"), "label");

    yield* runExt(["worktree", "show", worktreePath, "--json", "--base-dir", baseDir]);
    const lines = yield* TestConsole.logLines;
    const record = JSON.parse(lines.at(-1)) as WorktreeRecord;
    assert.equal(record.label, "Demo");
    process.exitCode = 0;
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("T3CODE_HOME selects the base directory when --base-dir is omitted", () => {
  const baseDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ext-cli-home-"));
  const worktreePath = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ext-wt-")),
  );
  const otherDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ext-cli-other-"));
  const envLayer = Layer.mergeAll(
    NodeServices.layer,
    NodeCrypto.layer,
    NetService.layer,
    FetchHttpClient.layer,
    ConfigProvider.layer(ConfigProvider.fromEnv({ env: { T3CODE_HOME: baseDir } })),
  );
  return Effect.gen(function* () {
    yield* runExt(["worktree", "add", worktreePath]);
    // 记录必须真落在 T3CODE_HOME 派生的状态目录，而不是默认 $HOME/.t3。
    const extDb = NodePath.join(baseDir, "userdata", "ext", "ext.sqlite");
    assert.isTrue(NodeFS.existsSync(extDb));

    yield* runExt(["worktree", "list"]);
    const lines = yield* TestConsole.logLines;
    assert.include(lines.at(-1) ?? "", worktreePath);

    // 另一个显式 base-dir 看不到该记录，证明隔离到了 T3CODE_HOME 目录。
    yield* runExt(["worktree", "list", "--base-dir", otherDir]);
    const otherLines = yield* TestConsole.logLines;
    assert.equal(otherLines.at(-1), "no worktrees tracked");
  }).pipe(Effect.provide(Layer.merge(envLayer, Layer.fresh(TestConsole.layer))));
});

it.effect("list --json records the protected flag and text output tags protected/normal", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
    const worktreePath = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-wt-" }),
    );

    yield* runExt(["worktree", "add", worktreePath, "--base-dir", baseDir]);
    yield* runExt(["worktree", "protect", worktreePath, "--base-dir", baseDir]);

    yield* runExt(["worktree", "list", "--json", "--base-dir", baseDir]);
    let lines = yield* TestConsole.logLines;
    const jsonList = JSON.parse(lines.at(-1)) as { worktrees: WorktreeRecord[] };
    assert.equal(jsonList.worktrees[0]?.protected, true);

    yield* runExt(["worktree", "list", "--base-dir", baseDir]);
    lines = yield* TestConsole.logLines;
    assert.include(lines.at(-1) ?? "", "protected");

    yield* runExt(["worktree", "unprotect", worktreePath, "--base-dir", baseDir]);
    yield* runExt(["worktree", "list", "--base-dir", baseDir]);
    lines = yield* TestConsole.logLines;
    assert.include(lines.at(-1) ?? "", "normal");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("set --project passes projectId through and non-json set prints id and path", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
    const worktreePath = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-wt-" }),
    );

    yield* runExt(["worktree", "add", worktreePath, "--base-dir", baseDir, "--label", "Demo"]);
    yield* runExt(["worktree", "set", worktreePath, "--base-dir", baseDir, "--project", "proj_x"]);

    let lines = yield* TestConsole.logLines;
    const setText = lines.at(-1) ?? "";
    assert.include(setText, worktreePath);

    yield* runExt(["worktree", "show", worktreePath, "--json", "--base-dir", baseDir]);
    lines = yield* TestConsole.logLines;
    const record = JSON.parse(lines.at(-1)) as WorktreeRecord;
    assert.equal(record.projectId, "proj_x");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("set --json prints the updated record and text prints id and path", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
    const worktreePath = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-wt-" }),
    );

    yield* runExt(["worktree", "add", worktreePath, "--base-dir", baseDir, "--label", "Demo"]);

    const json = yield* runExt([
      "worktree",
      "set",
      worktreePath,
      "--base-dir",
      baseDir,
      "--project",
      "proj_json",
      "--json",
    ]);
    const jsonLines = yield* TestConsole.logLines;
    const record = JSON.parse(jsonLines.at(-1)) as WorktreeRecord;
    assert.equal(record.projectId, "proj_json");

    const text = yield* runExt([
      "worktree",
      "set",
      worktreePath,
      "--base-dir",
      baseDir,
      "--label",
      "Text",
    ]);
    const textLines = yield* TestConsole.logLines;
    const textOut = textLines.at(-1) ?? "";
    assert.include(textOut, record.id);
    assert.include(textOut, worktreePath);
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("protect --json prints the protected record and text prints protected=true", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
    const worktreePath = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-wt-" }),
    );

    yield* runExt(["worktree", "add", worktreePath, "--base-dir", baseDir]);

    const json = yield* runExt([
      "worktree",
      "protect",
      worktreePath,
      "--base-dir",
      baseDir,
      "--json",
    ]);
    const jsonLines = yield* TestConsole.logLines;
    const record = JSON.parse(jsonLines.at(-1)) as WorktreeRecord;
    assert.equal(record.protected, true);

    yield* runExt(["worktree", "unprotect", worktreePath, "--base-dir", baseDir]);
    const text = yield* runExt(["worktree", "protect", worktreePath, "--base-dir", baseDir]);
    const textLines = yield* TestConsole.logLines;
    assert.include(textLines.at(-1) ?? "", "protected=true");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("rm --json prints removed:true and text prints removed", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
    const jsonDir = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-wt-" }));
    const textDir = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-wt-" }));

    yield* runExt(["worktree", "add", jsonDir, "--base-dir", baseDir]);
    yield* runExt(["worktree", "add", textDir, "--base-dir", baseDir]);

    const json = yield* runExt(["worktree", "rm", jsonDir, "--base-dir", baseDir, "--json"]);
    const jsonLines = yield* TestConsole.logLines;
    assert.deepEqual(JSON.parse(jsonLines.at(-1)), { removed: true });

    const text = yield* runExt(["worktree", "rm", textDir, "--base-dir", baseDir]);
    const textLines = yield* TestConsole.logLines;
    assert.equal(textLines.at(-1), "removed");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect(
  "protect/unprotect/rm on an unregistered path exits non-zero with worktree not found",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-cli-" });
      const missing = `${baseDir}/does-not-exist`;

      yield* runExt(["worktree", "protect", missing, "--base-dir", baseDir]);
      assert.equal(process.exitCode, 1);
      let errors = yield* TestConsole.errorLines;
      assert.include(errors.join("\n"), "worktree not found");

      yield* runExt(["worktree", "unprotect", missing, "--base-dir", baseDir]);
      assert.equal(process.exitCode, 1);
      errors = yield* TestConsole.errorLines;
      assert.include(errors.join("\n"), "worktree not found");

      yield* runExt(["worktree", "rm", missing, "--base-dir", baseDir]);
      assert.equal(process.exitCode, 1);
      errors = yield* TestConsole.errorLines;
      assert.include(errors.join("\n"), "worktree not found");
      process.exitCode = 0;
    }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

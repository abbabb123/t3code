// 切片 D · team CLI 接线：roles 本地解析；form/list/show 经运行中服务器 /ext/rpc。
// 无服务器时报错；envelope 解析与错误透传用本地 node:http 小服务验证；连接器可注入。
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NetService from "@t3tools/shared/Net";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";

import { extCommand, ExtRpcConnector, callExtRpcEnvelope } from "./cli.ts";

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

function roleFile(rolesDir: string, name: string, description: string): void {
  NodeFS.mkdirSync(rolesDir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(rolesDir, `${name}.md`),
    [
      "---",
      `name: ${name}`,
      `description: ${description}`,
      "prompt: You are a team member.",
      "tools: [read, grep]",
      "runtimeMode: auto",
      "---",
      "",
    ].join("\n"),
    "utf8",
  );
}

it.effect("roles 本地解析：--json 返回项目角色定义", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-team-cli-" });
    const projectDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-team-roles-" });
    roleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "planner", "Planner");
    roleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "reviewer", "Reviewer");

    yield* runExt(["team", "roles", "--project-dir", projectDir, "--json", "--base-dir", baseDir]);
    const lines = yield* TestConsole.logLines;
    const result = JSON.parse(lines.at(-1) as string) as { roles: ReadonlyArray<{ name: string }> };
    assert.deepEqual(
      result.roles.map((role) => role.name),
      ["planner", "reviewer"],
    );
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("list/show/form 无运行中服务器：报错并非 0 退出", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-team-cli-" });

    for (const args of [
      ["team", "list", "--base-dir", baseDir],
      ["team", "show", "team_1", "--base-dir", baseDir],
      [
        "team",
        "form",
        "--base-dir",
        baseDir,
        "--project-dir",
        "/tmp/anywhere",
        "--task",
        "Ship it",
        "--planner",
        "planner",
        "--builder",
        "builder",
        "--reviewer",
        "reviewer",
      ],
    ]) {
      yield* runExt(args);
      assert.equal(process.exitCode, 1);
      const errors = yield* TestConsole.errorLines;
      assert.isTrue((errors.at(-1) as string | undefined)?.includes("No running T3 Code server"));
      process.exitCode = 0;
    }
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect("envelope 解析：ok:true 返回 result；ok:false 透传服务器错误", () =>
  Effect.gen(function* () {
    const requests: Array<{ method: string; params: unknown }> = [];
    const server = NodeHttp.createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk;
      });
      req.on("end", () => {
        const body = JSON.parse(raw) as { method: string; params: unknown };
        requests.push(body);
        res.setHeader("content-type", "application/json");
        if (body.method === "fail") {
          res.end(JSON.stringify({ ok: false, error: { message: "team flow not found" } }));
        } else {
          res.end(JSON.stringify({ ok: true, result: { teamId: "team_1", status: "active" } }));
        }
      });
    });
    try {
      yield* Effect.promise(() => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve)));
      const port = (server.address() as { port: number }).port;
      const origin = `http://127.0.0.1:${port}`;
      const httpClient = yield* HttpClient.HttpClient;

      const okResult = yield* callExtRpcEnvelope(httpClient, origin, "tok", "team.flow.list", {});
      assert.deepEqual(okResult, { teamId: "team_1", status: "active" });

      const failure = yield* callExtRpcEnvelope(httpClient, origin, "tok", "fail", {}).pipe(
        Effect.catch((error) => Effect.succeed(error)),
      );
      assert.equal(
        failure instanceof Error ? failure.message : String(failure),
        "team flow not found",
      );

      assert.equal(requests[0]?.method, "team.flow.list");
      assert.equal(requests[1]?.method, "fail");
    } finally {
      yield* Effect.promise(() => new Promise((resolve) => server.close(() => resolve(undefined))));
    }
  }).pipe(Effect.provide(CliTestLayer)),
);

it.effect("连接不可达：ExtRpcUnreachableError", () =>
  Effect.gen(function* () {
    const server = NodeHttp.createServer(() => undefined);
    yield* Effect.promise(() => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve)));
    const port = (server.address() as { port: number }).port;
    yield* Effect.promise(() => new Promise((resolve) => server.close(() => resolve(undefined))));
    const httpClient = yield* HttpClient.HttpClient;
    const exit = yield* Effect.exit(
      callExtRpcEnvelope(httpClient, `http://127.0.0.1:${port}`, "tok", "team.flow.list", {}),
    );
    assert.isTrue(exit._tag === "Failure");
  }).pipe(Effect.provide(CliTestLayer)),
);

it.effect("连接器注入：list/show/form 把方法与参数经 RPC 发出", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-ext-team-cli-" });
    const stateDir = NodePath.join(baseDir, "userdata");
    NodeFS.mkdirSync(stateDir, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(stateDir, "server-runtime.json"),
      JSON.stringify({
        version: 1,
        pid: process.pid,
        port: 1,
        origin: "http://127.0.0.1:1",
        startedAt: "2026-12-25T00:00:00.000Z",
      }),
    );
    const calls: Array<{ method: string; params: unknown }> = [];
    const fakeConnect = Effect.fn("test.fakeConnect")(function* () {
      return {
        call: Effect.fn("test.fakeCall")(function* (method, params) {
          calls.push({ method, params });
          if (method === "team.flow.get")
            return {
              teamId: "team_1",
              status: "waiting_approval",
              title: "Demo",
              flow: "feature-dev",
              runId: "run-1",
            };
          if (method === "team.flow.form")
            return {
              teamId: "team_2",
              status: "active",
              title: "Ship it",
              flow: "feature-dev",
              runId: "run-2",
            };
          return {
            teams: [
              {
                teamId: "team_1",
                runId: "run-1",
                status: "waiting_approval",
                title: "Demo",
                flow: "feature-dev",
              },
            ],
          };
        }),
      };
    });

    const layers = Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer));
    const runWithConnector = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provide(layers), Effect.provideService(ExtRpcConnector, fakeConnect));

    yield* runWithConnector(runExt(["team", "list", "--base-dir", baseDir, "--json"]));
    yield* runWithConnector(runExt(["team", "show", "team_1", "--base-dir", baseDir, "--json"]));
    yield* runWithConnector(
      runExt([
        "team",
        "form",
        "--base-dir",
        baseDir,
        "--project-dir",
        "/tmp/proj",
        "--task",
        "Ship it",
        "--planner",
        "planner",
        "--builder",
        "builder",
        "--reviewer",
        "reviewer",
        "--key",
        "k-1",
      ]),
    );

    assert.equal(calls[0]?.method, "team.flow.list");
    assert.equal(calls[1]?.method, "team.flow.get");
    const showParams = calls[1]?.params as { id: string };
    assert.equal(showParams.id, "team_1");
    assert.equal(calls[2]?.method, "team.flow.form");
    const formParams = calls[2]?.params as {
      projectDir: string;
      task: string;
      roles: Record<string, string>;
      idempotencyKey: string;
    };
    assert.equal(formParams.projectDir, "/tmp/proj");
    assert.equal(formParams.task, "Ship it");
    assert.deepEqual(formParams.roles, {
      planner: "planner",
      builder: "builder",
      reviewer: "reviewer",
    });
    assert.equal(formParams.idempotencyKey, "k-1");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

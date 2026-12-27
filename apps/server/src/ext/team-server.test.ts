// 切片 D · team flow RPC 服务端接线：host 经核心 Workflows 薄索引适配，错误/投影映射到扩展层。
// 进程内真实 HTTP 装配（非 L4 真进程）；Workflows 用内存最小真实现（不落 sqlite 核心库），
// ext 薄索引仍走真实 sqlite。运行期 Scope 由 it.effect 测试 runtime 提供，与 ext-rpc.e2e 一致。
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { NodeHttpServer } from "@effect/platform-node";
import * as NetService from "@t3tools/shared/Net";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpRouter from "effect/http/HttpRouter";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type WorkflowQuestion,
  type WorkflowRun,
} from "@t3tools/contracts";
import { it } from "@effect/vitest";
import { expect } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as Workflows from "../workflows/Workflows.ts";
import { extRpcRouteLayer } from "./server.ts";

const baseNodeLayer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  FetchHttpClient.layer,
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
);

function makeRoleFile(rolesDir: string, name: string, description: string): void {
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

function baseRun(
  runId: string,
  status: WorkflowRun["status"],
  title: string,
  workflow = "team-feature-dev",
): WorkflowRun {
  return {
    runId,
    workflow,
    version: 1,
    title,
    status,
    detail: null,
    result: null,
    pauses: 0,
    retired: false,
    resumesAt: null,
    parentRunId: null,
    parentStep: null,
    startedAt: "2026-12-25T00:00:00.000Z",
    updatedAt: "2026-12-25T00:00:00.000Z",
    endedAt: null,
  };
}

interface FakeStore {
  readonly runs: Map<string, WorkflowRun>;
  readonly byKey: Map<string, string>;
  readonly questions: Map<string, WorkflowQuestion[]>;
  nextId: number;
}

function makeFakeWorkflows(store: FakeStore): Workflows.Workflows {
  const start: typeof Workflows.disabled.start = (workflow, _input, options) =>
    Effect.gen(function* () {
      const existing = store.byKey.get(options.idempotencyKey);
      if (existing !== undefined) return { runId: existing };
      store.nextId += 1;
      const runId = `run-${store.nextId}`;
      store.byKey.set(options.idempotencyKey, runId);
      store.runs.set(runId, baseRun(runId, "running", workflow));
      return { runId };
    });
  const get: typeof Workflows.disabled.get = (runId) =>
    Effect.gen(function* () {
      const run = store.runs.get(runId);
      if (run === undefined) {
        return yield* new Workflows.WorkflowRunNotFoundError({ runId });
      }
      return { run, steps: [], references: [], questions: store.questions.get(runId) ?? [] };
    });
  const list: typeof Workflows.disabled.list = () => Effect.sync(() => [...store.runs.values()]);
  const questions: Effect.Effect<ReadonlyArray<WorkflowQuestion>> = Effect.sync(() =>
    [...store.questions.entries()].flatMap(([runId, list]) =>
      list.map((question) => ({ ...question, runId })),
    ),
  );
  return { ...Workflows.disabled, start, get, list, questions };
}

function serveExtRpc(workflows: Workflows.Workflows) {
  const baseDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-team-flow-"));
  const config = ServerConfig.layerTest(process.cwd(), baseDir).pipe(Layer.provide(baseNodeLayer));
  const authLayer = EnvironmentAuth.layer.pipe(
    Layer.provide(ManagedPolicy.layerTest()),
    Layer.provide(SqlitePersistence.layerMemory),
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(ServerEnvironment.layerIdentity),
    Layer.provide(config),
    Layer.provide(baseNodeLayer),
  );
  const secretStore = ServerSecretStore.layer.pipe(
    Layer.provide(config),
    Layer.provide(baseNodeLayer),
  );
  const workflowsLayer = Layer.succeed(Workflows.Workflows, workflows);
  const servedLayer = HttpRouter.serve(extRpcRouteLayer, {
    disableListenLog: true,
    disableLogger: true,
  }).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(authLayer),
    Layer.provide(secretStore),
    Layer.provide(config),
    Layer.provide(baseNodeLayer),
    Layer.provide(workflowsLayer),
  );
  return Effect.gen(function* () {
    const services = yield* Layer.build(servedLayer);
    const server = Context.get(services, HttpServer.HttpServer);
    const port = new URL(HttpServer.formatAddress(server.address)).port;
    const client = Context.get(services, HttpClient.HttpClient);
    const auth = Context.get(services, EnvironmentAuth.EnvironmentAuth);
    return { auth, client, baseUrl: `http://127.0.0.1:${port}` };
  });
}

interface RpcSuccess {
  readonly ok: true;
  readonly result: unknown;
}
interface RpcFailure {
  readonly ok: false;
  readonly error: { readonly code: string; readonly message: string };
}

function rpcPost(client: HttpClient.HttpClient, baseUrl: string, token: string, body: unknown) {
  const request = HttpClientRequest.post("/ext/rpc").pipe(
    HttpClientRequest.setHeaders({ authorization: `Bearer ${token ?? ""}` }),
    HttpClientRequest.setBody(HttpBody.text(JSON.stringify(body), "application/json")),
  );
  return client.execute(request);
}

function tokenOf(auth: EnvironmentAuth.EnvironmentAuth) {
  return auth.issueSession({
    scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    subject: "test",
    label: "team-flow-test",
    ttl: Duration.minutes(2),
  });
}

function formBody(
  projectDir: string,
  roles: Record<string, string>,
  overrides: Record<string, unknown> = {},
) {
  return {
    method: "team.flow.form",
    params: {
      callerKind: "owner",
      callerId: "cli",
      projectDir,
      task: "Ship the feature.",
      roles,
      ...overrides,
    },
  };
}

it.effect("form 200：索引落库，get 按 teamId 回读，list 含该流程", () =>
  Effect.gen(function* () {
    const store: FakeStore = { runs: new Map(), byKey: new Map(), questions: new Map(), nextId: 0 };
    const env = yield* serveExtRpc(makeFakeWorkflows(store));
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-roles-"));
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "planner", "Planner");
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "builder", "Builder");
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "reviewer", "Reviewer");

    const token = (yield* tokenOf(env.auth)).token;
    const roles = { planner: "planner", builder: "builder", reviewer: "reviewer" };
    const form = yield* rpcPost(env.client, env.baseUrl, token, formBody(projectDir, roles));
    expect(form.status).toBe(200);
    const formBodyResult = (yield* form.json) as RpcSuccess;
    const view = formBodyResult.result as { teamId: string; runId: string; status: string };
    expect(view.teamId.length).toBeGreaterThan(0);
    expect(view.runId).toBe("run-1");

    const byTeamId = yield* rpcPost(env.client, env.baseUrl, token, {
      method: "team.flow.get",
      params: { id: view.teamId },
    });
    expect(byTeamId.status).toBe(200);
    const byTeam = (yield* byTeamId.json) as RpcSuccess;
    expect((byTeam.result as { runId: string }).runId).toBe(view.runId);

    const byRunId = yield* rpcPost(env.client, env.baseUrl, token, {
      method: "team.flow.get",
      params: { id: view.runId },
    });
    expect(byRunId.status).toBe(200);
    const byRun = (yield* byRunId.json) as RpcSuccess;
    expect((byRun.result as { teamId: string }).teamId).toBe(view.teamId);

    const list = yield* rpcPost(env.client, env.baseUrl, token, {
      method: "team.flow.list",
      params: {},
    });
    expect(list.status).toBe(200);
    const listBody = (yield* list.json) as RpcSuccess;
    const teams = (listBody.result as { teams: ReadonlyArray<{ teamId: string }> }).teams;
    expect(teams.map((team) => team.teamId)).toContain(view.teamId);
  }),
);

it.effect("同 idempotencyKey 重复 form 返回同一 run", () =>
  Effect.gen(function* () {
    const store: FakeStore = { runs: new Map(), byKey: new Map(), questions: new Map(), nextId: 0 };
    const env = yield* serveExtRpc(makeFakeWorkflows(store));
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-roles-"));
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "planner", "Planner");
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "builder", "Builder");
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "reviewer", "Reviewer");
    const token = (yield* tokenOf(env.auth)).token;
    const roles = { planner: "planner", builder: "builder", reviewer: "reviewer" };

    const first = yield* rpcPost(
      env.client,
      env.baseUrl,
      token,
      formBody(projectDir, roles, { idempotencyKey: "key-1" }),
    );
    const firstView = (yield* first.json) as RpcSuccess;
    const second = yield* rpcPost(
      env.client,
      env.baseUrl,
      token,
      formBody(projectDir, roles, { idempotencyKey: "key-1" }),
    );
    const secondView = (yield* second.json) as RpcSuccess;
    expect((secondView.result as { runId: string }).runId).toBe(
      (firstView.result as { runId: string }).runId,
    );
    expect(store.byKey.size).toBe(1);
  }),
);

// 运行时的 Workflows 服务是动态代理：每次调用转发给当前生效的服务（开 → 引擎，关 → off），
// 对象恒等 `!== Workflows.off`。这里复刻同形状的转发壳，防止 `service === Workflows.off` 式判定回归。
function delegatingWorkflows(delegate: Workflows.Workflows): Workflows.Workflows {
  return {
    ...Workflows.disabled,
    start: (workflow, input, options) => delegate.start(workflow, input, options),
    get: (runId) => delegate.get(runId),
    list: () => delegate.list(),
    questions: delegate.questions,
  };
}

const DISABLED_ROLES = { planner: "planner", builder: "builder", reviewer: "reviewer" };

function makeThreeRoles(): string {
  const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-roles-"));
  const rolesDir = NodePath.join(projectDir, ".t3", "team", "roles");
  makeRoleFile(rolesDir, "planner", "Planner");
  makeRoleFile(rolesDir, "builder", "Builder");
  makeRoleFile(rolesDir, "reviewer", "Reviewer");
  return projectDir;
}

it.effect("Workflows.off：form / list / get 均 400 workflows_disabled", () =>
  Effect.gen(function* () {
    const env = yield* serveExtRpc(Workflows.off);
    const token = (yield* tokenOf(env.auth)).token;
    const projectDir = makeThreeRoles();
    const form = yield* rpcPost(
      env.client,
      env.baseUrl,
      token,
      formBody(projectDir, DISABLED_ROLES),
    );
    expect(form.status).toBe(400);
    const formErr = (yield* form.json) as RpcFailure;
    expect(formErr.error.code).toBe("workflows_disabled");

    const list = yield* rpcPost(env.client, env.baseUrl, token, {
      method: "team.flow.list",
      params: {},
    });
    expect(list.status).toBe(400);
    const listErr = (yield* list.json) as RpcFailure;
    expect(listErr.error.code).toBe("workflows_disabled");

    // 关闭态 get 未知 id 也是 400 workflows_disabled（不得先落到 404 team_flow_not_found）。
    const got = yield* rpcPost(env.client, env.baseUrl, token, {
      method: "team.flow.get",
      params: { id: "tm_missing" },
    });
    expect(got.status).toBe(400);
    const gotErr = (yield* got.json) as RpcFailure;
    expect(gotErr.error.code).toBe("workflows_disabled");
  }),
);

it.effect(
  "Workflows 动态代理（!== Workflows.off）关闭态：form / list / get 仍 400 workflows_disabled",
  () =>
    Effect.gen(function* () {
      const env = yield* serveExtRpc(delegatingWorkflows(Workflows.off));
      const token = (yield* tokenOf(env.auth)).token;
      const projectDir = makeThreeRoles();
      const form = yield* rpcPost(
        env.client,
        env.baseUrl,
        token,
        formBody(projectDir, DISABLED_ROLES),
      );
      expect(form.status).toBe(400);
      expect(((yield* form.json) as RpcFailure).error.code).toBe("workflows_disabled");

      const list = yield* rpcPost(env.client, env.baseUrl, token, {
        method: "team.flow.list",
        params: {},
      });
      expect(list.status).toBe(400);
      expect(((yield* list.json) as RpcFailure).error.code).toBe("workflows_disabled");

      const got = yield* rpcPost(env.client, env.baseUrl, token, {
        method: "team.flow.get",
        params: { id: "tm_missing" },
      });
      expect(got.status).toBe(400);
      expect(((yield* got.json) as RpcFailure).error.code).toBe("workflows_disabled");
    }),
);

it.effect("Workflows 动态代理（开启态）：form / list / get 正常走转发", () =>
  Effect.gen(function* () {
    const store: FakeStore = { runs: new Map(), byKey: new Map(), questions: new Map(), nextId: 0 };
    const env = yield* serveExtRpc(delegatingWorkflows(makeFakeWorkflows(store)));
    const token = (yield* tokenOf(env.auth)).token;
    const projectDir = makeThreeRoles();
    const form = yield* rpcPost(
      env.client,
      env.baseUrl,
      token,
      formBody(projectDir, DISABLED_ROLES),
    );
    expect(form.status).toBe(200);
    const view = ((yield* form.json) as RpcSuccess).result as { teamId: string };

    const got = yield* rpcPost(env.client, env.baseUrl, token, {
      method: "team.flow.get",
      params: { id: view.teamId },
    });
    expect(got.status).toBe(200);
    const list = yield* rpcPost(env.client, env.baseUrl, token, {
      method: "team.flow.list",
      params: {},
    });
    expect(list.status).toBe(200);
    const listBody = (yield* list.json) as RpcSuccess;
    const teams = (listBody.result as { teams: ReadonlyArray<{ teamId: string }> }).teams;
    expect(teams.map((team) => team.teamId)).toContain(view.teamId);
  }),
);

it.effect("未注册工作流：form 404 team_flow_not_registered", () =>
  Effect.gen(function* () {
    const workflows: Workflows.Workflows = {
      ...Workflows.disabled,
      start: () =>
        Effect.fail(new Workflows.WorkflowNotRegisteredError({ workflow: "team-feature-dev" })),
    };
    const env = yield* serveExtRpc(workflows);
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-roles-"));
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "planner", "Planner");
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "builder", "Builder");
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "reviewer", "Reviewer");
    const token = (yield* tokenOf(env.auth)).token;
    const form = yield* rpcPost(
      env.client,
      env.baseUrl,
      token,
      formBody(projectDir, {
        planner: "planner",
        builder: "builder",
        reviewer: "reviewer",
      }),
    );
    expect(form.status).toBe(404);
    const err = (yield* form.json) as RpcFailure;
    expect(err.error.code).toBe("team_flow_not_registered");
  }),
);

it.effect("启动通用失败：form 502 team_flow_start_failed（非 OFF / 非未注册）", () =>
  Effect.gen(function* () {
    const workflows: Workflows.Workflows = {
      ...Workflows.disabled,
      start: () =>
        Effect.fail(
          new Workflows.WorkflowInputError({ problem: "workflow engine refused the run" }),
        ),
    };
    const env = yield* serveExtRpc(workflows);
    const projectDir = makeThreeRoles();
    const token = (yield* tokenOf(env.auth)).token;
    const form = yield* rpcPost(
      env.client,
      env.baseUrl,
      token,
      formBody(projectDir, DISABLED_ROLES),
    );
    expect(form.status).toBe(502);
    const err = (yield* form.json) as RpcFailure;
    expect(err.error.code).toBe("team_flow_start_failed");
    expect(err.error.message).toContain("workflow engine refused the run");
    // 启动失败不得落任何薄索引（list 仍为空）。
    const store = yield* rpcPost(env.client, env.baseUrl, token, {
      method: "team.flow.list",
      params: {},
    });
    expect(store.status).toBe(200);
    const listBody = (yield* store.json) as RpcSuccess;
    expect((listBody.result as { teams: ReadonlyArray<unknown> }).teams).toHaveLength(0);
  }),
);

it.effect("未知 id：get 404 team_flow_not_found", () =>
  Effect.gen(function* () {
    const store: FakeStore = { runs: new Map(), byKey: new Map(), questions: new Map(), nextId: 0 };
    const env = yield* serveExtRpc(makeFakeWorkflows(store));
    const token = (yield* tokenOf(env.auth)).token;
    const response = yield* rpcPost(env.client, env.baseUrl, token, {
      method: "team.flow.get",
      params: { id: "nonexistent" },
    });
    expect(response.status).toBe(404);
    const err = (yield* response.json) as RpcFailure;
    expect(err.error.code).toBe("team_flow_not_found");
  }),
);

it.effect("缺角色槽位 400 invalid_request；角色文件不存在 404 team_role_not_found", () =>
  Effect.gen(function* () {
    const store: FakeStore = { runs: new Map(), byKey: new Map(), questions: new Map(), nextId: 0 };
    const env = yield* serveExtRpc(makeFakeWorkflows(store));
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-roles-"));
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "builder", "Builder");
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "reviewer", "Reviewer");
    const token = (yield* tokenOf(env.auth)).token;

    const missing = yield* rpcPost(
      env.client,
      env.baseUrl,
      token,
      formBody(projectDir, {
        builder: "builder",
        reviewer: "reviewer",
      }),
    );
    expect(missing.status).toBe(400);
    const missingErr = (yield* missing.json) as RpcFailure;
    expect(missingErr.error.code).toBe("invalid_request");

    const ghost = yield* rpcPost(
      env.client,
      env.baseUrl,
      token,
      formBody(projectDir, {
        planner: "ghost",
        builder: "builder",
        reviewer: "reviewer",
      }),
    );
    expect(ghost.status).toBe(404);
    const ghostErr = (yield* ghost.json) as RpcFailure;
    expect(ghostErr.error.code).toBe("team_role_not_found");
  }),
);

it.effect("list 映射：waiting 运行带未答问题 → waiting_approval", () =>
  Effect.gen(function* () {
    const store: FakeStore = { runs: new Map(), byKey: new Map(), questions: new Map(), nextId: 0 };
    const env = yield* serveExtRpc(makeFakeWorkflows(store));
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-roles-"));
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "planner", "Planner");
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "builder", "Builder");
    makeRoleFile(NodePath.join(projectDir, ".t3", "team", "roles"), "reviewer", "Reviewer");
    const token = (yield* tokenOf(env.auth)).token;

    const form = yield* rpcPost(
      env.client,
      env.baseUrl,
      token,
      formBody(projectDir, {
        planner: "planner",
        builder: "builder",
        reviewer: "reviewer",
      }),
    );
    const view = (yield* form.json) as RpcSuccess;
    const teamId = (view.result as { teamId: string }).teamId;

    const runId = [...store.runs.keys()][0] as string;
    store.runs.set(runId, baseRun(runId, "waiting", "Waiting on review"));
    store.questions.set(runId, [
      {
        runId,
        name: "review-decision",
        request: { title: "Accept the change?", choices: ["approve", "reject"] },
        kind: "decision",
        askedAt: "2026-12-25T00:01:00.000Z",
        thread: null,
      },
    ]);

    const list = yield* rpcPost(env.client, env.baseUrl, token, {
      method: "team.flow.list",
      params: {},
    });
    const listBody = (yield* list.json) as RpcSuccess;
    const summary = (
      listBody.result as { teams: ReadonlyArray<{ teamId: string; status: string }> }
    ).teams.find((entry) => entry.teamId === teamId);
    expect(summary?.status).toBe("waiting_approval");
  }),
);

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { NodeHttpServer } from "@effect/platform-node";
import * as NetService from "@t3tools/shared/Net";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpRouter from "effect/http/HttpRouter";
import { Command } from "effect/cli";
import * as TestConsole from "effect/testing/TestConsole";

import * as ServerConfig from "../config.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import type { WorktreeRecord } from "../../../../packages/ext/src/service/worktree.ts";
import { extCommand } from "./cli.ts";
import { extRpcRouteLayer } from "./server.ts";

const baseNodeLayer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  FetchHttpClient.layer,
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
);

function makeBaseDir(): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ext-rpc-"));
}

function makeWorktreePath(): string {
  return NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ext-rpc-wt-")));
}

function layerAuthFor(config: Layer.Layer<ServerConfig.ServerConfig, never, never>) {
  return EnvironmentAuth.layer.pipe(
    Layer.provide(ManagedPolicy.layerTest()),
    Layer.provide(SqlitePersistence.layerMemory),
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(ServerEnvironment.layerIdentity),
    Layer.provide(config),
    Layer.provide(baseNodeLayer),
  );
}

function serveWithConfig(
  config: Layer.Layer<ServerConfig.ServerConfig, never, never>,
  routeConfig?: Layer.Layer<ServerConfig.ServerConfig, never, never>,
) {
  const authLayer = layerAuthFor(config);
  const secretStore = ServerSecretStore.layer.pipe(
    Layer.provide(config),
    Layer.provide(baseNodeLayer),
  );
  const routes = extRpcRouteLayer;
  const servedLayer = HttpRouter.serve(routes, {
    disableListenLog: true,
    disableLogger: true,
  }).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(authLayer),
    Layer.provide(secretStore),
    Layer.provide(routeConfig ?? config),
    Layer.provide(baseNodeLayer),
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

function runCli(args: ReadonlyArray<string>) {
  return Command.runWith(extCommand, { version: "0.0.0" })(args).pipe(
    Effect.provide(Layer.merge(baseNodeLayer, Layer.fresh(TestConsole.layer))),
  );
}

const serveExtRpc = Effect.gen(function* () {
  const baseDir = makeBaseDir();
  const config = ServerConfig.layerTest(process.cwd(), baseDir).pipe(Layer.provide(baseNodeLayer));
  const served = yield* serveWithConfig(config);
  return { ...served, baseDir };
});

function rpcPost(
  client: HttpClient.HttpClient,
  _baseUrl: string,
  token: string | undefined,
  body: unknown,
) {
  const request = HttpClientRequest.post("/ext/rpc").pipe(
    HttpClientRequest.setHeaders({ authorization: `Bearer ${token ?? ""}` }),
    HttpClientRequest.setBody(HttpBody.text(JSON.stringify(body), "application/json")),
  );
  return client.execute(request);
}

interface RpcSuccess {
  readonly ok: true;
  readonly result: unknown;
}

interface RpcFailure {
  readonly ok: false;
  readonly error: { readonly code: string; readonly message: string };
}

it.effect("unauthenticated requests get 401 unauthenticated", () =>
  Effect.gen(function* () {
    const { client, baseUrl } = yield* serveExtRpc;
    const response = yield* rpcPost(client, baseUrl, undefined, {
      method: "worktree.list",
      params: {},
    });
    const body = (yield* response.json) as RpcFailure;
    assert.equal(response.status, 401);
    assert.equal(body.ok, false);
    assert.equal(body.error.code, "unauthenticated");
  }),
);

it.effect("bad JSON, missing method and unknown method map to 400/404", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const session = yield* auth.issueSession({ scopes: [AuthOrchestrationReadScope] });

    const badJson = yield* client.execute(
      HttpClientRequest.post("/ext/rpc").pipe(
        HttpClientRequest.setHeaders({ authorization: `Bearer ${session.token}` }),
        HttpClientRequest.setBody(HttpBody.text("{not-json", "application/json")),
      ),
    );
    assert.equal(badJson.status, 400);
    const badJsonBody = (yield* badJson.json) as RpcFailure;
    assert.equal(badJsonBody.error.code, "invalid_request");

    const missingMethod = yield* rpcPost(client, baseUrl, session.token, { params: {} });
    assert.equal(missingMethod.status, 400);
    const missingBody = (yield* missingMethod.json) as RpcFailure;
    assert.equal(missingBody.error.code, "invalid_request");

    const unknown = yield* rpcPost(client, baseUrl, session.token, {
      method: "worktree.nope",
      params: {},
    });
    assert.equal(unknown.status, 404);
    const unknownBody = (yield* unknown.json) as RpcFailure;
    assert.equal(unknownBody.error.code, "unknown_method");
  }),
);

it.effect("read-scoped token cannot call write methods (403 insufficient_scope)", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const read = yield* auth.issueSession({ scopes: [AuthOrchestrationReadScope] });

    const response = yield* rpcPost(client, baseUrl, read.token, {
      method: "worktree.create",
      params: { path: makeWorktreePath() },
    });
    assert.equal(response.status, 403);
    const body = (yield* response.json) as RpcFailure;
    assert.equal(body.error.code, "insufficient_scope");
  }),
);

it.effect(
  "create returns the record, idempotent for the same normalized path, and list reads it",
  () =>
    Effect.gen(function* () {
      const { auth, client, baseUrl } = yield* serveExtRpc;
      const operate = yield* auth.issueSession({
        scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
      });
      const worktreePath = makeWorktreePath();

      const first = yield* rpcPost(client, baseUrl, operate.token, {
        method: "worktree.create",
        params: { path: worktreePath, label: "Demo" },
      });
      assert.equal(first.status, 200);
      const firstBody = (yield* first.json) as RpcSuccess;
      const firstRecord = firstBody.result as WorktreeRecord;
      assert.equal(firstRecord.path, worktreePath);
      assert.equal(firstRecord.label, "Demo");

      const second = yield* rpcPost(client, baseUrl, operate.token, {
        method: "worktree.create",
        params: { path: `${worktreePath}/` },
      });
      const secondBody = (yield* second.json) as RpcSuccess;
      const secondRecord = secondBody.result as WorktreeRecord;
      assert.equal(secondRecord.id, firstRecord.id);

      const list = yield* rpcPost(client, baseUrl, operate.token, {
        method: "worktree.list",
        params: {},
      });
      const listBody = (yield* list.json) as RpcSuccess;
      const records = (listBody.result as { worktrees: WorktreeRecord[] }).worktrees;
      assert.equal(records.length, 1);
    }),
);

it.effect("get on an unregistered path is 404 worktree_not_found", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const missing = NodePath.join(makeBaseDir(), "does-not-exist");

    const response = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.get",
      params: { path: missing },
    });
    assert.equal(response.status, 404);
    const body = (yield* response.json) as RpcFailure;
    assert.equal(body.error.code, "worktree_not_found");
  }),
);

it.effect("update clears nullable fields, rejects empty label, and protect/remove round-trip", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const worktreePath = makeWorktreePath();

    yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.create",
      params: { path: worktreePath, projectId: "proj_1", owner: "bot_old" },
    });

    const update = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.update",
      params: { path: worktreePath, owner: "bot_y", projectId: null, parentId: null },
    });
    const updateBody = (yield* update.json) as RpcSuccess;
    const updated = updateBody.result as WorktreeRecord;
    assert.equal(updated.owner, "bot_y");
    assert.equal(updated.projectId, null);
    assert.equal(updated.parentId, null);

    const badLabel = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.update",
      params: { path: worktreePath, label: "   " },
    });
    assert.equal(badLabel.status, 400);
    const badLabelBody = (yield* badLabel.json) as RpcFailure;
    assert.equal(badLabelBody.error.code, "invalid_request");

    const protect = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.protect",
      params: { path: worktreePath, protected: true },
    });
    const protectBody = (yield* protect.json) as RpcSuccess;
    assert.equal((protectBody.result as WorktreeRecord).protected, true);

    const badProtect = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.protect",
      params: { path: worktreePath },
    });
    assert.equal(badProtect.status, 400);

    const remove = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.remove",
      params: { path: worktreePath },
    });
    assert.equal(remove.status, 200);
    const removeBody = (yield* remove.json) as RpcSuccess;
    assert.deepEqual(removeBody.result, { removed: true });
  }),
);

it.effect("malformed params are rejected before reaching the service", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    const nonBoolean = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.protect",
      params: { path: makeWorktreePath(), protected: "yes" },
    });
    assert.equal(nonBoolean.status, 400);
    const nonBooleanBody = (yield* nonBoolean.json) as RpcFailure;
    assert.equal(nonBooleanBody.error.code, "invalid_request");

    const nonObjectParams = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.get",
      params: "nope",
    });
    assert.equal(nonObjectParams.status, 400);
  }),
);

it.effect(
  "missing and wrongly typed required params are rejected with 400 before the service",
  () =>
    Effect.gen(function* () {
      const { auth, client, baseUrl } = yield* serveExtRpc;
      const operate = yield* auth.issueSession({
        scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
      });

      const missingPath = yield* rpcPost(client, baseUrl, operate.token, {
        method: "worktree.create",
        params: { label: "Demo" },
      });
      assert.equal(missingPath.status, 400);
      const missingBody = (yield* missingPath.json) as RpcFailure;
      assert.equal(missingBody.error.code, "invalid_request");
      assert.include(missingBody.error.message, "path is required");

      const nonStringPath = yield* rpcPost(client, baseUrl, operate.token, {
        method: "worktree.get",
        params: { path: 123 },
      });
      assert.equal(nonStringPath.status, 400);
      const nonStringBody = (yield* nonStringPath.json) as RpcFailure;
      assert.equal(nonStringBody.error.code, "invalid_request");
      assert.include(nonStringBody.error.message, "path must be a string");

      const nonNullField = yield* rpcPost(client, baseUrl, operate.token, {
        method: "worktree.update",
        params: { path: makeWorktreePath(), projectId: 123 },
      });
      assert.equal(nonNullField.status, 400);
      const nonNullBody = (yield* nonNullField.json) as RpcFailure;
      assert.equal(nonNullBody.error.code, "invalid_request");
      assert.include(nonNullBody.error.message, "projectId must be a string or null");
    }),
);

it.effect("list over an empty state returns 200 with an empty worktrees array", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    const response = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.list",
      params: {},
    });
    assert.equal(response.status, 200);
    const body = (yield* response.json) as RpcSuccess;
    const records = (body.result as { worktrees: WorktreeRecord[] }).worktrees;
    assert.deepEqual(records, []);
  }),
);

it.effect("requests over 1 MiB are rejected with 413 before the handler", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const oversized = { method: "worktree.list", params: {}, pad: "x".repeat(1024 * 1024) };

    const response = yield* rpcPost(client, baseUrl, operate.token, oversized);
    assert.equal(response.status, 413);
  }),
);

it.effect("CLI and RPC share the same stateDir and keep one normalized record", () =>
  Effect.gen(function* () {
    const baseDir = makeBaseDir();
    const worktreePath = makeWorktreePath();
    const config = ServerConfig.layerTest(process.cwd(), baseDir).pipe(
      Layer.provide(baseNodeLayer),
    );
    const { auth, client, baseUrl } = yield* serveWithConfig(config);
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    yield* runCli(["worktree", "add", worktreePath, "--base-dir", baseDir, "--label", "Demo"]);

    const get = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.get",
      params: { path: worktreePath },
    });
    assert.equal(get.status, 200);
    const getBody = (yield* get.json) as RpcSuccess;
    const record = getBody.result as WorktreeRecord;
    assert.equal(record.path, worktreePath);
    assert.equal(record.label, "Demo");

    const dup = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.create",
      params: { path: `${worktreePath}/` },
    });
    const dupBody = (yield* dup.json) as RpcSuccess;
    assert.equal((dupBody.result as WorktreeRecord).id, record.id);

    const list = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.list",
      params: {},
    });
    const listBody = (yield* list.json) as RpcSuccess;
    const records = (listBody.result as { worktrees: WorktreeRecord[] }).worktrees;
    assert.equal(records.length, 1);
  }),
);

it.effect("unexpected service failures map to 500 internal_error with the envelope", () =>
  Effect.gen(function* () {
    const baseDir = makeBaseDir();
    const normalConfig = ServerConfig.layerTest(process.cwd(), baseDir).pipe(
      Layer.provide(baseNodeLayer),
    );
    const normalServices = yield* Layer.build(normalConfig);
    const normal = Context.get(normalServices, ServerConfig.ServerConfig);
    const blocker = NodePath.join(baseDir, "blocker");
    NodeFS.writeFileSync(blocker, "");
    const brokenConfig = Layer.succeed(ServerConfig.ServerConfig, {
      ...normal,
      stateDir: blocker,
    });
    const { auth, client, baseUrl } = yield* serveWithConfig(normalConfig, brokenConfig);
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    const response = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.list",
      params: {},
    });
    assert.equal(response.status, 500);
    const body = (yield* response.json) as RpcFailure;
    assert.equal(body.ok, false);
    assert.equal(body.error.code, "internal_error");
  }),
);

it.effect("read-scoped token can call worktree.list (200 positive read path)", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const read = yield* auth.issueSession({ scopes: [AuthOrchestrationReadScope] });

    const response = yield* rpcPost(client, baseUrl, read.token, {
      method: "worktree.list",
      params: {},
    });
    assert.equal(response.status, 200);
    const body = (yield* response.json) as RpcSuccess;
    const records = (body.result as { worktrees: WorktreeRecord[] }).worktrees;
    assert.isArray(records);
  }),
);

it.effect("create persists projectId/parentId/owner and list/get read them", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const worktreePath = makeWorktreePath();

    const created = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.create",
      params: {
        path: worktreePath,
        projectId: "proj_1",
        parentId: "wt_parent",
        owner: "bot_y",
      },
    });
    assert.equal(created.status, 200);
    const createdBody = (yield* created.json) as RpcSuccess;
    const createdRecord = createdBody.result as WorktreeRecord;
    assert.equal(createdRecord.projectId, "proj_1");
    assert.equal(createdRecord.parentId, "wt_parent");
    assert.equal(createdRecord.owner, "bot_y");

    const fetched = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.get",
      params: { path: worktreePath },
    });
    const fetchedBody = (yield* fetched.json) as RpcSuccess;
    const fetchedRecord = fetchedBody.result as WorktreeRecord;
    assert.equal(fetchedRecord.projectId, "proj_1");
    assert.equal(fetchedRecord.parentId, "wt_parent");
    assert.equal(fetchedRecord.owner, "bot_y");
  }),
);

it.effect("update sets then clears parentId and keeps other fields", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const worktreePath = makeWorktreePath();

    yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.create",
      params: { path: worktreePath, owner: "bot_y" },
    });

    const setParent = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.update",
      params: { path: worktreePath, parentId: "wt_child" },
    });
    const setParentBody = (yield* setParent.json) as RpcSuccess;
    assert.equal((setParentBody.result as WorktreeRecord).parentId, "wt_child");
    assert.equal((setParentBody.result as WorktreeRecord).owner, "bot_y");

    const clearParent = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.update",
      params: { path: worktreePath, parentId: null },
    });
    const clearParentBody = (yield* clearParent.json) as RpcSuccess;
    assert.equal((clearParentBody.result as WorktreeRecord).parentId, null);
    assert.equal((clearParentBody.result as WorktreeRecord).owner, "bot_y");
  }),
);

it.effect("protect with false clears the protected flag", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const worktreePath = makeWorktreePath();

    yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.create",
      params: { path: worktreePath },
    });
    yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.protect",
      params: { path: worktreePath, protected: true },
    });

    const unprotect = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.protect",
      params: { path: worktreePath, protected: false },
    });
    assert.equal(unprotect.status, 200);
    const body = (yield* unprotect.json) as RpcSuccess;
    assert.equal((body.result as WorktreeRecord).protected, false);
  }),
);

it.effect("array body, empty method, null/array params are rejected as 400", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    const arrayBody = yield* client.execute(
      HttpClientRequest.post("/ext/rpc").pipe(
        HttpClientRequest.setHeaders({ authorization: `Bearer ${operate.token}` }),
        HttpClientRequest.setBody(HttpBody.text("[1,2,3]", "application/json")),
      ),
    );
    assert.equal(arrayBody.status, 400);
    const arrayBodyJson = (yield* arrayBody.json) as RpcFailure;
    assert.equal(arrayBodyJson.error.code, "invalid_request");
    assert.equal(arrayBodyJson.error.message, "request body must be a JSON object");

    const emptyMethod = yield* rpcPost(client, baseUrl, operate.token, {
      method: "",
      params: {},
    });
    assert.equal(emptyMethod.status, 400);
    const emptyMethodBody = (yield* emptyMethod.json) as RpcFailure;
    assert.equal(emptyMethodBody.error.code, "invalid_request");

    const nullParams = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.list",
      params: null,
    });
    assert.equal(nullParams.status, 400);
    const nullParamsBody = (yield* nullParams.json) as RpcFailure;
    assert.equal(nullParamsBody.error.code, "invalid_request");
    assert.equal(nullParamsBody.error.message, "params must be a JSON object");

    const arrayParams = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.list",
      params: [],
    });
    assert.equal(arrayParams.status, 400);
    const arrayParamsBody = (yield* arrayParams.json) as RpcFailure;
    assert.equal(arrayParamsBody.error.code, "invalid_request");
    assert.equal(arrayParamsBody.error.message, "params must be a JSON object");
  }),
);

// 功能点「列出 worktree」
// L4 真进程 E2E：起真实 HTTP 服务（真实监听端口），经真实网络请求走通 POST /ext/rpc
// 的 401 unauthenticated / 403 insufficient_scope / 200 成功与 404 unknown_method。
// 不 mock 自身业务代码；服务用完随 layerTest 作用域回收。
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { NodeHttpServer } from "@effect/platform-node";
import * as NetService from "@t3tools/shared/Net";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts";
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

import * as ServerConfig from "../../apps/server/src/config.ts";
import * as EnvironmentAuth from "../../apps/server/src/auth/EnvironmentAuth.ts";
import * as ManagedPolicy from "../../apps/server/src/policy/ManagedPolicy.ts";
import * as ServerSecretStore from "../../apps/server/src/auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../../apps/server/src/environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../../apps/server/src/persistence/Sqlite.ts";
import type { WorktreeRecord } from "../../packages/ext/src/service/worktree.ts";
import { extRpcRouteLayer } from "../../apps/server/src/ext/server.ts";

const baseNodeLayer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  FetchHttpClient.layer,
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
);

function serveExtRpc() {
  const baseDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ext-e2e-"));
  const config = ServerConfig.layerTest(process.cwd(), baseDir).pipe(
    Layer.provide(baseNodeLayer),
  );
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
  const servedLayer = HttpRouter.serve(extRpcRouteLayer, {
    disableListenLog: true,
    disableLogger: true,
  }).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(authLayer),
    Layer.provide(secretStore),
    Layer.provide(config),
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

function rpcPost(
  client: HttpClient.HttpClient,
  baseUrl: string,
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

it.effect("real HTTP: unauthenticated request is 401 unauthenticated", () =>
  Effect.gen(function* () {
    const { client, baseUrl } = yield* serveExtRpc();
    const response = yield* rpcPost(client, baseUrl, undefined, {
      method: "worktree.list",
      params: {},
    });
    assert.equal(response.status, 401);
    const body = (yield* response.json) as RpcFailure;
    assert.equal(body.error.code, "unauthenticated");
  }),
);

it.effect("real HTTP: read-only token cannot create (403 insufficient_scope)", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc();
    const read = yield* auth.issueSession({ scopes: [AuthOrchestrationReadScope] });

    const response = yield* rpcPost(client, baseUrl, read.token, {
      method: "worktree.create",
      params: { path: NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ext-e2e-wt-")) },
    });
    assert.equal(response.status, 403);
    const body = (yield* response.json) as RpcFailure;
    assert.equal(body.error.code, "insufficient_scope");
  }),
);

it.effect("real HTTP: operate token creates a record and list reads it (200)", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc();
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const worktreePath = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ext-e2e-wt-")),
    );

    const created = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.create",
      params: { path: worktreePath, label: "E2E" },
    });
    assert.equal(created.status, 200);
    const createdBody = (yield* created.json) as RpcSuccess;
    assert.equal((createdBody.result as WorktreeRecord).path, worktreePath);

    const listed = yield* rpcPost(client, baseUrl, operate.token, {
      method: "worktree.list",
      params: {},
    });
    assert.equal(listed.status, 200);
    const listedBody = (yield* listed.json) as RpcSuccess;
    const records = (listedBody.result as { worktrees: WorktreeRecord[] }).worktrees;
    assert.equal(records.length, 1);
    assert.equal(records[0]?.path, worktreePath);
  }),
);

it.effect("real HTTP: unknown method is 404 unknown_method", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc();
    const session = yield* auth.issueSession({ scopes: [AuthOrchestrationReadScope] });

    const response = yield* rpcPost(client, baseUrl, session.token, {
      method: "worktree.nope",
      params: {},
    });
    assert.equal(response.status, 404);
    const body = (yield* response.json) as RpcFailure;
    assert.equal(body.error.code, "unknown_method");
  }),
);

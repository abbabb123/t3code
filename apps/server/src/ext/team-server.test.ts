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

import * as ServerConfig from "../config.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import type { TeamView } from "../../../../packages/ext/src/service/team.ts";
import { extRpcRouteLayer } from "./server.ts";

const baseNodeLayer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  FetchHttpClient.layer,
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
);

function makeBaseDir(): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-team-rpc-"));
}

function makeProjectDir(): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-team-rpc-proj-"));
}

function writeRole(projectDir: string, name: string, raw: string): void {
  const dir = NodePath.join(projectDir, ".t3", "team", "roles");
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(dir, `${name}.md`), raw, "utf8");
}

const BUILDER_MD = `---
name: builder
description: 实现改动
prompt: 你是实现工程师。
tools: [read, write]
permissionMode: write
---
`;

function serveWithConfig(config: Layer.Layer<ServerConfig.ServerConfig, never, never>) {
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

const serveExtRpc = Effect.gen(function* () {
  const baseDir = makeBaseDir();
  const config = ServerConfig.layerTest(process.cwd(), baseDir).pipe(
    Layer.provide(baseNodeLayer),
  );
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

it.effect("unauthenticated team.list gets 401 unauthenticated", () =>
  Effect.gen(function* () {
    const { client, baseUrl } = yield* serveExtRpc;
    const response = yield* rpcPost(client, baseUrl, undefined, { method: "team.list", params: {} });
    const body = (yield* response.json) as RpcFailure;
    assert.equal(response.status, 401);
    assert.equal(body.error.code, "unauthenticated");
  }),
);

it.effect("read-scoped token cannot form a team (403 insufficient_scope)", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const read = yield* auth.issueSession({ scopes: [AuthOrchestrationReadScope] });
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);

    const response = yield* rpcPost(client, baseUrl, read.token, {
      method: "team.form",
      params: {
        callerKind: "owner",
        callerId: "owner-1",
        projectDir,
        members: [{ roleName: "builder" }],
      },
    });
    assert.equal(response.status, 403);
    const body = (yield* response.json) as RpcFailure;
    assert.equal(body.error.code, "insufficient_scope");
  }),
);

it.effect("form creates a team, get reads it back, and list counts it", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);

    const formed = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.form",
      params: {
        callerKind: "owner",
        callerId: "owner-1",
        projectDir,
        members: [{ roleName: "builder" }],
      },
    });
    assert.equal(formed.status, 200);
    const formedBody = (yield* formed.json) as RpcSuccess;
    const view = formedBody.result as TeamView;
    assert.equal(view.team.status, "active");
    assert.equal(view.members.length, 1);

    const fetched = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.get",
      params: { teamId: view.team.id },
    });
    const fetchedBody = (yield* fetched.json) as RpcSuccess;
    assert.equal((fetchedBody.result as TeamView).team.id, view.team.id);

    const listed = yield* rpcPost(client, baseUrl, operate.token, { method: "team.list", params: {} });
    const listedBody = (yield* listed.json) as RpcSuccess;
    const teams = (listedBody.result as { teams: Array<{ id: string }> }).teams;
    assert.equal(teams.length, 1);
  }),
);

it.effect("team.get on an unknown id is 404 team_not_found", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    const response = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.get",
      params: { teamId: "tm_unknown" },
    });
    assert.equal(response.status, 404);
    const body = (yield* response.json) as RpcFailure;
    assert.equal(body.error.code, "team_not_found");
  }),
);

it.effect("an unknown role is 404 team_role_not_found", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const projectDir = makeProjectDir();

    const response = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.form",
      params: {
        callerKind: "owner",
        callerId: "owner-1",
        projectDir,
        members: [{ roleName: "ghost" }],
      },
    });
    assert.equal(response.status, 404);
    const body = (yield* response.json) as RpcFailure;
    assert.equal(body.error.code, "team_role_not_found");
  }),
);

it.effect("failure receipt escalates the team and records an escalation", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);

    const formed = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.form",
      params: {
        callerKind: "owner",
        callerId: "owner-1",
        projectDir,
        members: [{ roleName: "builder" }],
      },
    });
    const formedBody = (yield* formed.json) as RpcSuccess;
    const view = formedBody.result as TeamView;
    const member = view.members[0];

    const receipt = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.receipt",
      params: {
        teamId: view.team.id,
        memberId: member?.id ?? "",
        outcome: "failure",
        summary: "构建失败",
      },
    });
    assert.equal(receipt.status, 200);
    const receiptBody = (yield* receipt.json) as RpcSuccess;
    const after = receiptBody.result as TeamView;
    assert.equal(after.team.status, "escalated");
    assert.equal(after.escalations.length, 1);
  }),
);

it.effect("malformed members and missing required params are 400 before the service", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    const nonArray = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.form",
      params: { callerKind: "owner", callerId: "x", projectDir: "/tmp", members: "nope" },
    });
    assert.equal(nonArray.status, 400);
    const nonArrayBody = (yield* nonArray.json) as RpcFailure;
    assert.equal(nonArrayBody.error.code, "invalid_request");

    const missingCaller = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.form",
      params: { callerId: "x", projectDir: "/tmp", members: [] },
    });
    assert.equal(missingCaller.status, 400);
    const missingBody = (yield* missingCaller.json) as RpcFailure;
    assert.include(missingBody.error.message, "callerKind is required");
  }),
);

it.effect("finish stamps completed and a second finish is 400", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);

    const formed = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.form",
      params: {
        callerKind: "owner",
        callerId: "owner-1",
        projectDir,
        members: [{ roleName: "builder" }],
      },
    });
    const formedBody = (yield* formed.json) as RpcSuccess;
    const view = formedBody.result as TeamView;

    const finished = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.finish",
      params: { teamId: view.team.id, status: "completed" },
    });
    assert.equal(finished.status, 200);

    const second = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.finish",
      params: { teamId: view.team.id, status: "completed" },
    });
    assert.equal(second.status, 400);
  }),
);

it.effect("team.scan marks a timed-out team escalated with a timeout escalation", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);

    const formed = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.form",
      params: {
        callerKind: "owner",
        callerId: "owner-1",
        projectDir,
        members: [{ roleName: "builder" }],
      },
    });
    const formedBody = (yield* formed.json) as RpcSuccess;
    const view = formedBody.result as TeamView;

    const scanned = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.scan",
      params: { timeoutMs: "0", graceMs: "0" },
    });
    assert.equal(scanned.status, 200);
    const scannedBody = (yield* scanned.json) as RpcSuccess;
    const report = scannedBody.result as {
      teamsEscalated: number;
      membersFailed: number;
      escalations: Array<{ reason: string }>;
    };
    assert.equal(report.teamsEscalated, 1);
    assert.equal(report.membersFailed, 1);
    assert.equal(report.escalations[0]?.reason, "timeout");

    const fetched = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.get",
      params: { teamId: view.team.id },
    });
    const fetchedBody = (yield* fetched.json) as RpcSuccess;
    const after = fetchedBody.result as TeamView;
    assert.equal(after.team.status, "escalated");
  }),
);

it.effect("team.scan rejects a non-numeric graceMs with 400 invalid_request", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    const response = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.scan",
      params: { graceMs: "soon" },
    });
    assert.equal(response.status, 400);
    const body = (yield* response.json) as RpcFailure;
    assert.equal(body.error.code, "invalid_request");
  }),
);

it.effect("a receipt against a finished team is rejected with 400", () =>
  Effect.gen(function* () {
    const { auth, client, baseUrl } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);

    const formed = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.form",
      params: {
        callerKind: "owner",
        callerId: "owner-1",
        projectDir,
        members: [{ roleName: "builder" }],
      },
    });
    const formedBody = (yield* formed.json) as RpcSuccess;
    const view = formedBody.result as TeamView;
    const member = view.members[0];

    yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.finish",
      params: { teamId: view.team.id, status: "completed" },
    });

    const receipt = yield* rpcPost(client, baseUrl, operate.token, {
      method: "team.receipt",
      params: {
        teamId: view.team.id,
        memberId: member?.id ?? "",
        outcome: "success",
        summary: "改动完成",
      },
    });
    assert.equal(receipt.status, 400);
    const receiptBody = (yield* receipt.json) as RpcFailure;
    assert.equal(receiptBody.error.code, "invalid_request");
  }),
);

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
import { Command } from "effect/cli";
import * as TestConsole from "effect/testing/TestConsole";

import * as ServerConfig from "../config.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import type {
  ApprovalRecord,
  BotMessageRecord,
  BotRecord,
} from "../../../../packages/ext/src/service/bot.ts";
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
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-bot-rpc-"));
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
  const servedLayer = HttpRouter.serve(extRpcRouteLayer, {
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

function runCli(args: ReadonlyArray<string>) {
  return Command.runWith(extCommand, { version: "0.0.0" })(args).pipe(
    Effect.provide(Layer.merge(baseNodeLayer, Layer.fresh(TestConsole.layer))),
  );
}

it.effect("unauthenticated bot.list gets 401 unauthenticated", () =>
  Effect.gen(function* () {
    const { client } = yield* serveExtRpc;
    const response = yield* rpcPost(client, undefined, { method: "bot.list", params: {} });
    const body = (yield* response.json) as RpcFailure;
    assert.equal(response.status, 401);
    assert.equal(body.error.code, "unauthenticated");
  }),
);

it.effect("read-scoped token cannot create a bot (403 insufficient_scope)", () =>
  Effect.gen(function* () {
    const { auth, client } = yield* serveExtRpc;
    const read = yield* auth.issueSession({ scopes: [AuthOrchestrationReadScope] });

    const response = yield* rpcPost(client, read.token, {
      method: "bot.create",
      params: { name: "Forbidden" },
    });
    assert.equal(response.status, 403);
    const body = (yield* response.json) as RpcFailure;
    assert.equal(body.error.code, "insufficient_scope");
  }),
);

it.effect("create persists the bot, list and get read it back", () =>
  Effect.gen(function* () {
    const { auth, client } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    const created = yield* rpcPost(client, operate.token, {
      method: "bot.create",
      params: { name: "Reviewer", role: "reviewer", model: "haiku", tools: ["git", "shell"] },
    });
    assert.equal(created.status, 200);
    const createdBody = (yield* created.json) as RpcSuccess;
    const bot = createdBody.result as BotRecord;
    assert.equal(bot.name, "Reviewer");
    assert.deepEqual(bot.tools, ["git", "shell"]);

    const listed = yield* rpcPost(client, operate.token, { method: "bot.list", params: {} });
    const listedBody = (yield* listed.json) as RpcSuccess;
    const bots = (listedBody.result as { bots: BotRecord[] }).bots;
    assert.equal(bots.length, 1);

    const fetched = yield* rpcPost(client, operate.token, {
      method: "bot.get",
      params: { botId: bot.id },
    });
    const fetchedBody = (yield* fetched.json) as RpcSuccess;
    assert.equal((fetchedBody.result as BotRecord).id, bot.id);
  }),
);

it.effect("bot.get on a missing bot is 404 bot_not_found", () =>
  Effect.gen(function* () {
    const { auth, client } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    const response = yield* rpcPost(client, operate.token, {
      method: "bot.get",
      params: { botId: "bot_missing" },
    });
    assert.equal(response.status, 404);
    const body = (yield* response.json) as RpcFailure;
    assert.equal(body.error.code, "bot_not_found");
  }),
);

it.effect("memory add and list round-trip over RPC", () =>
  Effect.gen(function* () {
    const { auth, client } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const bot = (
      (yield* (
        yield* rpcPost(client, operate.token, {
          method: "bot.create",
          params: { name: "Memory" },
        })
      ).json) as RpcSuccess
    ).result as BotRecord;

    const added = yield* rpcPost(client, operate.token, {
      method: "bot.memory.add",
      params: { botId: bot.id, text: "prefers concise replies" },
    });
    assert.equal(added.status, 200);

    const listed = yield* rpcPost(client, operate.token, {
      method: "bot.memory.list",
      params: { botId: bot.id },
    });
    const listedBody = (yield* listed.json) as RpcSuccess;
    const notes = (listedBody.result as { notes: Array<{ text: string }> }).notes;
    assert.equal(notes.length, 1);
    assert.equal(notes[0]?.text, "prefers concise replies");
  }),
);

it.effect("mailbox dispatch, wake, reply and archive flow over RPC", () =>
  Effect.gen(function* () {
    const { auth, client } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const bot = (
      (yield* (
        yield* rpcPost(client, operate.token, {
          method: "bot.create",
          params: { name: "Worker" },
        })
      ).json) as RpcSuccess
    ).result as BotRecord;

    const dispatched = yield* rpcPost(client, operate.token, {
      method: "bot.message.dispatch",
      params: { botId: bot.id, text: "fix the test", threadId: "thread_1" },
    });
    const dispatchBody = (yield* dispatched.json) as RpcSuccess;
    const dispatch = dispatchBody.result as BotMessageRecord;
    assert.equal(dispatch.status, "pending");
    assert.equal(dispatch.wakeupState, "queued");

    const waking = yield* rpcPost(client, operate.token, {
      method: "bot.message.wake",
      params: { botId: bot.id, messageId: dispatch.id },
    });
    const wakingBody = (yield* waking.json) as RpcFailure;
    assert.equal(waking.status, 503);
    assert.equal(wakingBody.error.code, "bridge_unavailable");

    const reply = yield* rpcPost(client, operate.token, {
      method: "bot.message.reply",
      params: { botId: bot.id, replyToId: dispatch.id, text: "done" },
    });
    const replyBody = (yield* reply.json) as RpcSuccess;
    const replied = (replyBody.result as { original: BotMessageRecord }).original;
    assert.equal(replied.status, "replied");
    assert.isNotNull(replied.receiptAt);

    const archived = yield* rpcPost(client, operate.token, {
      method: "bot.message.archive",
      params: { botId: bot.id, messageId: dispatch.id },
    });
    const archivedBody = (yield* archived.json) as RpcSuccess;
    assert.equal((archivedBody.result as BotMessageRecord).status, "archived");

    const listed = yield* rpcPost(client, operate.token, {
      method: "bot.message.list",
      params: { botId: bot.id },
    });
    const listedBody = (yield* listed.json) as RpcSuccess;
    const messages = (listedBody.result as { messages: BotMessageRecord[] }).messages;
    assert.equal(messages.length, 2);
  }),
);

it.effect("approval submit, approve and double-decide invalidation over RPC", () =>
  Effect.gen(function* () {
    const { auth, client } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    const submitted = yield* rpcPost(client, operate.token, {
      method: "bot.approval.submit",
      params: { opType: "merge", target: "main", payload: '{"reason":"ci"}' },
    });
    const submittedBody = (yield* submitted.json) as RpcSuccess;
    const approval = submittedBody.result as ApprovalRecord;
    assert.equal(approval.status, "pending");

    const approved = yield* rpcPost(client, operate.token, {
      method: "bot.approval.approve",
      params: { id: approval.id },
    });
    assert.equal(approved.status, 200);

    const double = yield* rpcPost(client, operate.token, {
      method: "bot.approval.approve",
      params: { id: approval.id },
    });
    assert.equal(double.status, 400);
    const doubleBody = (yield* double.json) as RpcFailure;
    assert.equal(doubleBody.error.code, "invalid_request");

    const missing = yield* rpcPost(client, operate.token, {
      method: "bot.approval.get",
      params: { id: "apr_missing" },
    });
    assert.equal(missing.status, 404);
    const missingBody = (yield* missing.json) as RpcFailure;
    assert.equal(missingBody.error.code, "approval_not_found");
  }),
);

it.effect("unknown message id maps to 404 bot_message_not_found", () =>
  Effect.gen(function* () {
    const { auth, client } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });
    const bot = (
      (yield* (
        yield* rpcPost(client, operate.token, {
          method: "bot.create",
          params: { name: "Worker" },
        })
      ).json) as RpcSuccess
    ).result as BotRecord;

    const missingWake = yield* rpcPost(client, operate.token, {
      method: "bot.message.wake",
      params: { botId: bot.id, messageId: "msg_missing" },
    });
    assert.equal(missingWake.status, 404);
    const missingWakeBody = (yield* missingWake.json) as RpcFailure;
    assert.equal(missingWakeBody.error.code, "bot_message_not_found");

    const missingArchive = yield* rpcPost(client, operate.token, {
      method: "bot.message.archive",
      params: { botId: bot.id, messageId: "msg_missing" },
    });
    assert.equal(missingArchive.status, 404);
    const missingArchiveBody = (yield* missingArchive.json) as RpcFailure;
    assert.equal(missingArchiveBody.error.code, "bot_message_not_found");
  }),
);

it.effect("reject and withdraw on an already decided approval are 400", () =>
  Effect.gen(function* () {
    const { auth, client } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    const submitted = yield* rpcPost(client, operate.token, {
      method: "bot.approval.submit",
      params: { opType: "merge", target: "main" },
    });
    const approval = (yield* submitted.json) as RpcSuccess;
    const approvalId = (approval.result as ApprovalRecord).id;

    const approved = yield* rpcPost(client, operate.token, {
      method: "bot.approval.approve",
      params: { id: approvalId },
    });
    assert.equal(approved.status, 200);

    const rejected = yield* rpcPost(client, operate.token, {
      method: "bot.approval.reject",
      params: { id: approvalId },
    });
    assert.equal(rejected.status, 400);
    const rejectedBody = (yield* rejected.json) as RpcFailure;
    assert.equal(rejectedBody.error.code, "invalid_request");

    const withdrawn = yield* rpcPost(client, operate.token, {
      method: "bot.approval.withdraw",
      params: { id: approvalId },
    });
    assert.equal(withdrawn.status, 400);
    const withdrawnBody = (yield* withdrawn.json) as RpcFailure;
    assert.equal(withdrawnBody.error.code, "invalid_request");
  }),
);

it.effect("missing required params are rejected with 400 invalid_request", () =>
  Effect.gen(function* () {
    const { auth, client } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    const missingBotId = yield* rpcPost(client, operate.token, {
      method: "bot.get",
      params: {},
    });
    assert.equal(missingBotId.status, 400);
    const missingBotIdBody = (yield* missingBotId.json) as RpcFailure;
    assert.equal(missingBotIdBody.error.code, "invalid_request");

    const missingText = yield* rpcPost(client, operate.token, {
      method: "bot.message.dispatch",
      params: { botId: "bot_x" },
    });
    assert.equal(missingText.status, 400);
    const missingTextBody = (yield* missingText.json) as RpcFailure;
    assert.equal(missingTextBody.error.code, "invalid_request");
  }),
);

it.effect("malformed tools array and unknown op type are rejected before the service", () =>
  Effect.gen(function* () {
    const { auth, client } = yield* serveExtRpc;
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    const nonArray = yield* rpcPost(client, operate.token, {
      method: "bot.create",
      params: { name: "X", tools: "git,shell" },
    });
    assert.equal(nonArray.status, 400);
    const nonArrayBody = (yield* nonArray.json) as RpcFailure;
    assert.include(nonArrayBody.error.message, "tools must be an array of strings");

    const badOp = yield* rpcPost(client, operate.token, {
      method: "bot.approval.submit",
      params: { opType: "push", target: "main" },
    });
    assert.equal(badOp.status, 400);
    const badOpBody = (yield* badOp.json) as RpcFailure;
    assert.equal(badOpBody.error.code, "invalid_request");
  }),
);

it.effect("CLI and RPC share the same stateDir for bots", () =>
  Effect.gen(function* () {
    const baseDir = makeBaseDir();
    const config = ServerConfig.layerTest(process.cwd(), baseDir).pipe(
      Layer.provide(baseNodeLayer),
    );
    const { auth, client } = yield* serveWithConfig(config);
    const operate = yield* auth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
    });

    yield* runCli(["bot", "create", "--base-dir", baseDir, "--name", "Shared"]);

    const listed = yield* rpcPost(client, operate.token, { method: "bot.list", params: {} });
    const listedBody = (yield* listed.json) as RpcSuccess;
    const bots = (listedBody.result as { bots: BotRecord[] }).bots;
    assert.equal(bots.length, 1);
    assert.equal(bots[0]?.name, "Shared");
  }),
);

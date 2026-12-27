/**
 * 扩展层薄接线（原型）：ext 的 CLI 子命令树 `t3 ext worktree list|add|show|set|protect|unprotect|rm`。
 * 核心只在 binCli.ts 注册一个懒加载入口；业务逻辑与存储都在 packages/ext。
 * CLI 不直接触碰 store：stateDir 由 core-config.deriveServerPaths 推导，业务规则走 worktree-service。
 */
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type { HttpClientError } from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpBody from "effect/http/HttpBody";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag, GlobalFlag } from "effect/cli";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { resolveCliAuthConfig } from "../cli/config.ts";
import { resolveBaseDir } from "../os-jank.ts";
import {
  createWorktree,
  getWorktree,
  listWorktrees,
  removeWorktree,
  setWorktreeProtected,
  updateWorktree,
  WorktreeNotFoundError,
  WorktreeValidationError,
  type WorktreePatch,
  type WorktreeRecord,
} from "../../../../packages/ext/src/service/worktree.ts";
import {
  approveApproval,
  archiveMessage,
  createBot,
  dispatchToBot,
  getApprovalById,
  getBotById,
  listApprovalRecords,
  listBotMessageRecords,
  listBots,
  listBotMemory,
  rejectApproval,
  rememberBot,
  removeBot,
  replyToBot,
  submitApproval,
  updateBotById,
  withdrawApproval,
  BotNotFoundError,
  BotMessageNotFoundError,
  ApprovalNotFoundError,
  ApprovalInvalidStateError,
  BotValidationError,
  type ApprovalRecord,
  type BotMessageRecord,
  type BotRecord,
} from "../../../../packages/ext/src/service/bot.ts";
import { listRoles } from "../../../../packages/ext/src/service/team.ts";

const baseDirFlag = Flag.String("base-dir").pipe(
  Flag.withDescription(
    "T3 Code data directory (same as t3 --base-dir); the server state directory is derived from it.",
  ),
  Flag.optional,
);
const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withDescription("Print machine-readable JSON."),
  Flag.withDefault(false),
);
const labelFlag = Flag.String("label").pipe(
  Flag.withDescription("Display label for the worktree."),
  Flag.optional,
);
const projectFlag = Flag.String("project").pipe(
  Flag.withDescription("Owning project id (opaque string)."),
  Flag.optional,
);
const parentFlag = Flag.String("parent").pipe(
  Flag.withDescription("Parent worktree id (opaque string)."),
  Flag.optional,
);
const ownerFlag = Flag.String("owner").pipe(
  Flag.withDescription("Owning owner id (opaque string)."),
  Flag.optional,
);
const nameFlag = Flag.String("name").pipe(
  Flag.withDescription("Display name for the bot."),
  Flag.optional,
);
const roleFlag = Flag.String("role").pipe(
  Flag.withDescription("Bot role label (opaque string)."),
  Flag.optional,
);
const modelFlag = Flag.String("model").pipe(
  Flag.withDescription("Preferred model id (opaque string)."),
  Flag.optional,
);
const toolsFlag = Flag.String("tools").pipe(
  Flag.withDescription("Comma-separated tool names for the bot."),
  Flag.optional,
);
const threadFlag = Flag.String("thread").pipe(
  Flag.withDescription("Native thread id this message relates to."),
  Flag.optional,
);
const statusFlag = Flag.String("status").pipe(
  Flag.withDescription("Filter by mailbox or approval status."),
  Flag.optional,
);
const botFlag = Flag.String("bot").pipe(
  Flag.withDescription("Bot id filter for approvals."),
  Flag.optional,
);
const payloadFlag = Flag.String("payload").pipe(
  Flag.withDescription("Opaque approval payload (JSON text)."),
  Flag.optional,
);
const projectDirFlag = Flag.String("project-dir").pipe(
  Flag.withDescription("Project directory holding .t3/team/roles."),
  Flag.optional,
);

const t3HomeConfig = Config.String("T3CODE_HOME").pipe(
  Config.option,
  Config.map(Option.getOrUndefined),
);

function resolveStateDir(
  baseDir: Option.Option<string>,
): Effect.Effect<string> {
  return Effect.gen(function* () {
    const envHome = yield* t3HomeConfig;
    const configured = Option.getOrUndefined(baseDir) ?? envHome;
    const baseDirPath = yield* resolveBaseDir(configured);
    const paths = yield* ServerConfig.deriveServerPaths(baseDirPath, undefined, {
      baseDirIsExplicit: Option.isSome(baseDir) || Boolean(envHome?.trim()),
    });
    return paths.stateDir;
  });
}

function printOutput(build: () => string): Effect.Effect<void> {
  return Effect.flatMap(
    Effect.sync(build),
    (text) => Console.log(text),
  );
}

function failWith(message: string): Effect.Effect<void> {
  return Effect.gen(function* () {
    yield* Console.error(message);
    yield* Effect.sync(() => {
      process.exitCode = 1;
    });
  });
}

function failBotError(error: unknown): Effect.Effect<void> {
  if (error instanceof BotNotFoundError) return failWith("bot not found");
  if (error instanceof BotMessageNotFoundError) return failWith("bot message not found");
  if (error instanceof ApprovalNotFoundError) return failWith("approval not found");
  if (error instanceof BotValidationError || error instanceof ApprovalInvalidStateError) {
    return failWith(error.message);
  }
  return Effect.fail(error);
}

function splitTools(raw: Option.Option<string>): ReadonlyArray<string> {
  if (Option.isNone(raw)) return [];
  return raw.value.split(",").map((tool) => tool.trim());
}

const SESSION_TTL = Duration.minutes(2);

export class ExtRpcServerNotRunningError extends Schema.TaggedError<ExtRpcServerNotRunningError>()(
  "ExtRpcServerNotRunningError",
  { baseDir: Schema.String },
) {
  override get message(): string {
    return `No running T3 Code server uses ${this.baseDir}. Start T3 Code, then retry.`;
  }
}

export class ExtRpcUnreachableError extends Schema.TaggedError<ExtRpcUnreachableError>()(
  "ExtRpcUnreachableError",
  { origin: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    const reason = this.cause instanceof Error ? ` ${this.cause.message}` : "";
    return `Could not reach the T3 Code server at ${this.origin}.${reason}`;
  }
}

export class ExtRpcCallError extends Schema.TaggedError<ExtRpcCallError>()(
  "ExtRpcCallError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

interface ExtRpcClient {
  readonly call: (
    method: string,
    params: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<unknown, ExtRpcUnreachableError | ExtRpcCallError | HttpClientError>;
}

export function callExtRpcEnvelope(
  httpClient: HttpClient.HttpClient,
  origin: string,
  token: string,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Effect.Effect<unknown, ExtRpcUnreachableError | ExtRpcCallError | HttpClientError> {
  const request = HttpClientRequest.post(`${origin}/ext/rpc`).pipe(
    HttpClientRequest.bearerToken(token),
    HttpClientRequest.setBody(
      HttpBody.text(JSON.stringify({ method, params }), "application/json"),
    ),
  );
  return Effect.gen(function* () {
    const response = yield* httpClient.execute(request).pipe(
      Effect.mapError((cause) => new ExtRpcUnreachableError({ origin, cause })),
    );
    const body = (yield* response.json) as {
      ok?: boolean;
      result?: unknown;
      error?: { message?: string };
    };
    if (body.ok === true) return body.result;
    return yield* new ExtRpcCallError({
      detail: body.error?.message ?? "The server refused the request.",
    });
  });
}

const connectExtRpc = Effect.fn("cli.ext.connectExtRpc")(function* (origin: string) {
  const httpClient = yield* HttpClient.HttpClient;
  const environmentAuth = yield* EnvironmentAuth.EnvironmentAuth;
  const session = yield* Effect.acquireRelease(
    environmentAuth.issueSession({
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
      subject: "cli",
      label: "t3 ext cli",
      ttl: SESSION_TTL,
    }),
    ({ sessionId }) => environmentAuth.revokeSession(sessionId).pipe(Effect.ignore({ log: true })),
  );
  const call: ExtRpcClient["call"] = (method, params) =>
    callExtRpcEnvelope(httpClient, origin, session.token, method, params);
  const client: ExtRpcClient = { call };
  return client;
});

export const ExtRpcConnector = Context.Reference<typeof connectExtRpc>(
  "t3/ext/ExtRpcConnector",
  { defaultValue: () => connectExtRpc },
);

interface ExtRpcFlags {
  readonly baseDir: Option.Option<string>;
  readonly json: boolean;
}

const withExtRpc = Effect.fn("cli.ext.withExtRpc")(function* <A, E, R>(
  flags: ExtRpcFlags,
  run: (client: ExtRpcClient) => Effect.Effect<A, E, R>,
) {
  const logLevel = yield* GlobalFlag.LogLevel;
  const config = yield* resolveCliAuthConfig(flags, logLevel, { quietLogs: flags.json });
  const runtimeState = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
  if (Option.isNone(runtimeState)) {
    return yield* new ExtRpcServerNotRunningError({ baseDir: config.baseDir });
  }
  return yield* Effect.gen(function* () {
    const connect = yield* ExtRpcConnector;
    const client = yield* connect(runtimeState.value.origin);
    return yield* run(client);
  }).pipe(
    Effect.provide(
      EnvironmentAuth.layerRuntime.pipe(
        Layer.provideMerge(ServerConfig.layer(config)),
        Layer.provide(Layer.succeed(References.MinimumLogLevel, flags.json ? "Error" : "Info")),
      ),
    ),
  );
});

function failExtRpcError(error: unknown): Effect.Effect<void> {
  if (
    error instanceof ExtRpcServerNotRunningError ||
    error instanceof ExtRpcUnreachableError ||
    error instanceof ExtRpcCallError
  ) {
    return failWith(error.message);
  }
  return Effect.fail(error);
}

const taskFlag = Flag.String("task").pipe(
  Flag.withDescription("Task the team flow should complete."),
  Flag.optional,
);
const plannerFlag = Flag.String("planner").pipe(
  Flag.withDescription("Planner role name from .t3/team/roles."),
  Flag.optional,
);
const builderFlag = Flag.String("builder").pipe(
  Flag.withDescription("Builder role name from .t3/team/roles."),
  Flag.optional,
);
const reviewerFlag = Flag.String("reviewer").pipe(
  Flag.withDescription("Reviewer role name from .t3/team/roles."),
  Flag.optional,
);
const flowFlag = Flag.String("flow").pipe(
  Flag.withDescription("Fixed flow key (default: feature-dev)."),
  Flag.optional,
);
const keyFlag = Flag.String("key").pipe(
  Flag.withDescription("Idempotency key for the start request."),
  Flag.optional,
);

const teamRolesCommand = Command.make("roles", {
  baseDir: baseDirFlag,
  projectDir: projectDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List role definitions under the project .t3/team/roles directory."),
  Command.withHandler(({ projectDir, json }) =>
    Effect.gen(function* () {
      const dir = Option.getOrUndefined(projectDir) ?? "";
      const result = listRoles(dir);
      yield* printOutput(() =>
        json
          ? JSON.stringify(result, null, 2)
          : result.roles.map((role) => role.name).join("\n"),
      );
    }),
  ),
);

const teamFlowListCommand = Command.make("list", {
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List team flows on the running server."),
  Command.withHandler(({ baseDir, json }) =>
    withExtRpc({ baseDir, json }, (client) =>
      Effect.gen(function* () {
        const result = (yield* client.call("team.flow.list", {})) as {
          teams: ReadonlyArray<{
            readonly runId: string;
            readonly status: string;
            readonly title: string | null;
            readonly flow: string;
          }>;
        };
        yield* printOutput(() => {
          if (json) return JSON.stringify(result, null, 2);
          const teams = result.teams;
          if (teams.length === 0) return "no team flows";
          return teams
            .map((team) => `${team.runId}  ${team.status}  ${team.title ?? team.flow}`)
            .join("\n");
        });
      }),
    ).pipe(Effect.catch(failExtRpcError)),
  ),
);

const teamFlowShowCommand = Command.make("show", {
  id: Argument.String("id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show a team flow by team id or run id."),
  Command.withHandler(({ id, baseDir, json }) =>
    withExtRpc({ baseDir, json }, (client) =>
      Effect.gen(function* () {
        const view = (yield* client.call("team.flow.get", { id })) as {
          readonly teamId: string;
          readonly status: string;
          readonly title: string | null;
          readonly flow: string;
        };
        yield* printOutput(() =>
          json
            ? JSON.stringify(view, null, 2)
            : `${view.teamId}  ${view.status}  ${view.title ?? view.flow}`,
        );
      }),
    ).pipe(Effect.catch(failExtRpcError)),
  ),
);

const teamFlowFormCommand = Command.make("form", {
  baseDir: baseDirFlag,
  projectDir: projectDirFlag,
  task: taskFlag,
  planner: plannerFlag,
  builder: builderFlag,
  reviewer: reviewerFlag,
  flow: flowFlag,
  key: keyFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Start a fixed team flow on the running server."),
  Command.withHandler(
    ({ baseDir, projectDir, task, planner, builder, reviewer, flow, key, json }) =>
      withExtRpc({ baseDir, json }, (client) =>
        Effect.gen(function* () {
          const result = (yield* client.call("team.flow.form", {
            callerKind: "owner",
            callerId: "cli",
            projectDir: Option.getOrUndefined(projectDir) ?? "",
            task: Option.getOrUndefined(task) ?? "",
            roles: {
              planner: Option.getOrUndefined(planner) ?? "",
              builder: Option.getOrUndefined(builder) ?? "",
              reviewer: Option.getOrUndefined(reviewer) ?? "",
            },
            ...(Option.isSome(flow) ? { flow: flow.value } : {}),
            ...(Option.isSome(key) ? { idempotencyKey: key.value } : {}),
          })) as {
            readonly teamId: string;
            readonly status: string;
            readonly title: string | null;
            readonly flow: string;
          };
          yield* printOutput(() =>
            json
              ? JSON.stringify(result, null, 2)
              : `${result.teamId}  ${result.status}  ${result.title ?? result.flow}`,
          );
        }),
      ).pipe(Effect.catch(failExtRpcError)),
  ),
);

const teamCommand = Command.make("team").pipe(
  Command.withDescription("Manage team flows on the running server."),
  Command.withSubcommands([
    teamRolesCommand,
    teamFlowListCommand,
    teamFlowShowCommand,
    teamFlowFormCommand,
  ]),
);


const worktreeListCommand = Command.make("list", {
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List worktrees tracked by the extension layer."),
  Command.withHandler(({ baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      const rows = listWorktrees(stateDir);
      yield* printOutput(() => {
        if (json) return JSON.stringify({ worktrees: rows }, null, 2);
        if (rows.length === 0) return "no worktrees tracked";
        return rows
          .map(
            (row) =>
              `${row.id}  ${row.protected ? "protected" : "normal"}  ${row.label}  ${row.path}`,
          )
          .join("\n");
      });
    }),
  ),
);

const worktreeAddCommand = Command.make("add", {
  path: Argument.String("path"),
  baseDir: baseDirFlag,
  label: labelFlag,
  project: projectFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Register a worktree in the extension layer (does not touch git)."),
  Command.withHandler(({ path, baseDir, label, project, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      const record = createWorktree(stateDir, {
        path,
        ...(Option.isSome(label) ? { label: label.value } : {}),
        ...(Option.isSome(project) ? { projectId: project.value } : {}),
      });
      yield* printOutput(() =>
        json ? JSON.stringify(record, null, 2) : `${record.id} ${record.path}`,
      );
    }),
  ),
);

const worktreeShowCommand = Command.make("show", {
  path: Argument.String("path"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show details of a tracked worktree."),
  Command.withHandler(({ path, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let record: WorktreeRecord | null = null;
      try {
        record = getWorktree(stateDir, path);
      } catch (error) {
        if (error instanceof WorktreeNotFoundError) return yield* failWith("worktree not found");
        return yield* Effect.fail(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(record, null, 2) : `${record.id} ${record.path}`,
      );
    }),
  ),
);

const worktreeSetCommand = Command.make("set", {
  path: Argument.String("path"),
  baseDir: baseDirFlag,
  label: labelFlag,
  project: projectFlag,
  parent: parentFlag,
  owner: ownerFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Update ownership and parent linkage of a tracked worktree."),
  Command.withHandler(({ path, baseDir, label, project, parent, owner, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      const patch: WorktreePatch = {
        ...(Option.isSome(label) ? { label: label.value } : {}),
        ...(Option.isSome(project)
          ? { projectId: project.value === "" ? null : project.value }
          : {}),
        ...(Option.isSome(parent)
          ? { parentId: parent.value === "" ? null : parent.value }
          : {}),
        ...(Option.isSome(owner)
          ? { owner: owner.value === "" ? null : owner.value }
          : {}),
      };
      let record: WorktreeRecord | null = null;
      try {
        record = updateWorktree(stateDir, path, patch);
      } catch (error) {
        if (error instanceof WorktreeNotFoundError || error instanceof WorktreeValidationError) {
          return yield* failWith(error.message);
        }
        return yield* Effect.fail(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(record, null, 2) : `${record.id} ${record.path}`,
      );
    }),
  ),
);

function protectionCommand(name: "protect" | "unprotect", protectedFlag: boolean) {
  return Command.make(name, {
    path: Argument.String("path"),
    baseDir: baseDirFlag,
    json: jsonFlag,
  }).pipe(
    Command.withDescription(
      protectedFlag
        ? "Mark a worktree as protected (the core cleanup predicate skips it)."
        : "Clear the protected flag on a worktree.",
    ),
    Command.withHandler(({ path, baseDir, json }) =>
      Effect.gen(function* () {
        const stateDir = yield* resolveStateDir(baseDir);
        let record: WorktreeRecord | null = null;
        try {
          record = setWorktreeProtected(stateDir, path, protectedFlag);
        } catch (error) {
          if (error instanceof WorktreeNotFoundError) return yield* failWith("worktree not found");
          return yield* Effect.fail(error);
        }
        yield* printOutput(() =>
          json
            ? JSON.stringify(record, null, 2)
            : `${record.path} protected=${String(record.protected)}`,
        );
      }),
    ),
  );
}

const worktreeRemoveCommand = Command.make("rm", {
  path: Argument.String("path"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Drop a worktree record from the extension layer."),
  Command.withHandler(({ path, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      try {
        removeWorktree(stateDir, path);
      } catch (error) {
        if (error instanceof WorktreeNotFoundError) return yield* failWith("worktree not found");
        return yield* Effect.fail(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify({ removed: true }) : "removed",
      );
    }),
  ),
);

const worktreeCommand = Command.make("worktree").pipe(
  Command.withDescription("Manage worktree entities tracked by the extension layer."),
  Command.withSubcommands([
    worktreeListCommand,
    worktreeAddCommand,
    worktreeShowCommand,
    worktreeSetCommand,
    protectionCommand("protect", true),
    protectionCommand("unprotect", false),
    worktreeRemoveCommand,
  ]),
);

const botListCommand = Command.make("list", {
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List bots tracked by the extension layer."),
  Command.withHandler(({ baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      const rows = listBots(stateDir);
      yield* printOutput(() => {
        if (json) return JSON.stringify({ bots: rows }, null, 2);
        if (rows.length === 0) return "no bots tracked";
        return rows
          .map((row) => `${row.id}  ${row.name}  ${row.role ?? "-"}  ${row.model ?? "-"}`)
          .join("\n");
      });
    }),
  ),
);

const botShowCommand = Command.make("show", {
  botId: Argument.String("bot-id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show details of a tracked bot."),
  Command.withHandler(({ botId, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let record: BotRecord;
      try {
        record = getBotById(stateDir, botId);
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(record, null, 2) : `${record.id} ${record.name}`,
      );
    }),
  ),
);

const botCreateCommand = Command.make("create", {
  baseDir: baseDirFlag,
  name: nameFlag,
  role: roleFlag,
  model: modelFlag,
  tools: toolsFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Register a bot identity with its own home directory."),
  Command.withHandler(({ baseDir, name, role, model, tools, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let record: BotRecord;
      try {
        record = createBot(stateDir, {
          name: Option.getOrUndefined(name) ?? "",
          ...(Option.isSome(role) ? { role: role.value } : {}),
          ...(Option.isSome(model) ? { model: model.value } : {}),
          tools: splitTools(tools),
        });
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(record, null, 2) : `${record.id} ${record.name}`,
      );
    }),
  ),
);

const botUpdateCommand = Command.make("update", {
  botId: Argument.String("bot-id"),
  baseDir: baseDirFlag,
  name: nameFlag,
  role: roleFlag,
  model: modelFlag,
  tools: toolsFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Update a tracked bot's identity configuration."),
  Command.withHandler(({ botId, baseDir, name, role, model, tools, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let record: BotRecord;
      try {
        record = updateBotById(stateDir, botId, {
          ...(Option.isSome(name) ? { name: name.value } : {}),
          ...(Option.isSome(role) ? { role: role.value } : {}),
          ...(Option.isSome(model) ? { model: model.value } : {}),
          ...(Option.isSome(tools) ? { tools: splitTools(tools) } : {}),
        });
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(record, null, 2) : `${record.id} ${record.name}`,
      );
    }),
  ),
);

const botRemoveCommand = Command.make("rm", {
  botId: Argument.String("bot-id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Drop a bot identity and its home directory from the extension layer."),
  Command.withHandler(({ botId, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      try {
        removeBot(stateDir, botId);
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => (json ? JSON.stringify({ removed: true }) : "removed"));
    }),
  ),
);

const memoryListCommand = Command.make("list", {
  botId: Argument.String("bot-id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List persisted memory notes for a bot."),
  Command.withHandler(({ botId, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let notes: ReadonlyArray<{ id: string; at: string; text: string }>;
      try {
        notes = listBotMemory(stateDir, botId);
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => {
        if (json) return JSON.stringify({ notes }, null, 2);
        if (notes.length === 0) return "no memory notes";
        return notes.map((note) => `${note.id}  ${note.at}  ${note.text}`).join("\n");
      });
    }),
  ),
);

const memoryAddCommand = Command.make("add", {
  botId: Argument.String("bot-id"),
  text: Argument.String("text"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Append a memory note to a bot's own memory file."),
  Command.withHandler(({ botId, text, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let note: { id: string; at: string; text: string };
      try {
        note = rememberBot(stateDir, botId, text);
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify({ note }, null, 2) : `${note.id} ${note.text}`,
      );
    }),
  ),
);

const memoryCommand = Command.make("memory").pipe(
  Command.withDescription("Read and write a bot's persisted memory files."),
  Command.withSubcommands([memoryListCommand, memoryAddCommand]),
);

const msgListCommand = Command.make("list", {
  botId: Argument.String("bot-id"),
  baseDir: baseDirFlag,
  status: statusFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List mailbox messages for a bot, optionally filtered by status."),
  Command.withHandler(({ botId, baseDir, status, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let messages: ReadonlyArray<BotMessageRecord>;
      try {
        messages = listBotMessageRecords(
          stateDir,
          botId,
          Option.getOrUndefined(status) as BotMessageRecord["status"] | undefined,
        );
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => {
        if (json) return JSON.stringify({ messages }, null, 2);
        if (messages.length === 0) return "no messages";
        return messages
          .map((message) => `${message.id}  ${message.direction}  ${message.status}  ${message.text}`)
          .join("\n");
      });
    }),
  ),
);

const msgDispatchCommand = Command.make("dispatch", {
  botId: Argument.String("bot-id"),
  text: Argument.String("text"),
  baseDir: baseDirFlag,
  thread: threadFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Dispatch a message to a bot and record the wakeup command."),
  Command.withHandler(({ botId, text, baseDir, thread, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let message: BotMessageRecord;
      try {
        message = dispatchToBot(stateDir, botId, {
          text,
          ...(Option.isSome(thread) ? { threadId: thread.value } : {}),
        });
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => JSON.stringify(message, null, 2));
    }),
  ),
);

const msgWakeCommand = Command.make("wake", {
  botId: Argument.String("bot-id"),
  messageId: Argument.String("message-id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "Refused: waking requires the running server ext RPC (bot.message.wake) so the core bridge dispatches.",
  ),
  Command.withHandler(({ botId: _botId, messageId: _messageId, baseDir: _baseDir, json: _json }) =>
    Effect.gen(function* () {
      yield* failBotError(
        new BotValidationError(
          "bot msg wake requires the running server (POST /ext/rpc bot.message.wake); a standalone CLI process cannot dispatch to the core orchestrator",
        ),
      );
    }),
  ),
);

const msgReplyCommand = Command.make("reply", {
  botId: Argument.String("bot-id"),
  messageId: Argument.String("message-id"),
  text: Argument.String("text"),
  baseDir: baseDirFlag,
  thread: threadFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Record a bot reply linked to an inbound dispatch and mark it replied."),
  Command.withHandler(({ botId, messageId, text, baseDir, thread, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let result: { reply: BotMessageRecord; original: BotMessageRecord };
      try {
        result = replyToBot(stateDir, botId, {
          replyToId: messageId,
          text,
          ...(Option.isSome(thread) ? { threadId: thread.value } : {}),
        });
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(result, null, 2) : `${result.reply.id} replied to ${result.original.id}`,
      );
    }),
  ),
);

const msgArchiveCommand = Command.make("archive", {
  botId: Argument.String("bot-id"),
  messageId: Argument.String("message-id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Archive a mailbox message."),
  Command.withHandler(({ botId, messageId, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let archived: BotMessageRecord;
      try {
        archived = archiveMessage(stateDir, botId, messageId);
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => JSON.stringify(archived, null, 2));
    }),
  ),
);

const msgCommand = Command.make("msg").pipe(
  Command.withDescription("Bot mailbox: dispatch, wake, reply and archive messages."),
  Command.withSubcommands([
    msgListCommand,
    msgDispatchCommand,
    msgWakeCommand,
    msgReplyCommand,
    msgArchiveCommand,
  ]),
);

const approvalListCommand = Command.make("list", {
  baseDir: baseDirFlag,
  status: statusFlag,
  bot: botFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List write-operation approval requests, optionally filtered."),
  Command.withHandler(({ baseDir, status, bot, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let approvals: ReadonlyArray<ApprovalRecord>;
      try {
        approvals = listApprovalRecords(stateDir, {
          ...(Option.isSome(status) ? { status: status.value as ApprovalRecord["status"] } : {}),
          ...(Option.isSome(bot) ? { botId: bot.value } : {}),
        });
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => {
        if (json) return JSON.stringify({ approvals }, null, 2);
        if (approvals.length === 0) return "no approvals";
        return approvals
          .map((item) => `${item.id}  ${item.status}  ${item.opType}  ${item.target}`)
          .join("\n");
      });
    }),
  ),
);

const approvalSubmitCommand = Command.make("submit", {
  opType: Argument.String("op-type"),
  target: Argument.String("target"),
  baseDir: baseDirFlag,
  bot: botFlag,
  payload: payloadFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Queue a write-operation approval request (not effective until approved)."),
  Command.withHandler(({ opType, target, baseDir, bot, payload, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let approval: ApprovalRecord;
      try {
        approval = submitApproval(stateDir, {
          opType,
          target,
          ...(Option.isSome(bot) ? { botId: bot.value } : {}),
          ...(Option.isSome(payload) ? { payload: payload.value } : {}),
        });
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => JSON.stringify(approval, null, 2));
    }),
  ),
);

const approvalGetCommand = Command.make("get", {
  id: Argument.String("id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show one approval request."),
  Command.withHandler(({ id, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let approval: ApprovalRecord;
      try {
        approval = getApprovalById(stateDir, id);
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => JSON.stringify(approval, null, 2));
    }),
  ),
);

function approvalDecideCommand(
  name: string,
  description: string,
  decide: (stateDir: string, approvalId: string) => ApprovalRecord,
) {
  return Command.make(name, {
    id: Argument.String("id"),
    baseDir: baseDirFlag,
    json: jsonFlag,
  }).pipe(
    Command.withDescription(description),
    Command.withHandler(({ id, baseDir, json }) =>
      Effect.gen(function* () {
        const stateDir = yield* resolveStateDir(baseDir);
        let approval: ApprovalRecord;
        try {
          approval = decide(stateDir, id);
        } catch (error) {
          return yield* failBotError(error);
        }
        yield* printOutput(() =>
          json ? JSON.stringify(approval, null, 2) : `${approval.id} ${approval.status}`,
        );
      }),
    ),
  );
}

const approvalCommand = Command.make("approval").pipe(
  Command.withDescription("Write-operation approval gate: submit, list, decide or withdraw."),
  Command.withSubcommands([
    approvalListCommand,
    approvalSubmitCommand,
    approvalGetCommand,
    approvalDecideCommand("approve", "Approve a pending approval request.", approveApproval),
    approvalDecideCommand("reject", "Reject a pending approval request.", rejectApproval),
    approvalDecideCommand("withdraw", "Withdraw a pending approval request.", withdrawApproval),
  ]),
);

const botCommand = Command.make("bot").pipe(
  Command.withDescription("Manage bot identities, mailbox, memory and approval gate."),
  Command.withSubcommands([
    botListCommand,
    botShowCommand,
    botCreateCommand,
    botUpdateCommand,
    botRemoveCommand,
    memoryCommand,
    msgCommand,
    approvalCommand,
  ]),
);

export const extCommand = Command.make("ext").pipe(
  Command.withDescription("Manage extension-layer state (worktree entity, bots, approval gate, team flows)."),
  Command.withSubcommands([worktreeCommand, botCommand, teamCommand]),
);

/**
 * ext-host：扩展层 RPC 单端点 `POST /ext/rpc`。
 * 只做 HTTP body 解析、RPC 信封与 params 结构 / 必填类型校验、认证与 scope 调用、方法分发、错误码映射；
 * 路径规范化、域校验、幂等与默认 label 等业务规则全部复用 worktree-service，本层不直接读写 store。
 */
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Context from "effect/Context";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as ServerHttp from "../http.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import type { OrchestratorV2Shape } from "../orchestration-v2/Orchestrator.ts";
import type { CommandId, MessageId, ThreadId } from "@t3tools/contracts";
import {
  createWorktree,
  getWorktree,
  listWorktrees,
  removeWorktree,
  setWorktreeProtected,
  updateWorktree,
  WorktreeNotFoundError,
  WorktreeValidationError,
} from "../../../../packages/ext/src/service/worktree.ts";
import {
  approveApproval,
  archiveMessage,
  createBot,
  dispatchToBot,
  getApprovalById,
  getBotById,
  listApprovalRecords,
  listBotMemory,
  listBotMessageRecords,
  listBots,
  getWakeableMessage,
  recordBridgeReply,
  rejectApproval,
  rememberBot,
  removeBot,
  replyToBot,
  submitApproval,
  updateBotById,
  wakeViaBridge,
  withdrawApproval,
  ApprovalInvalidStateError,
  ApprovalNotFoundError,
  BotMessageNotFoundError,
  BotNotFoundError,
  BotValidationError,
} from "../../../../packages/ext/src/service/bot.ts";
import {
  BridgeCoreUnavailableError,
  BridgeDispatchError,
  BridgeThreadRequiredError,
  createOrchestratorBridge,
  type BotCoreBridge,
  type BridgeStoredEvent,
} from "../../../../packages/ext/src/bridge/index.ts";
import type {
  ApprovalStatus,
  BotMessageStatus,
} from "../../../../packages/ext/src/domain/bot.ts";
import {
  collectWorkerReceipts,
  escalateTeam,
  finishTeam,
  formTeam,
  getTeam,
  listRoles,
  listTeams,
  submitReceipt,
  updateTaskStatus,
  TeamNotFoundError,
  TeamRoleNotFoundError,
  TeamRoleValidationError,
  TeamValidationError,
  type TeamExecutor,
} from "../../../../packages/ext/src/service/team.ts";
import { scanTeamTimeouts, startTeamScanLoop } from "../../../../packages/ext/src/service/teamScan.ts";
import { TeamExecutorError } from "../../../../packages/ext/src/service/teamWorker.ts";
import { createCoreTeamExecutor } from "./teamCore.ts";

type ParamKind = "string" | "boolean" | "stringNull" | "stringArray" | "objectArray";

interface ParamSpec {
  readonly kind: ParamKind;
  readonly optional?: boolean;
}

interface MethodEntry {
  readonly scope: AuthEnvironmentScope;
  readonly params: Readonly<Record<string, ParamSpec>>;
}

const METHOD_TABLE: Readonly<Record<string, MethodEntry>> = {
  "worktree.list": { scope: AuthOrchestrationReadScope, params: {} },
  "worktree.get": {
    scope: AuthOrchestrationReadScope,
    params: { path: { kind: "string" } },
  },
  "worktree.create": {
    scope: AuthOrchestrationOperateScope,
    params: {
      path: { kind: "string" },
      label: { kind: "string", optional: true },
      projectId: { kind: "stringNull", optional: true },
      parentId: { kind: "stringNull", optional: true },
      owner: { kind: "stringNull", optional: true },
    },
  },
  "worktree.update": {
    scope: AuthOrchestrationOperateScope,
    params: {
      path: { kind: "string" },
      label: { kind: "string", optional: true },
      projectId: { kind: "stringNull", optional: true },
      parentId: { kind: "stringNull", optional: true },
      owner: { kind: "stringNull", optional: true },
    },
  },
  "worktree.protect": {
    scope: AuthOrchestrationOperateScope,
    params: { path: { kind: "string" }, protected: { kind: "boolean" } },
  },
  "worktree.remove": {
    scope: AuthOrchestrationOperateScope,
    params: { path: { kind: "string" } },
  },
  "bot.list": { scope: AuthOrchestrationReadScope, params: {} },
  "bot.get": {
    scope: AuthOrchestrationReadScope,
    params: { botId: { kind: "string" } },
  },
  "bot.create": {
    scope: AuthOrchestrationOperateScope,
    params: {
      name: { kind: "string" },
      role: { kind: "string", optional: true },
      model: { kind: "string", optional: true },
      tools: { kind: "stringArray", optional: true },
    },
  },
  "bot.update": {
    scope: AuthOrchestrationOperateScope,
    params: {
      botId: { kind: "string" },
      name: { kind: "string", optional: true },
      role: { kind: "stringNull", optional: true },
      model: { kind: "stringNull", optional: true },
      tools: { kind: "stringArray", optional: true },
    },
  },
  "bot.remove": {
    scope: AuthOrchestrationOperateScope,
    params: { botId: { kind: "string" } },
  },
  "bot.memory.list": {
    scope: AuthOrchestrationReadScope,
    params: { botId: { kind: "string" } },
  },
  "bot.memory.add": {
    scope: AuthOrchestrationOperateScope,
    params: { botId: { kind: "string" }, text: { kind: "string" } },
  },
  "bot.message.list": {
    scope: AuthOrchestrationReadScope,
    params: { botId: { kind: "string" }, status: { kind: "string", optional: true } },
  },
  "bot.message.dispatch": {
    scope: AuthOrchestrationOperateScope,
    params: {
      botId: { kind: "string" },
      text: { kind: "string" },
      threadId: { kind: "string", optional: true },
    },
  },
  "bot.message.wake": {
    scope: AuthOrchestrationOperateScope,
    params: { botId: { kind: "string" }, messageId: { kind: "string" } },
  },
  "bot.message.reply": {
    scope: AuthOrchestrationOperateScope,
    params: {
      botId: { kind: "string" },
      replyToId: { kind: "string" },
      text: { kind: "string" },
      threadId: { kind: "string", optional: true },
    },
  },
  "bot.message.archive": {
    scope: AuthOrchestrationOperateScope,
    params: { botId: { kind: "string" }, messageId: { kind: "string" } },
  },
  "bot.approval.list": {
    scope: AuthOrchestrationReadScope,
    params: {
      status: { kind: "string", optional: true },
      botId: { kind: "string", optional: true },
    },
  },
  "bot.approval.submit": {
    scope: AuthOrchestrationOperateScope,
    params: {
      opType: { kind: "string" },
      target: { kind: "string" },
      botId: { kind: "string", optional: true },
      payload: { kind: "string", optional: true },
    },
  },
  "bot.approval.get": {
    scope: AuthOrchestrationReadScope,
    params: { id: { kind: "string" } },
  },
  "bot.approval.approve": {
    scope: AuthOrchestrationOperateScope,
    params: { id: { kind: "string" } },
  },
  "bot.approval.reject": {
    scope: AuthOrchestrationOperateScope,
    params: { id: { kind: "string" } },
  },
  "bot.approval.withdraw": {
    scope: AuthOrchestrationOperateScope,
    params: { id: { kind: "string" } },
  },
  "team.roles": {
    scope: AuthOrchestrationReadScope,
    params: { projectDir: { kind: "string" } },
  },
  "team.list": { scope: AuthOrchestrationReadScope, params: {} },
  "team.get": {
    scope: AuthOrchestrationReadScope,
    params: { teamId: { kind: "string" } },
  },
  "team.form": {
    scope: AuthOrchestrationOperateScope,
    params: {
      callerKind: { kind: "string" },
      callerId: { kind: "string" },
      projectDir: { kind: "string" },
      members: { kind: "objectArray" },
      tasks: { kind: "objectArray", optional: true },
    },
  },
  "team.updateTask": {
    scope: AuthOrchestrationOperateScope,
    params: { teamId: { kind: "string" }, taskId: { kind: "string" }, status: { kind: "string" } },
  },
  "team.receipt": {
    scope: AuthOrchestrationOperateScope,
    params: {
      teamId: { kind: "string" },
      memberId: { kind: "string" },
      outcome: { kind: "string" },
      summary: { kind: "string" },
      artifacts: { kind: "stringArray", optional: true },
    },
  },
  "team.escalate": {
    scope: AuthOrchestrationOperateScope,
    params: { teamId: { kind: "string" }, reason: { kind: "string" }, detail: { kind: "string" } },
  },
  "team.finish": {
    scope: AuthOrchestrationOperateScope,
    params: { teamId: { kind: "string" }, status: { kind: "string" } },
  },
  "team.scan": {
    scope: AuthOrchestrationOperateScope,
    params: {
      timeoutMs: { kind: "string", optional: true },
      graceMs: { kind: "string", optional: true },
    },
  },
};

function validateParams(
  entry: MethodEntry,
  params: Record<string, unknown>,
): string[] {
  const errors: string[] = [];
  for (const [key, spec] of Object.entries(entry.params)) {
    const value = params[key];
    if (value === undefined) {
      if (!spec.optional) errors.push(`${key} is required`);
      continue;
    }
    if (spec.kind === "boolean" && typeof value !== "boolean") {
      errors.push(`${key} must be a boolean`);
    } else if (spec.kind === "string" && typeof value !== "string") {
      errors.push(`${key} must be a string`);
    } else if (
      spec.kind === "stringNull" &&
      value !== null &&
      typeof value !== "string"
    ) {
      errors.push(`${key} must be a string or null`);
    } else if (
      spec.kind === "stringArray" &&
      (!Array.isArray(value) || value.some((item) => typeof item !== "string"))
    ) {
      errors.push(`${key} must be an array of strings`);
    } else if (
      spec.kind === "objectArray" &&
      (!Array.isArray(value) ||
        value.some((entry) => typeof entry !== "object" || entry === null || Array.isArray(entry)))
    ) {
      errors.push(`${key} must be an array of objects`);
    }
  }
  return errors;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asStringOrNull(value: unknown): string | null {
  return value === null ? null : typeof value === "string" ? value : null;
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asStringArray(value: unknown): ReadonlyArray<string> {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function asObjectArray(value: unknown): ReadonlyArray<Record<string, unknown>> {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is Record<string, unknown> =>
      typeof entry === "object" && entry !== null && !Array.isArray(entry),
  );
}

function parseOptionalMs(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new TeamValidationError("timeoutMs/graceMs must be a string");
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new TeamValidationError("timeoutMs/graceMs must be a non-negative number");
  }
  return parsed;
}

function toBridgeStoredEvent(stored: {
  readonly sequence: number;
  readonly event: {
    readonly type: string;
    readonly threadId?: string;
    readonly payload?: { status?: string; runId?: string; output?: unknown };
  };
}): BridgeStoredEvent {
  return { sequence: stored.sequence, event: stored.event };
}

/**
 * 经核心公开面构造桥接：把真实 `OrchestratorV2.dispatch` / `streamStoredEvents`
 * 适配成扩展层 `BotCoreBridge` 形状；核心类型不泄漏进 packages/ext。
 */
function buildCoreBridge(orchestrator: OrchestratorV2Shape): BotCoreBridge {
  return createOrchestratorBridge({
    dispatcher: {
      dispatch: (input) =>
        Effect.runPromise(
          orchestrator.dispatch({
            type: "message.dispatch",
            commandId: input.commandId as CommandId,
            threadId: input.threadId as ThreadId,
            messageId: input.messageId as MessageId,
            text: input.text,
            attachments: [],
            createdBy: "agent",
            creationSource: "server",
            dispatchMode: { type: "start_immediately" },
          }),
        ).then((result) => ({ sequence: result.sequence })),
    },
    eventSource: {
      subscribe: async (threadId, onEvent) => {
        // OrchestratorV2.streamStoredEvents 内部即 EventSink.stream()；生产层只导出 OrchestratorV2，
        // 不导出 EventSinkV2 标签。该流会重放历史事件，先记录当前序列作为基线，只投递新事件，
        // 避免上一轮 run 的终态被误当成此次唤醒的回执。
        const baseline = await Effect.runPromise(
          orchestrator.getThreadEventSequence(threadId as ThreadId),
        );
        const fiber = Effect.runFork(
          orchestrator.streamStoredEvents.pipe(
            Stream.filter(
              (stored) => stored.event.threadId === threadId && stored.sequence > baseline,
            ),
            Stream.runForEach((stored) =>
              Effect.sync(() => onEvent(toBridgeStoredEvent(stored))),
            ),
          ),
        );
        return () => {
          fiber.interruptUnsafe();
        };
      },
    },
    readRunReplyText: async (threadId, runId) => {
      try {
        const projection = await Effect.runPromise(
          orchestrator.getThreadProjection(threadId as ThreadId),
        );
        const assistant = projection.messages
          .filter(
            (message) =>
              message.role === "assistant" &&
              !message.streaming &&
              (runId === null || message.runId === runId),
          )
          .at(-1);
        const text = assistant?.text.trim() ?? "";
        return text.length > 0 ? text : undefined;
      } catch (error) {
        console.error("bot receipt projection read failed", error);
        return undefined;
      }
    },
  });
}

/** 上下文缺核心服务时返回 undefined；调用方必须按核心不可用报错，不得落盘冒充唤醒。 */
function resolveCoreBridge(context: Context.Context<never>): BotCoreBridge | undefined {
  const orchestrator = Context.getOption(context, Orchestrator.OrchestratorV2);
  if (orchestrator._tag === "None") return undefined;
  return buildCoreBridge(orchestrator.value);
}

export async function callService(
  method: string,
  stateDir: string,
  params: Record<string, unknown>,
  bridge: BotCoreBridge | undefined,
  teamExecutor?: TeamExecutor,
): Promise<unknown> {
  switch (method) {
    case "worktree.list":
      return { worktrees: listWorktrees(stateDir) };
    case "worktree.get":
      return getWorktree(stateDir, asString(params.path));
    case "worktree.create": {
      const projectId = asOptionalString(params.projectId);
      const parentId = asOptionalString(params.parentId);
      const owner = asOptionalString(params.owner);
      return createWorktree(stateDir, {
        path: asString(params.path),
        ...(params.label !== undefined ? { label: asString(params.label) } : {}),
        ...(projectId !== undefined ? { projectId } : {}),
        ...(parentId !== undefined ? { parentId } : {}),
        ...(owner !== undefined ? { owner } : {}),
      });
    }
    case "worktree.update":
      return updateWorktree(stateDir, asString(params.path), {
        ...(params.label !== undefined ? { label: asString(params.label) } : {}),
        ...(params.projectId !== undefined
          ? { projectId: asStringOrNull(params.projectId) }
          : {}),
        ...(params.parentId !== undefined
          ? { parentId: asStringOrNull(params.parentId) }
          : {}),
        ...(params.owner !== undefined
          ? { owner: asStringOrNull(params.owner) }
          : {}),
      });
    case "worktree.protect":
      return setWorktreeProtected(
        stateDir,
        asString(params.path),
        params.protected === true,
      );
    case "worktree.remove":
      removeWorktree(stateDir, asString(params.path));
      return { removed: true };
    case "bot.list":
      return { bots: listBots(stateDir) };
    case "bot.get":
      return getBotById(stateDir, asString(params.botId));
    case "bot.create":
      return createBot(stateDir, {
        name: asString(params.name),
        ...(params.role !== undefined ? { role: asString(params.role) } : {}),
        ...(params.model !== undefined ? { model: asString(params.model) } : {}),
        ...(params.tools !== undefined ? { tools: asStringArray(params.tools) } : {}),
      });
    case "bot.update":
      return updateBotById(stateDir, asString(params.botId), {
        ...(params.name !== undefined ? { name: asString(params.name) } : {}),
        ...(params.role !== undefined ? { role: asStringOrNull(params.role) } : {}),
        ...(params.model !== undefined ? { model: asStringOrNull(params.model) } : {}),
        ...(params.tools !== undefined ? { tools: asStringArray(params.tools) } : {}),
      });
    case "bot.remove":
      removeBot(stateDir, asString(params.botId));
      return { removed: true };
    case "bot.memory.list":
      return { notes: listBotMemory(stateDir, asString(params.botId)) };
    case "bot.memory.add":
      return { note: rememberBot(stateDir, asString(params.botId), asString(params.text)) };
    case "bot.message.list":
      return {
        messages: listBotMessageRecords(
          stateDir,
          asString(params.botId),
          asOptionalString(params.status) as BotMessageStatus | undefined,
        ),
      };
    case "bot.message.dispatch":
      return dispatchToBot(stateDir, asString(params.botId), {
        text: asString(params.text),
        ...(params.threadId !== undefined ? { threadId: asString(params.threadId) } : {}),
      });
    case "bot.message.wake": {
      const botId = asString(params.botId);
      const messageId = asString(params.messageId);
      const wakeable = getWakeableMessage(stateDir, botId, messageId);
      if (bridge === undefined) {
        throw new BridgeCoreUnavailableError(
          "core orchestrator is not available in this runtime",
        );
      }
      const threadId = wakeable.threadId;
      let unsubscribe: (() => void) | undefined;
      let settled = false;
      let wakeFailed = false;
      let releaseWaking: (() => void) | undefined;
      const wakingGate = new Promise<void>((resolve) => {
        releaseWaking = resolve;
      });
      if (threadId !== null) {
        // 订阅必须在派发之前就位，否则运行很快结束时会漏掉终态事件。
        try {
          unsubscribe = await bridge.subscribeRunReceipts(threadId, (receipt) => {
            if (settled || wakeFailed) return;
            settled = true;
            void (async () => {
              // 回执可能早于 markWaking 到达；等信箱状态落定为 waking 后再写回复。
              await wakingGate;
              try {
                if (wakeFailed) return;
                const text =
                  (await bridge.readRunReplyText?.(threadId, receipt.runId)) ??
                  String(receipt.output ?? receipt.status);
                recordBridgeReply(stateDir, botId, messageId, text, threadId);
              } catch (error) {
                console.error("bot receipt write-back failed", error);
              } finally {
                unsubscribe?.();
              }
            })();
          });
        } catch (error) {
          console.error("bot receipt subscription failed", error);
        }
      }
      try {
        const result = await wakeViaBridge(stateDir, botId, messageId, bridge);
        releaseWaking?.();
        return result;
      } catch (error) {
        wakeFailed = true;
        settled = true;
        releaseWaking?.();
        unsubscribe?.();
        throw error;
      }
    }
    case "bot.message.reply":
      return replyToBot(stateDir, asString(params.botId), {
        replyToId: asString(params.replyToId),
        text: asString(params.text),
        ...(params.threadId !== undefined ? { threadId: asString(params.threadId) } : {}),
      });
    case "bot.message.archive":
      return archiveMessage(stateDir, asString(params.botId), asString(params.messageId));
    case "bot.approval.list":
      return {
        approvals: listApprovalRecords(stateDir, {
          ...(params.status !== undefined
            ? { status: asString(params.status) as ApprovalStatus }
            : {}),
          ...(params.botId !== undefined ? { botId: asString(params.botId) } : {}),
        }),
      };
    case "bot.approval.submit":
      return submitApproval(stateDir, {
        opType: asString(params.opType),
        target: asString(params.target),
        ...(params.botId !== undefined ? { botId: asString(params.botId) } : {}),
        ...(params.payload !== undefined ? { payload: asString(params.payload) } : {}),
      });
    case "bot.approval.get":
      return getApprovalById(stateDir, asString(params.id));
    case "bot.approval.approve":
      return approveApproval(stateDir, asString(params.id));
    case "bot.approval.reject":
      return rejectApproval(stateDir, asString(params.id));
    case "bot.approval.withdraw":
      return withdrawApproval(stateDir, asString(params.id));
    case "team.roles":
      return listRoles(asString(params.projectDir));
    case "team.list":
      return { teams: listTeams(stateDir) };
    case "team.get":
      return getTeam(stateDir, asString(params.teamId));
    case "team.form": {
      const members = asObjectArray(params.members).map((member) => ({
        roleName: asString(member.roleName),
        ...(member.kind !== undefined ? { kind: asString(member.kind) } : {}),
        ...(member.botId !== undefined ? { botId: asStringOrNull(member.botId) } : {}),
      }));
      const tasks = asObjectArray(params.tasks).map((task) => ({
        title: asString(task.title),
        ...(task.description !== undefined ? { description: asString(task.description) } : {}),
        ...(task.roleName !== undefined ? { roleName: asString(task.roleName) } : {}),
      }));
      return formTeam(
        stateDir,
        {
          callerKind: asString(params.callerKind),
          callerId: asString(params.callerId),
          projectDir: asString(params.projectDir),
          members,
          ...(params.tasks !== undefined ? { tasks } : {}),
        },
        teamExecutor,
      );
    }
    case "team.updateTask":
      return updateTaskStatus(
        stateDir,
        asString(params.teamId),
        asString(params.taskId),
        asString(params.status),
      );
    case "team.receipt":
      return submitReceipt(stateDir, asString(params.teamId), asString(params.memberId), {
        outcome: asString(params.outcome),
        summary: asString(params.summary),
        ...(params.artifacts !== undefined
          ? { artifacts: params.artifacts as ReadonlyArray<string> }
          : {}),
      });
    case "team.escalate":
      return escalateTeam(
        stateDir,
        asString(params.teamId),
        asString(params.reason),
        asString(params.detail),
      );
    case "team.finish":
      return finishTeam(stateDir, asString(params.teamId), asString(params.status));
    case "team.scan": {
      const timeoutMs = parseOptionalMs(params.timeoutMs);
      const graceMs = parseOptionalMs(params.graceMs);
      collectWorkerReceipts(stateDir);
      return scanTeamTimeouts(stateDir, new Date().toISOString(), { timeoutMs, graceMs });
    }
  }
}

function errorResponse(
  status: number,
  code: string,
  message: string,
): HttpServerResponse.Response {
  return HttpServerResponse.jsonUnsafe({ ok: false, error: { code, message } }, { status });
}

function mapServiceError(error: unknown): HttpServerResponse.Response {
  if (error instanceof WorktreeNotFoundError) {
    return errorResponse(404, "worktree_not_found", error.message);
  }
  if (error instanceof WorktreeValidationError) {
    return errorResponse(400, "invalid_request", error.message);
  }
  if (error instanceof BotNotFoundError) {
    return errorResponse(404, "bot_not_found", error.message);
  }
  if (error instanceof BotMessageNotFoundError) {
    return errorResponse(404, "bot_message_not_found", error.message);
  }
  if (error instanceof ApprovalNotFoundError) {
    return errorResponse(404, "approval_not_found", error.message);
  }
  if (error instanceof BotValidationError || error instanceof ApprovalInvalidStateError) {
    return errorResponse(400, "invalid_request", error.message);
  }
  if (error instanceof BridgeThreadRequiredError) {
    return errorResponse(400, "invalid_request", error.message);
  }
  if (error instanceof BridgeCoreUnavailableError) {
    return errorResponse(503, "bridge_unavailable", error.message);
  }
  if (error instanceof BridgeDispatchError) {
    return errorResponse(502, "bridge_dispatch_failed", error.message);
  }
  if (error instanceof TeamNotFoundError) {
    return errorResponse(404, "team_not_found", error.message);
  }
  if (error instanceof TeamRoleNotFoundError) {
    return errorResponse(404, "team_role_not_found", error.message);
  }
  if (error instanceof TeamValidationError || error instanceof TeamRoleValidationError) {
    return errorResponse(400, "invalid_request", error.message);
  }
  if (error instanceof TeamExecutorError) {
    return errorResponse(500, "team_executor_error", error.message);
  }
  return errorResponse(500, "internal_error", "unexpected error");
}

type AuthOutcome =
  | { readonly ok: true; readonly session: EnvironmentAuth.AuthenticatedSession }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string };

const rpcHandler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const config = yield* ServerConfig.ServerConfig;

  const authed: AuthOutcome = yield* auth.authenticateHttpRequest(request).pipe(
    Effect.map((session) => ({ ok: true as const, session })),
    Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, () =>
      Effect.succeed({
        ok: false as const,
        status: 401,
        code: "unauthenticated",
        message: "invalid or missing credentials",
      }),
    ),
    Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, () =>
      Effect.succeed({
        ok: false as const,
        status: 500,
        code: "internal_error",
        message: "authentication failed",
      }),
    ),
    Effect.catch((error) =>
      Effect.succeed({
        ok: false as const,
        status: 500,
        code: "internal_error",
        message: "unexpected authentication failure",
      }),
    ),
  );
  if (!authed.ok) return errorResponse(authed.status, authed.code, authed.message);

  const body = yield* request.json.pipe(
    Effect.catch((error) => {
      const reason = (error as { reason?: { _tag?: string; reason?: string } }).reason;
      if (reason?._tag === "RequestParseError" && reason.reason === "BodyTooLarge") {
        return Effect.fail(error);
      }
      return Effect.succeed(null);
    }),
  );
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse(400, "invalid_request", "request body must be a JSON object");
  }
  const bodyRecord = body as Record<string, unknown>;
  const method = bodyRecord.method;
  if (typeof method !== "string" || method.length === 0) {
    return errorResponse(400, "invalid_request", "method must be a non-empty string");
  }
  const entry = METHOD_TABLE[method];
  if (entry === undefined) {
    return errorResponse(404, "unknown_method", `unknown method: ${method}`);
  }
  if (!authed.session.scopes.includes(entry.scope)) {
    return errorResponse(403, "insufficient_scope", `scope required for ${method}`);
  }

  const params = bodyRecord.params;
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    return errorResponse(400, "invalid_request", "params must be a JSON object");
  }
  const paramsRecord = params as Record<string, unknown>;
  const paramErrors = validateParams(entry, paramsRecord);
  if (paramErrors.length > 0) {
    return errorResponse(400, "invalid_request", paramErrors.join("; "));
  }

  const stateDir = config.stateDir;
  const coreContext = yield* Effect.context<never>();
  const bridge = resolveCoreBridge(coreContext);
  const teamExecutor = createCoreTeamExecutor({ stateDir, context: coreContext });
  const settled = yield* Effect.promise(() =>
    callService(method, stateDir, paramsRecord, bridge, teamExecutor).then(
      (value) => ({ ok: true as const, value }),
      (error) => ({ ok: false as const, error }),
    ),
  );
  if (!settled.ok) {
    return mapServiceError(settled.error);
  }
  const result = settled.value;
  return HttpServerResponse.jsonUnsafe({ ok: true, result }, { status: 200 });
});

const TEAM_SCAN_INTERVAL_ENV = "T3_TEAM_SCAN_INTERVAL_MS";
const DEFAULT_TEAM_SCAN_INTERVAL_MS = 60_000;

function resolveTeamScanIntervalMs(): number {
  const raw = process.env[TEAM_SCAN_INTERVAL_ENV];
  if (raw === undefined || raw.trim() === "") return DEFAULT_TEAM_SCAN_INTERVAL_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TEAM_SCAN_INTERVAL_MS;
}

/**
 * 周期扫描挂接：与 ext 路由层同生命周期。layer 释放 / 作用域结束时 stop，
 * 不让真实 setInterval 挂住进程；间隔可经环境变量注入（测试传短间隔），默认 60s。
 */
const teamScanLoopLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        startTeamScanLoop({
          stateDir: config.stateDir,
          intervalMs: resolveTeamScanIntervalMs(),
          onError: (error) => {
            void Effect.runPromise(
              Effect.logWarning("team scan loop iteration failed", { error }),
            );
          },
        }),
      ),
      (handle) => Effect.sync(() => handle.stop()),
    );
  }),
);

export const extRpcRouteLayer = HttpRouter.add(
  "POST",
  "/ext/rpc",
  rpcHandler,
).pipe(
  Layer.provide(ServerHttp.layerApiBodyLimit),
  Layer.merge(teamScanLoopLayer),
);

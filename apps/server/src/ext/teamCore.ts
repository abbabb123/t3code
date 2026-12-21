/**
 * ext-host · team-core：把编队成员派发到核心真实线程（ThreadLaunchService → 核心 run）。
 *
 * 边界：
 * - 只在核心服务齐全的 serve 进程内装配（EXT RPC 上下文）；
 * - 成员派活分配确定性 threadId 并同步返回 externalRef，核心线程在后台启动并等待终态；
 * - 终态后写 `ext/team-receipts/<memberId>.json`，由既有扫描链路 `collectWorkerReceipts`
 *   收编为成员回执 / 任务完成；失败同样落失败回执，不冒充成功。
 */
import {
  CommandId,
  MessageId,
  ProviderInstanceId,
  ThreadId,
  type ModelSelection,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { TeamDispatchInput, TeamExecutor } from "../../../../packages/ext/src/service/team.ts";
import {
  receiptPathFor,
  writeWorkerReceipt,
} from "../../../../packages/ext/src/service/teamWorker.ts";

const DEFAULT_WAIT_TIMEOUT_MS = 10 * 60_000;

export interface CoreTeamExecutorOptions {
  readonly stateDir: string;
  readonly context: Context.Context<never>;
  readonly timeoutMs?: number;
}

function failureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return String(error);
}

function writeFailureReceipt(
  receiptPath: string,
  error: unknown,
): void {
  try {
    writeWorkerReceipt(receiptPath, {
      outcome: "failure",
      summary: failureMessage(error).slice(0, 1_000),
      artifacts: [],
      reportedAt: new Date().toISOString(),
    });
  } catch (writeError) {
    console.error("team core receipt write failed", writeError);
  }
}

/**
 * 装配核心线程执行器；缺少任一核心服务时返回 undefined（ext-only 测试 / CLI 保持原行为）。
 */
export function createCoreTeamExecutor(
  options: CoreTeamExecutorOptions,
): TeamExecutor | undefined {
  const { stateDir, context } = options;
  const projects = Context.getOption(context, ProjectService.ProjectService);
  const launches = Context.getOption(context, ThreadLaunch.ThreadLaunchService);
  const threads = Context.getOption(context, ThreadManagement.ThreadManagementService);
  const providers = Context.getOption(context, ProviderRegistry.ProviderRegistry);
  const settings = Context.getOption(context, ServerSettings.ServerSettingsService);
  const orchestrator = Context.getOption(context, Orchestrator.OrchestratorV2);
  if (
    projects._tag === "None" ||
    launches._tag === "None" ||
    threads._tag === "None" ||
    providers._tag === "None" ||
    settings._tag === "None" ||
    orchestrator._tag === "None"
  ) {
    return undefined;
  }
  const projectService = projects.value;
  const launchService = launches.value;
  const threadService = threads.value;
  const providerRegistry = providers.value;
  const settingsService = settings.value;
  const orchestratorService = orchestrator.value;
  const timeoutMs = options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;

  const launchMember = (input: TeamDispatchInput, threadId: ThreadId, commandId: CommandId, messageId: MessageId, receiptPath: string) =>
    Effect.gen(function* () {
      const projectDir = input.projectDir ?? "";
      const found = yield* projectService.getByWorkspaceRoot(projectDir);
      if (Option.isNone(found)) {
        return yield* Effect.fail(new Error(`no registered project at ${projectDir}`));
      }
      const project = found.value;
      const current = yield* settingsService.getSettings;
      const defaults = resolveProjectSettings(current, project.id, project).settings;
      const providerList = yield* providerRegistry.getProviders;
      let modelSelection: ModelSelection | undefined;
      if (input.model !== null) {
        // 角色文件里的 model 是模型 slug：优先匹配已注册 provider 广告的模型。
        const matched = providerList.find((provider) =>
          provider.models.some(
            (model) => model.slug === input.model || model.aliases?.includes(input.model ?? ""),
          ),
        );
        if (matched !== undefined) {
          modelSelection = {
            instanceId: ProviderInstanceId.make(matched.instanceId),
            model: input.model,
          };
        }
      }
      modelSelection ??=
        resolveNewThreadModelSelection({
          defaultSelection: defaults.defaultModelSelection,
          fallbackSelection: defaults.fallbackModelSelection,
          providers: providerList,
          settings: defaults,
          projectId: project.id,
          now: DateTime.toEpochMillis(yield* DateTime.now),
        }).selection ?? undefined;
      if (modelSelection === undefined) {
        return yield* Effect.fail(
          new Error(`project ${project.id} has no default model for team member ${input.roleName}`),
        );
      }
      const launched = yield* launchService.launch({
        commandId,
        threadId,
        projectId: project.id,
        title: `team · ${input.roleName}`,
        titleRenamed: true,
        modelSelection,
        runtimeMode: defaults.defaultRuntimeMode,
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        initialMessage: { messageId, text: input.prompt, attachments: [] },
        createdBy: "system",
        creationSource: "server",
      });
      const run = launched.projection.runs.find(
        (candidate) => candidate.userMessageId === messageId,
      );
      if (run === undefined) {
        return yield* Effect.fail(new Error(`thread ${threadId} started without a turn`));
      }
      const waited = yield* threadService.waitForThread({
        projectId: project.id,
        threadId,
        runId: run.id,
        timeoutMs,
      });
      if (waited.timedOut || waited.run === null) {
        return yield* Effect.fail(new Error(`team member ${input.roleName} timed out waiting for run`));
      }
      const finalRun = waited.run;
      let summary = "";
      if (finalRun.status === "completed") {
        const projection = yield* orchestratorService.getThreadProjection(threadId).pipe(Effect.option);
        if (Option.isSome(projection)) {
          const assistant = projection.value.messages
            .filter(
              (message) =>
                message.role === "assistant" &&
                !message.streaming &&
                message.runId === run.id,
            )
            .at(-1);
          summary = assistant?.text.trim() ?? "";
        }
        writeWorkerReceipt(receiptPath, {
          outcome: "success",
          summary: summary.length > 0 ? summary.slice(0, 2_000) : "thread run completed with no assistant text",
          artifacts: [],
          reportedAt: new Date().toISOString(),
        });
      } else {
        writeWorkerReceipt(receiptPath, {
          outcome: "failure",
          summary: `run ${finalRun.id} ended ${finalRun.status}`,
          artifacts: [],
          reportedAt: new Date().toISOString(),
        });
      }
    });

  return {
    dispatch(input: TeamDispatchInput): { readonly externalRef: string | null } {
      const threadId = ThreadId.make(`thread:team:${input.memberId}`);
      const commandId = CommandId.make(`command:team:${input.memberId}:launch`);
      const messageId = MessageId.make(`message:team:${input.memberId}:prompt`);
      const receiptPath = receiptPathFor(stateDir, input.memberId);
      const program = launchMember(input, threadId, commandId, messageId, receiptPath).pipe(
        Effect.catch((error) => Effect.sync(() => writeFailureReceipt(receiptPath, error))),
      );
      void Effect.runPromise(program).catch((error) => writeFailureReceipt(receiptPath, error));
      return { externalRef: threadId };
    },
  };
}
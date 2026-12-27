/**
 * ext-host · team flow host：把固定流程（Workflows）适配成扩展层薄宿主。
 *
 * 边界：
 * - 只在核心服务齐全的 serve 进程内装配（EXT RPC 上下文）；
 * - 不复制状态、不建成员/任务表，只经 `prepareTeamFlowStart` / `recordTeamFlowRun`
 *   落一张 `runId → 记录` 薄索引，详情一律回读核心 Workflows；
 * - 核心 Workflows 服务缺失 / 关闭 / 未注册 / 启动失败，分别映射成扩展层错误类。
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import type { WorkflowQuestion } from "@t3tools/contracts";
import * as Workflows from "../workflows/Workflows.ts";
import {
  TeamFlowDisabledError,
  TeamFlowNotFoundError,
  TeamFlowNotRegisteredError,
  TeamFlowStartError,
  getTeamFlowRecord,
  listTeamFlowRecords,
  prepareTeamFlowStart,
  recordTeamFlowRun,
  type TeamFlowFormInput,
} from "../../../../packages/ext/src/service/team.ts";
import {
  projectTeamFlowView,
  summarizeTeamFlow,
  type TeamFlowQuestion,
  type TeamFlowRunDetail,
  type TeamFlowStep,
  type TeamFlowSummary,
  type TeamFlowView,
} from "../../../../packages/ext/src/domain/team.ts";

export interface TeamFlowHostOptions {
  readonly stateDir: string;
  readonly context: Context.Context<never>;
}

export interface TeamFlowHost {
  readonly form: (input: TeamFlowFormInput) => Promise<TeamFlowView>;
  readonly get: (id: string) => Promise<TeamFlowView>;
  readonly list: () => Promise<ReadonlyArray<TeamFlowSummary>>;
}

function failureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return String(error);
}

function isOffError(error: unknown): boolean {
  return error instanceof Workflows.WorkflowInputError && error.problem === Workflows.OFF;
}

function isNotRegisteredError(error: unknown): boolean {
  if (error instanceof Workflows.WorkflowNotRegisteredError) return true;
  return (
    error instanceof Workflows.WorkflowInputError &&
    failureMessage(error).includes("defines no workflows yet")
  );
}

function mapStartError(error: unknown): never {
  if (isOffError(error)) {
    throw new TeamFlowDisabledError(failureMessage(error));
  }
  if (isNotRegisteredError(error)) {
    throw new TeamFlowNotRegisteredError(
      `team workflow is not registered on this server: ${failureMessage(error)}. Place fork/workflows/team-feature-dev.ts in the server workflows directory.`,
    );
  }
  throw new TeamFlowStartError(failureMessage(error));
}

function mapQuestionRequest(request: unknown): Pick<TeamFlowQuestion, "title" | "choices"> {
  if (typeof request !== "object" || request === null || Array.isArray(request)) {
    return { title: null, choices: [] };
  }
  const record = request as Record<string, unknown>;
  const title = typeof record.title === "string" ? record.title : null;
  const choices =
    Array.isArray(record.choices) && record.choices.every((choice) => typeof choice === "string")
      ? (record.choices as ReadonlyArray<string>)
      : [];
  return { title, choices };
}

interface HostRun {
  readonly status: string;
  readonly title: string;
  readonly detail: string | null;
  readonly result: unknown;
  readonly startedAt: string;
  readonly endedAt: string | null;
}

type HostStep = {
  readonly name: string;
  readonly kind: string;
  readonly status: string;
  readonly attempts: number;
  readonly detail: string | null;
  readonly threadId: string | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
};

function toRunDetail(
  run: HostRun,
  steps: ReadonlyArray<HostStep>,
  questions: ReadonlyArray<WorkflowQuestion>,
): TeamFlowRunDetail {
  const mappedSteps: ReadonlyArray<TeamFlowStep> = steps.map((step) => ({
    name: step.name,
    kind: step.kind,
    status: step.status,
    attempts: step.attempts,
    detail: step.detail,
    threadId: step.threadId,
    startedAt: step.startedAt,
    endedAt: step.endedAt,
  }));
  const mappedQuestions: ReadonlyArray<TeamFlowQuestion> = questions.map((question) => {
    const { title, choices } = mapQuestionRequest(question.request);
    return {
      name: question.name,
      title,
      kind: question.kind ?? null,
      choices,
      askedAt: question.askedAt,
    };
  });
  return {
    status: run.status,
    title: run.title,
    detail: run.detail,
    result: run.result,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    steps: mappedSteps,
    questions: mappedQuestions,
  };
}

function summaryDetail(run: HostRun): TeamFlowRunDetail {
  return {
    status: run.status,
    title: run.title,
    detail: run.detail,
    result: run.result,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    steps: [],
    questions: [],
  };
}

/**
 * 装配固定流程宿主；核心 Workflows 服务缺失时返回 undefined，调用方必须按
 * “核心不可用”报错，不得落盘冒充启动。
 */
export function createTeamFlowHost(options: TeamFlowHostOptions): TeamFlowHost | undefined {
  const workflows = Context.getOption(options.context, Workflows.Workflows);
  if (workflows._tag === "None") return undefined;
  const service = workflows.value;

  // 关闭态不能靠 `service === Workflows.off` 判定：运行时层注入的是动态代理，每次调用转发到
  // 当前生效的服务（开 → 引擎，关 → Workflows.off），恒等比较永远为 false。改为行为探测：
  // `questions` 在 off 下以 WorkflowInputError(OFF) 拒绝，开时正常返回；同时保留对直接注入
  // `Workflows.off` 的同一路径（它同样拒绝）。
  const offDisable = (error: unknown): never => {
    if (isOffError(error)) throw new TeamFlowDisabledError(Workflows.OFF);
    throw error;
  };

  const ensureEnabled = (): Promise<void> =>
    Effect.runPromise(service.questions).then(() => undefined, offDisable);

  const form: TeamFlowHost["form"] = async (input) => {
    await ensureEnabled();
    const prepared = prepareTeamFlowStart(input);
    const started = await Effect.runPromise(
      service.start(prepared.workflow, prepared.payload, {
        idempotencyKey: prepared.idempotencyKey,
      }),
    ).catch((error) => mapStartError(error));
    const record = recordTeamFlowRun(options.stateDir, prepared, started.runId);
    const detail = await Effect.runPromise(service.get(started.runId)).catch((error) => {
      if (isOffError(error)) throw new TeamFlowDisabledError(Workflows.OFF);
      if (error instanceof Workflows.WorkflowRunNotFoundError) {
        throw new TeamFlowNotFoundError(`team flow run ${started.runId} was not found`);
      }
      throw error;
    });
    return projectTeamFlowView(record, toRunDetail(detail.run, detail.steps, detail.questions));
  };

  const get: TeamFlowHost["get"] = async (id) => {
    await ensureEnabled();
    const record = getTeamFlowRecord(options.stateDir, id);
    if (record === undefined) {
      throw new TeamFlowNotFoundError(`team flow ${id} was not found`);
    }
    const detail = await Effect.runPromise(service.get(record.runId)).catch((error) => {
      if (isOffError(error)) throw new TeamFlowDisabledError(Workflows.OFF);
      if (error instanceof Workflows.WorkflowRunNotFoundError) {
        throw new TeamFlowNotFoundError(`team flow ${record.runId} was not found`);
      }
      throw error;
    });
    return projectTeamFlowView(record, toRunDetail(detail.run, detail.steps, detail.questions));
  };

  const list: TeamFlowHost["list"] = async () => {
    await ensureEnabled();
    const records = listTeamFlowRecords(options.stateDir);
    const runs = await Effect.runPromise(service.list()).catch(offDisable);
    const questions = await Effect.runPromise(service.questions).catch(offDisable);
    const openByRun = new Map<string, number>();
    for (const question of questions) {
      openByRun.set(question.runId, (openByRun.get(question.runId) ?? 0) + 1);
    }
    return records.map((record) => {
      const run = runs.find((candidate) => candidate.runId === record.runId);
      const detail = run === undefined ? undefined : summaryDetail(run);
      return summarizeTeamFlow(record, detail, openByRun.get(record.runId) ?? 0);
    });
  };

  return { form, get, list };
}

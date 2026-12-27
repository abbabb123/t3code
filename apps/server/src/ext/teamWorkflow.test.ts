// team-feature-dev 真引擎测试：真 WorkflowEngine.layer + 真 WorkflowStore sqlite 临时库 + 迁移，
// 流程定义由 WorkflowRuntime.loadDefinitions 从产品脚本 fork/workflows/team-feature-dev.ts 真加载，
// WorkflowAgents 用进程内脚本化替身记录 start 入参、按序给出结果（测试替身，不是 mock 存储）。
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";

import WorkflowsMigration from "../persistence/Migrations/110_Workflows.ts";
import WorkflowSkippedRunsMigration from "../persistence/Migrations/113_WorkflowSkippedRuns.ts";
import WorkflowRunTagsMigration from "../persistence/Migrations/115_WorkflowRunTags.ts";
import WorkflowMailSenderMigration from "../persistence/Migrations/117_WorkflowMailSender.ts";
import WorkflowPoolsMigration from "../persistence/Migrations/118_WorkflowPools.ts";
import WorkflowRunSubjectMigration from "../persistence/Migrations/119_WorkflowRunSubject.ts";
import WorkflowOpenedRunReceiptsMigration from "../persistence/Migrations/122_WorkflowOpenedRunReceipts.ts";
import WorkflowRunTagIndexMigration from "../persistence/Migrations/123_WorkflowRunTagIndex.ts";
import WorkflowRunResultPreviewsMigration from "../persistence/Migrations/131_WorkflowRunResultPreviews.ts";

import { type AgentResult, WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import * as WorkflowEngine from "../workflows/WorkflowEngine.ts";
import * as WorkflowRuntime from "../workflows/WorkflowRuntime.ts";
import * as WorkflowStore from "../workflows/WorkflowStore.ts";
import * as Workflows from "../workflows/Workflows.ts";

/** 产品脚本（相对仓库根，loadDefinitions 内部解析为绝对路径）。 */
const SCRIPT_PATH = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../../../../fork/workflows/team-feature-dev.ts",
);
expect(NodeFS.existsSync(SCRIPT_PATH)).toBe(true);

type Started = Parameters<WorkflowAgents["Service"]["start"]>[0];

/** 脚本化替身：记录每次 start 的完整入参，按 turn 给出脚本化结果。 */
const fakeAgents = () => {
  const turns = new Map<
    string,
    { started: Deferred.Deferred<Started>; ended: Deferred.Deferred<AgentResult> }
  >();
  const starts: Started[] = [];
  let threads = 0;
  const turn = (key: string) => {
    const known = turns.get(key);
    if (known !== undefined) return known;
    const made = {
      started: Deferred.makeUnsafe<Started>(),
      ended: Deferred.makeUnsafe<AgentResult>(),
    };
    turns.set(key, made);
    return made;
  };
  return {
    starts,
    service: WorkflowAgents.of({
      start: (input) =>
        Effect.gen(function* () {
          starts.push(input);
          yield* Deferred.succeed(turn(input.key).started, input);
          return {
            threadId: input.thread ?? `thread-${++threads}`,
            turnId: input.key,
          };
        }),
      result: (started) => Deferred.await(turn(started.turnId).ended),
      interrupt: () => Effect.succeed("stopped" as const),
    }),
    started: (runId: string, step: string) =>
      Deferred.await(turn(`${runId}/${step}/0`).started),
    end: (runId: string, step: string, result: Partial<AgentResult>) =>
      Deferred.succeed(turn(`${runId}/${step}/0`).ended, {
        ending: "completed" as const,
        detail: "",
        reply: "",
        ...result,
      }),
  };
};

const harness = Effect.fnUntraced(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-team-workflow-" });
  const database = NodeSqliteClient.layer({ filename: path.join(directory, "state.sqlite") });
  yield* Effect.provide(
    Effect.andThen(WorkflowsMigration, WorkflowSkippedRunsMigration).pipe(
      Effect.andThen(WorkflowRunTagsMigration),
      Effect.andThen(WorkflowMailSenderMigration),
      Effect.andThen(WorkflowPoolsMigration),
      Effect.andThen(WorkflowRunSubjectMigration),
      Effect.andThen(WorkflowOpenedRunReceiptsMigration),
      Effect.andThen(WorkflowRunTagIndexMigration),
      Effect.andThen(WorkflowRunResultPreviewsMigration),
    ),
    database,
  );

  const definitions = yield* WorkflowRuntime.loadDefinitions(SCRIPT_PATH);
  expect(definitions.length).toEqual(1);
  expect(definitions[0].name).toEqual("team-feature-dev");
  expect(definitions[0].version).toEqual(1);

  const agents = fakeAgents();
  const engineLayer = WorkflowEngine.layer(definitions, WorkflowStore.layer).pipe(
    Layer.provide(Layer.succeed(WorkflowAgents, agents.service)),
    Layer.provide(database),
    Layer.provide(NodeCrypto.layer),
  );
  return { agents, engineLayer };
});

const boot = <A, E>(
  use: Effect.Effect<A, E, Workflows.Workflows["Service"]>,
  engineLayer: Layer.Layer<unknown, unknown, never>,
) =>
  Effect.gen(function* () {
    const clock = yield* Latch.make(true);
    yield* TestClock.adjust("1 second");
    return yield* Effect.raceFirst(
      Effect.scoped(Effect.provide(use, engineLayer)),
      Effect.forever(Effect.andThen(clock.await, TestClock.adjust("1 second"))),
    );
  });

const reviewModel = {
  instanceId: "provider-review",
  model: "review-model",
  options: [{ id: "reasoningEffort", value: "high" }],
};

const makePayload = (): Record<string, unknown> => ({
  teamId: "tm_00000001",
  projectDir: "/tmp/t3-team-project",
  task: "给列表加一个导出按钮",
  roles: {
    planner: {
      name: "策划",
      prompt: "先把任务拆成可执行的计划，给出规格。",
      tools: ["read", "grep"],
      runtimeMode: "auto",
      interactionMode: "default",
      model: null,
    },
    builder: {
      name: "开发",
      prompt: "按计划修改代码，完成后给实现总结。",
      tools: ["read", "edit", "grep"],
      runtimeMode: "auto-accept-edits",
      interactionMode: "default",
      model: null,
    },
    reviewer: {
      name: "评审",
      prompt: "只挑阻塞性问题，给出 blocking 数量与意见。",
      tools: ["read", "grep"],
      runtimeMode: "approval-required",
      interactionMode: "plan",
      model: reviewModel,
    },
  },
});

it.effect(
  "happy path：plan → implement → review(blocking 0) → 闸门继续 → completed {ok:true}",
  () =>
    Effect.gen(function* () {
      const { agents, engineLayer } = yield* harness();
      yield* boot(
        Effect.gen(function* () {
          const workflows = yield* Workflows.Workflows;
          const { runId } = yield* workflows.start(
            "team-feature-dev",
            makePayload(),
            { idempotencyKey: "happy" },
          );

          yield* agents.started(runId, "plan");
          yield* agents.end(runId, "plan", { output: { spec: "计划：加导出按钮" } });

          yield* agents.started(runId, "implement");
          yield* agents.end(runId, "implement", { output: { summary: "已实现导出按钮" } });

          yield* agents.started(runId, "review");
          yield* agents.end(runId, "review", { output: { blocking: 0, notes: "没有阻塞问题" } });

          const waiting = yield* workflows.waitFor(
            runId,
            (run) => run.status === "waiting" && run.detail === "release",
          );
          expect(waiting.status).toEqual("waiting");

          const detail = yield* workflows.get(runId);
          expect(detail.questions.length).toEqual(1);
          const gate = detail.questions[0];
          expect(gate.name).toEqual("release");
          expect(gate.kind).toEqual("team-gate");
          expect(gate.request.choices).toEqual(["继续", "暂停"]);

          yield* workflows.answer(runId, "release", { choice: "继续" });
          const done = yield* workflows.waitFor(
            runId,
            (run) => run.status === "completed",
          );
          expect(done.result).toEqual({ ok: true });

          expect(agents.starts.map((s) => s.origin.step)).toEqual([
            "plan",
            "implement",
            "review",
          ]);

          const planStart = agents.starts[0];
          expect(planStart.launch?.runtimeMode).toEqual("auto");
          expect(planStart.launch?.interactionMode).toEqual("default");
          expect(planStart.model).toBeUndefined();

          const builderStart = agents.starts[1];
          expect(builderStart.launch?.runtimeMode).toEqual("auto-accept-edits");
          expect(builderStart.launch?.interactionMode).toEqual("default");
          expect(builderStart.model).toBeUndefined();

          const reviewStart = agents.starts[2];
          expect(reviewStart.launch?.runtimeMode).toEqual("approval-required");
          expect(reviewStart.launch?.interactionMode).toEqual("plan");
          expect(reviewStart.model).toEqual(reviewModel);
        }),
        engineLayer,
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("blocking > 0：review 之后先跑 fix，fix 在闸门之前", () =>
  Effect.gen(function* () {
    const { agents, engineLayer } = yield* harness();
    yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const { runId } = yield* workflows.start(
          "team-feature-dev",
          makePayload(),
          { idempotencyKey: "blocking" },
        );

        yield* agents.started(runId, "plan");
        yield* agents.end(runId, "plan", { output: { spec: "计划：加导出按钮" } });

        yield* agents.started(runId, "implement");
        yield* agents.end(runId, "implement", { output: { summary: "第一版已实现" } });

        yield* agents.started(runId, "review");
        yield* agents.end(runId, "review", { output: { blocking: 1, notes: "阻塞：缺输入校验" } });

        yield* agents.started(runId, "fix");
        yield* agents.end(runId, "fix", { output: { summary: "已补上校验" } });

        const waiting = yield* workflows.waitFor(
          runId,
          (run) => run.status === "waiting" && run.detail === "release",
        );
        expect(waiting.status).toEqual("waiting");
        expect(agents.starts.map((s) => s.origin.step)).toEqual([
          "plan",
          "implement",
          "review",
          "fix",
        ]);

        yield* workflows.answer(runId, "release", { choice: "继续" });
        const done = yield* workflows.waitFor(
          runId,
          (run) => run.status === "completed",
        );
        expect(done.result).toEqual({ ok: true });
      }),
      engineLayer,
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("闸门选「暂停」：run 终止为 stopped，detail 含人工闸门暂停", () =>
  Effect.gen(function* () {
    const { agents, engineLayer } = yield* harness();
    yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const { runId } = yield* workflows.start(
          "team-feature-dev",
          makePayload(),
          { idempotencyKey: "pause" },
        );

        yield* agents.started(runId, "plan");
        yield* agents.end(runId, "plan", { output: { spec: "计划：加导出按钮" } });

        yield* agents.started(runId, "implement");
        yield* agents.end(runId, "implement", { output: { summary: "已实现" } });

        yield* agents.started(runId, "review");
        yield* agents.end(runId, "review", { output: { blocking: 0, notes: "可以" } });

        yield* workflows.waitFor(
          runId,
          (run) => run.status === "waiting" && run.detail === "release",
        );
        yield* workflows.answer(runId, "release", { choice: "暂停" });

        const stopped = yield* workflows.waitFor(
          runId,
          (run) => run.status === "stopped",
        );
        expect(stopped.status).toEqual("stopped");
        expect(stopped.detail).toEqual("人工闸门暂停");
      }),
      engineLayer,
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("payload 缺 runtimeMode：start 失败，不产生 run", () =>
  Effect.gen(function* () {
    const { agents, engineLayer } = yield* harness();
    yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const bad = makePayload();
        delete (bad.roles.planner as Record<string, unknown>).runtimeMode;

        const failed = yield* workflows
          .start("team-feature-dev", bad, { idempotencyKey: "bad" })
          .pipe(Effect.flip);
        expect(failed._tag).toEqual("WorkflowInputError");

        expect((yield* workflows.list()).length).toEqual(0);
        expect(agents.starts.length).toEqual(0);
      }),
      engineLayer,
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("角色 model 为 null：agent start 收到 model undefined（不传默认模型参数）", () =>
  Effect.gen(function* () {
    const { agents, engineLayer } = yield* harness();
    yield* boot(
      Effect.gen(function* () {
        const workflows = yield* Workflows.Workflows;
        const payload = makePayload();
        (payload.roles as Record<string, { model: unknown }>).reviewer.model = null;

        const { runId } = yield* workflows.start(
          "team-feature-dev",
          payload,
          { idempotencyKey: "null-model" },
        );

        yield* agents.started(runId, "plan");
        yield* agents.end(runId, "plan", { output: { spec: "计划" } });

        yield* agents.started(runId, "implement");
        yield* agents.end(runId, "implement", { output: { summary: "实现" } });

        yield* agents.started(runId, "review");
        yield* agents.end(runId, "review", { output: { blocking: 0, notes: "可以" } });

        yield* workflows.waitFor(
          runId,
          (run) => run.status === "waiting" && run.detail === "release",
        );
        yield* workflows.answer(runId, "release", { choice: "继续" });

        const done = yield* workflows.waitFor(
          runId,
          (run) => run.status === "completed",
        );
        expect(done.result).toEqual({ ok: true });
        expect(agents.starts.length).toEqual(3);
        for (const start of agents.starts) {
          expect(start.model).toBeUndefined();
        }
      }),
      engineLayer,
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

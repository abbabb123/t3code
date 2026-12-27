// team-feature-dev：固定流程 plan → implement → review →（blocking > 0）fix → 人工闸门。
// 角色、模型、运行模式全部来自启动 payload 的角色快照，脚本内不读文件、不建持久化。
const { workflow, agent, ask, stop, title, within } = T3;

const ModelSpec = Schema.Struct({
  instanceId: Schema.String,
  model: Schema.String,
  options: Schema.optional(
    Schema.Array(Schema.Struct({ id: Schema.String, value: Schema.String })),
  ),
});

const RoleSnapshot = Schema.Struct({
  name: Schema.String,
  prompt: Schema.String,
  tools: Schema.Array(Schema.String),
  runtimeMode: Schema.Literals(["full-access", "auto", "auto-accept-edits", "approval-required"]),
  interactionMode: Schema.Literals(["default", "plan"]),
  model: Schema.NullOr(ModelSpec),
});

const Payload = Schema.Struct({
  teamId: Schema.String,
  projectDir: Schema.String,
  task: Schema.String,
  roles: Schema.Struct({
    planner: RoleSnapshot,
    builder: RoleSnapshot,
    reviewer: RoleSnapshot,
  }),
});

/** 拼 brief：角色提示、工具约束声明、任务、上游产出。 */
const roleBrief = (
  role: (typeof Payload.Type)["roles"]["planner"],
  task: string,
  upstream: string,
): string => {
  const parts = [
    `角色：${role.name}`,
    `角色提示：\n${role.prompt}`,
    `可用工具（仅约束声明，不是硬权限）：${role.tools.join("、")}`,
    `任务：${task}`,
  ];
  if (upstream.trim() !== "") parts.push(`上游产出：\n${upstream}`);
  return parts.join("\n\n");
};

// 模型为 null（用项目默认模型）时不传 model 键，其余快照字段原样带入。
const modelOption = (role: (typeof Payload.Type)["roles"]["planner"]) =>
  role.model === null ? {} : { model: role.model };

export default workflow(
  "team-feature-dev",
  {
    version: 1,
    payload: Payload,
    returns: Schema.Struct({ ok: Schema.Boolean }),
    asks: {
      "team-gate": "团队人工闸门：审查完成后由人确认继续还是暂停。",
    },
  },
  Effect.fn(function* (payload) {
    yield* title(payload.task);

    const planner = payload.roles.planner;
    const builder = payload.roles.builder;
    const reviewer = payload.roles.reviewer;

    const plan = yield* agent("plan", {
      brief: roleBrief(planner, payload.task, ""),
      project: payload.projectDir,
      returns: Schema.Struct({ spec: Schema.String }),
      runtimeMode: planner.runtimeMode,
      interactionMode: planner.interactionMode,
      timeout: "30 minutes",
      ...modelOption(planner),
    });

    const implemented = yield* within(
      "team-write",
      { limit: 1 },
      agent("implement", {
        brief: roleBrief(builder, payload.task, `计划规格：${plan.value.spec}`),
        project: payload.projectDir,
        returns: Schema.Struct({ summary: Schema.String }),
        runtimeMode: builder.runtimeMode,
        interactionMode: builder.interactionMode,
        timeout: "2 hours",
        ...modelOption(builder),
      }),
    );

    const review = yield* agent("review", {
      brief: roleBrief(
        reviewer,
        payload.task,
        `计划规格：${plan.value.spec}\n实现总结：${implemented.value.summary}`,
      ),
      project: payload.projectDir,
      returns: Schema.Struct({ blocking: Schema.Number, notes: Schema.String }),
      runtimeMode: reviewer.runtimeMode,
      interactionMode: reviewer.interactionMode,
      timeout: "30 minutes",
      ...modelOption(reviewer),
    });

    if (review.value.blocking > 0) {
      yield* within(
        "team-write",
        { limit: 1 },
        agent("fix", {
          brief: roleBrief(
            builder,
            payload.task,
            `计划规格：${plan.value.spec}\n实现总结：${implemented.value.summary}\n评审意见：${review.value.notes}`,
          ),
          project: payload.projectDir,
          returns: Schema.Struct({ summary: Schema.String }),
          runtimeMode: builder.runtimeMode,
          interactionMode: builder.interactionMode,
          timeout: "2 hours",
          ...modelOption(builder),
        }),
      );
    }

    const gate = yield* ask("release", {
      title: "审查已完成，是否继续？",
      choices: ["继续", "暂停"],
      kind: "team-gate",
    });
    if (Option.isNone(gate) || gate.value.choice !== "继续") {
      return yield* stop("人工闸门暂停");
    }

    return { ok: true };
  }),
);

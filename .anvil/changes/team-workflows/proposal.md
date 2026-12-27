---
domain: team
updated: 2026-12-27
---

# 变更提案 · team-workflows（单轨 Workflows 团队）

- 目标：把 team 从「自建手工编队状态机」改为单轨——T3 原生 Workflows 是唯一编排与状态源；角色 md 升级为 Workflows 原生字段；ext 只做读角色、启动 workflow、按 runId 查 Workflows 的薄适配层。
- 范围：`packages/ext/src/**`（domain/store/service 的 team 部分 + 删除 teamScan/teamWorker/teamWorkerRunner）、`apps/server/src/ext/{server,cli,teamFlowHost}.ts`（删 teamCore.ts）、`apps/web/src/ext/**`（TeamSection 重写）、`fork/workflows/team-feature-dev.ts`、`tests/e2e/team-*.e2e.test.ts`、`tests/helpers/extCliHelper.ts`。
- 不做什么：不动核心（`apps/server/src/workflows/**` 等 0 改动）；不动 worktree/bot/侧栏其他分区；不保留旧 `team.updateTask/receipt/escalate/finish`、`kind=bot` 成员、子进程 worker、旧 Web 任务板。
- 角色字段：`runtimeMode` 必填、`interactionMode` 可选默认 default、`modelInstance+model` 成对、`modelOptions` JSON 数组；缺 `runtimeMode` 的旧角色启动时报错（不静默给默认值）；`tools` 仅作提示词约束声明。
- 状态源：`ext_team_flow` 薄索引（teamId ↔ runId ↔ projectDir/caller/flow/createdAt）；运行/步骤/待回答一律读 `Workflows.get/list/questions`，映射表：running→active，waiting+问题→waiting_approval，paused→escalated，其余同名。
- 验收：单测（ext 角色与服务 / workflow 脚本真引擎 / server / CLI）、真 serve L4（team.flow.form → 真 workflow run → team.flow.get 投影、workflows_disabled/not_registered 分支、CLI 经 /ext/rpc）、Web 离线渲染与交互测试、扩展层测试全绿。

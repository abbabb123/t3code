---
updated: 2026-12-21
---

# 验收记录 · team-exec

- 环境：vm 收口树 `t3code-wt-final`（基线 `origin/fork/main 3db86a3c49`），串行锁 `/tmp/t3-test-run.lock`，真 sqlite / 真子进程 / 真 serve / 真定时器，无 mock 存储。
- 独立复核：前轮 **PASS**（0 blocking，7 条 nit），报告 vm `output/batch2/review-team.md`；本轮收口独立交叉验收结论见 `arch-review.md`。
- 核心线程派发（本轮补齐）：新增 `apps/server/src/ext/teamCore.ts`，在 serve 进程上下文装配 `TeamExecutor` —— 同步分配确定性 `threadId=thread:team:<memberId>` 并返回 `externalRef`；后台经核心 `ThreadLaunchService.launch` 起真实线程、`ThreadManagementService.waitForThread` 等终态、`OrchestratorV2.getThreadProjection` 读 assistant 文本，终态写 `ext/team-receipts/<memberId>.json`；失败 / 超时 / 项目未注册 / 无默认模型均写失败回执，不冒充成功；缺核心服务返回 `undefined`（ext-only 测试 / CLI 保持原行为）。
- L4 真 serve（本轮新增）：`tests/e2e/team-core-l4.e2e.test.ts` **1/1 PASS**（最终代码复跑日志 `output/batch3/r11-final-team-core-l4.log`，111.74s）—— 真实 serve（dev-replay provider）+ 真 CLI 注册项目 + 角色 md；`team.form` 返回 `externalRef=thread:team:<memberId>`；核心真实 run 跑完并写回执；`T3_TEAM_SCAN_INTERVAL_MS=1000` 周期扫描收编为成员 `done` / 任务 `done`，回执摘要为核心 assistant 文本且不等于占位 `"completed"`（无 assistant 文本时占位改为 `thread run completed with no assistant text`，不再用 `"completed"`）。
- 断言补齐：`team.test.ts` 增扫描 loop `stop()` 后不再扫描断言（22 passed）；`bot.test.ts` 增 `recordBridgeReply` 对 archived 无 prior 回复抛 `BotValidationError`（23 passed）；`bridge.test.ts` 7 passed、`bot-wake.test.ts` 3 passed；四文件 **55 passed**（`output/batch3/r11-final-units.log`）；`team-server.test.ts` **11 passed**（`output/batch3/r11-final-team-server.log`），合计 66 passed。
- 独立交叉验收：**有条件 PASS（0 blocking）**；边界与 nit 见 `arch-review.md`。
- 未决（非阻塞）：扫描循环 release 路径在挂载处 `acquireRelease` + `stop()`，无进程释放级黑盒断言；间隔环境变量未纳入类型化配置；真实付费 provider 未跑（本轮用 dev-replay 真 provider 进程）；`teamCore` 失败分支由代码审阅确认写失败回执，未逐条真机触发。

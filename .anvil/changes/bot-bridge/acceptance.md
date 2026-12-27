---
updated: 2026-12-21
---

# 验收记录 · bot-bridge

- 环境：vm 收口树 `t3code-wt-final`（基线 `origin/fork/main 3db86a3c49`），串行锁 `/tmp/t3-test-run.lock`，真 sqlite / 真子进程 / 真 serve。
- 前轮独立复核：PASS（0 已证实 blocking、6 nit）；上一轮修复独立复核：有条件 PASS（报告 `output/batch3/review-fixes.md`）。
- 本轮修复（r11）：唤醒订阅先 `getThreadEventSequence` 记基线再 `streamStoredEvents`，只投递 `sequence > baseline` 且同 thread 的新事件（避免旧 run 终态被误当本次回执）；`readRunReplyText` 从 `getThreadProjection` 取最近 assistant 非流式文本，不再把 run 状态 `"completed"` 当回复；订阅回调在终态写回 / 失败后 `unsubscribe`；`recordBridgeReply` 幂等并补 archived 无 prior 抛错测试。
- L4 真 serve 成功链路（本轮新增）：`tests/e2e/bot-wake-l4.e2e.test.ts` **1/1 PASS**（111s）—— 真实 serve + 真 CLI 建项目 / 起真实线程首轮（dev-replay provider），再经 `POST /ext/rpc` 走 `bot.create → bot.message.dispatch → bot.message.wake`；断言核心真实执行第二轮、原消息 `replied`、outbound reply 文本非空且不等于 `"completed"`、`reply.threadId` 对齐。日志 `output/batch3/wake-l4-r11.log`。
- 断言补齐：`apps/server/src/ext/bot-wake.test.ts` 覆盖「先订阅再派发、终态回执后卸载」「停订阅中断 Effect PubSub 流并回收 subscriber 计数」「派发失败退订且不写回复」；`packages/ext/src/bridge/bridge.test.ts` 覆盖终态 / 非终态过滤与退订。
- 回归：`r11-final-units.log` 归档四文件 **55 passed**（team 22 · bot 23 · bridge 7 · bot-wake 3），`r11-final-team-server.log` 11 passed；bot 单测 23 passed（含新增）。`r11-final-oxlint.log`：改动 TS 14 文件 0 errors / 5 既有 warnings。
- 独立交叉验收：**有条件 PASS（0 blocking）**；r11 唤醒修复经代码与断言逐条复核通过（基线过滤、读投影 assistant 文本、终态 finally 退订、派发失败退订不写回复、PubSub subscriber 计数 0→1→0、scan loop stop、archived 无 prior 抛错）。
- 类型检查边界：`r11-final-tsgo-teamcore.log` 显示 `teamCore.ts` 0 TS 错误，但定向检查仍带出传递依赖的既有基线错误（`packages/ext` team.ts/teamWorker.ts/sqlite.ts、`server.ts` 旧行、共享 source-control 包）；全量 `effect-tsgo` 在 4GB vm 仍 OOM。不记「类型检查全绿」。
- 未决（非阻塞）：`streamStoredEvents` 为 unbounded 流并按 threadId 在扩展侧过滤（未改用 `streamStoredEventsFrom` 的 bounded 语义，保留原不背压约束，已在代码注释说明）；订阅无 TTL（核心 run 永不终态时订阅长挂，旧版遗留）；`bot-cli.test.ts` 拒绝路径未细分未知 bot/message 文案。

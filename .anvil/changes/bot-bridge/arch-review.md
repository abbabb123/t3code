---
updated: 2026-12-21
---

# bot-bridge · 架构审查

**架构级别:** 架构
**审查者:** 独立复核子 Agent（只读交叉验收，非实现者）
**结论:** 有条件 PASS（0 blocking；独立交叉验收已回执；类型检查边界见下）
**blocking:** 0

- 前轮复核判定：**有条件 PASS**（报告 `output/batch3/review-fixes.md`）。
- **503 根因坐实并修复**：核心生产装配只把 `OrchestratorV2` 合入外层上下文，`EventSinkV2` 仅作内部依赖不导出标签；`apps/server/src/ext/server.ts` 只用 `OrchestratorV2`，事件源走 `orchestrator.streamStoredEvents` 并按 `event.threadId` 过滤，未改核心装配。
- **成功闭环已证**：新增 L4 `tests/e2e/bot-wake-l4.e2e.test.ts` 1/1 PASS（`output/batch3/wake-l4-r11.log`）—— 真 serve + dev-replay provider，唤醒真实线程第二轮，核心执行后终态回执把 assistant 文本写回 bot 信箱（原消息 replied + outbound reply 落库），文本非空且不为 `"completed"`。
- **订阅时序修复**：订阅前先记 `getThreadEventSequence` 基线，仅投递 `sequence > baseline` 的新事件，避免历史 run 终态误触发；首条终态写回后卸载订阅，失败路径同样卸载。
- **CLI / 回执**：`bot msg wake` 显式拒绝并提示走运行中 server 的 `POST /ext/rpc`；`recordBridgeReply` 幂等（有 prior 返回既有，无 prior 抛错，已补 archived 测试）。
- **测试**：四文件 55 passed（`r11-final-units.log`：team 22 · bot 23 · bridge 7 · bot-wake 3）+ `team-server.test.ts` 11 passed（`r11-final-team-server.log`）；L4 `bot-wake-l4` 1/1、`team-core-l4` 1/1（最终代码复跑 `r11-final-team-core-l4.log`）。
- **独立交叉验收**：有条件 PASS（0 blocking / 8 条非阻塞 nit）；确认改动全在写域白名单、核心源码零改动、两条 L4 真实、订阅时序/退订/投影读取断言到位；证据目录曾缺 oxlint/定向类型检查/单元回归原始日志，本轮已补归档。
- **保留边界（非阻塞）**：`streamStoredEvents` 为 unbounded 并按 thread 过滤（保留不背压语义，未切 bounded 的 `streamStoredEventsFrom`）；订阅无 TTL；`bot-wake.test.ts` 读取 Effect PubSub 内部 `subscribers` 计数，依赖 Effect 内部形状；全量类型检查在 4GB vm OOM，定向检查只证明 `teamCore.ts` 无 TS 错误。

## 边界核对

- 本轮未新增核心文件/行；相对 `origin/fork/main` 核心源码零改动；核心预算仍为既有 5 文件 / 37 行。
- bridge 核心类型不泄漏进 `packages/ext`；`readRunReplyText` 可选扩展字段保持兼容。

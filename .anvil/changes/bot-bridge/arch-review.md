---
updated: 2026-12-21
---

# bot-bridge · 架构审查

**架构级别:** 架构
**审查者:** 独立复核子 Agent（独立只读复核，非实现者）
**结论:** 部分通过（真 serve 唤醒 503，未翻 done）
**blocking:** 1

- 独立复核结论：**PASS（0 已证实 blocking）**，report 见 vm `output/batch2/review-bot.md`；nit 6 条：CLI `bot msg wake` 仍绕过桥接直接 markWaking、回执订阅句柄被丢弃、回执写回不防重、派发与翻态之间有窗口、bridge 无真实核心契约用例、回执写回失败静默。
- **真 serve 实测缺口（本轮坐实）**：L4 真 serve 下 `bot.message.wake` 返回 **503 `bridge_unavailable`**（`core orchestrator is not available in this runtime`）——ext 路由 handler 上下文未解析到 `OrchestratorV2`/`EventSinkV2` 标签；`apps/server/src/ext/server.ts` 静态接线存在，根因未定位，核心装配触碰超预算故未修。
- 服务层/RPC 映射/桥接单测：`review-bot` 复跑 4 文件 45 passed；合并树 6 文件 62 passed（含 `bot-server.test.ts`）。
- **Status 保持 todo**：桥接路径在真运行时尚不可用，不视为完成。

## 边界核对

- 核心文件零改动；桥接层在 `packages/ext/src/bridge/` 内以接口注入隔离核心类型。
- 接线点在 `apps/server/src/ext/server.ts` 从 Effect 上下文取 `OrchestratorV2` / `EventSinkV2`，缺任一返回明确错误不静默。
- CLI / RPC 只做参数解析与错误映射，业务状态机在 `bot-service`。

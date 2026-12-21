---
updated: 2026-12-21
---

# bot-bridge · 架构审查

**架构级别:** 架构
**审查者:** 独立复核子 Agent（本轮修复交叉验收，只读复核，非实现者）
**结论:** 有条件 PASS（503 已修；真派发成功未证明，保留 todo）
**blocking:** 0

- 独立复核判定：**有条件 PASS**（报告 vm `output/batch3/review-fixes.md`）。
- **503 根因坐实并修复**：核心生产装配只把 `OrchestratorV2` 合入外层上下文，`EventSinkV2` 仅作内部依赖（`Layer.provide`）不导出标签，旧 `resolveCoreBridge` 取 `EventSinkV2` 必为 None → 503。`apps/server/src/ext/server.ts` 改为只用 `OrchestratorV2`，事件源走 `orchestrator.streamStoredEvents`（内部即 `EventSink.stream()`）并按 `event.threadId` 过滤，未改核心装配。
- **L4 真 serve 实测**：`bot.message.wake` 不再 503 —— 无 threadId 返回 400（缺原生 thread）；带虚构 threadId 返回 **502 `bridge_dispatch_failed`**（核心真实拒绝不存在的 thread），证明桥接已解析并调用核心。
- **CLI `bot msg wake` 收口**：改为显式拒绝（退出码 1，提示走运行中 server 的 `POST /ext/rpc bot.message.wake`），不再直接 `markWaking` 冒充唤醒；`bot-cli.test.ts` 与 `bot-identity.e2e.test.ts` 断言同步改为拒绝契约。
- **回执修复**：`recordBridgeReply` 幂等（replied/archived 且有 prior 回复则返回既有，无 prior 抛错）；首条终态回执后退订并释放订阅句柄，写回/订阅失败打印错误不再静默。
- **未证明缺口**：真 serve 端到端「wake → 核心跑完 → 终态回执写回」成功闭环未验证（无原生 thread 夹具）；退订 stop 实际调用无测试断言；PubSub 订阅回收未实测。
- **Status 保持 todo**：不把「核心被调用」夸大成「派发成功」。

## 边界核对

- 本轮未新增核心文件/行；核心预算实测仍 5 文件 / 37 行（相对基座 `7d83e0cad9`）。
- 测试：服务层 + bridge + CLI + RPC 单元 46 passed；回归 9 文件 91 passed；L4 `team-scan-http` 2/2、`bot-rpc-http` 1/1、`bot-identity` 5/5 通过。

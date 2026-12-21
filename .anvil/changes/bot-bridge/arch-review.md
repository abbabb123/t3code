---
updated: 2026-12-21
---

# bot-bridge · 架构审查

**架构级别:** 架构
**审查者:** 实现期自审（独立交叉验收因预算截断未完成，结论 FAIL-HOLD 证据不足）
**结论:** 待独立验收复核
**blocking:** 0

- 审查者：实现期自审
- 最终结论：**待独立验收复核（独立子 Agent 复核因预算截断停在 FAIL-HOLD：证据不足，未坐实缺陷）**
- 最终 blocking：**待定**

## 边界核对

- 核心文件零改动；桥接层在 `packages/ext/src/bridge/` 内以接口注入隔离核心类型。
- 接线点在 `apps/server/src/ext/server.ts` 从 Effect 上下文取 `OrchestratorV2` / `EventSinkV2`，缺任一返回明确错误不静默。
- CLI / RPC 只做参数解析与错误映射，业务状态机在 `bot-service`。

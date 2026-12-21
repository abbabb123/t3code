---
updated: 2026-12-21
---

# 验收记录 · bot-bridge

- 环境：vm 合并验证树 `t3code-wt-merged`，串行锁 `/tmp/t3-test-run.lock`，真 sqlite / 真子进程 / 真 serve。
- 上一轮独立复核：PASS（0 已证实 blocking、6 nit）；本轮修复独立复核：**有条件 PASS**（报告 vm `output/batch3/review-fixes.md`）。
- 修复与验证：`resolveCoreBridge` 改用 `OrchestratorV2.streamStoredEvents`；真 serve 唤醒 503 → 400（缺 thread）/ 502（核心拒绝未知 thread）；CLI `bot msg wake` 改为显式拒绝；`recordBridgeReply` 幂等；回执订阅首条终态后退订并打印失败错误。
- 测试：bot 相关单元 4 文件 46 passed；回归 9 文件 91 passed；L4 `team-scan-http` 2/2、`bot-rpc-http` 1/1、`bot-identity` 5/5。
- 未决：端到端 wake→run 终态→回执成功闭环未验证；退订 stop 无直接断言；类型检查缺 `@effect/tsgo` 未跑。

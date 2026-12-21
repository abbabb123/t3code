---
updated: 2026-12-21
---

# 验收记录 · bot-bridge

- 环境：vm 合并验证树 `t3code-wt-merged`，串行锁 `/tmp/t3-test-run.lock`。
- 独立复核：**PASS（0 已证实 blocking，6 nit）**，报告 vm `output/batch2/review-bot.md`；复跑 4 文件 45 passed。
- 本轮新增实测：L4 真 serve 下 `bot.message.wake` 返回 503 `bridge_unavailable`（`core orchestrator is not available in this runtime`）；`bot.message.dispatch`/wake 的桥接路径在真实装配下不可用，保留为未决缺陷。
- 其他未决：CLI `bot msg wake` 绕过桥接；回执订阅句柄未释放；回执写回不幂等；bridge 无真实核心契约用例。

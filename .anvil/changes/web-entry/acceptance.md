---
updated: 2026-12-21
---

# 验收记录 · web-entry

- 环境：vm 合并验证树 `t3code-wt-merged`，串行锁 `/tmp/t3-test-run.lock`。
- 独立复核：静态倾向有条件 PASS，验收层证据不足；报告 vm `output/batch2/review-web.md`。
- 补齐：`WorktreeSection` 新建/编辑弹层（失败留输入）、`BotSection` 唤醒前置判定 + 审批拒绝、`TeamSection` 任务板展开调 `team.get` 展示成员/任务/回执摘要；`types.ts` 收紧类型。
- 测试：`rpc.test.ts` + `extActions.test.ts` + `ExtSidebar.static.test.tsx` 全通过（回归 9 文件 91 passed）。
- 阻断原文（本轮复测）：`Error: Failed to connect to the browser session "<id>" [@t3tools/web (browser) (chromium)] within the timeout.`（`PLAYWRIGHT_BROWSERS_PATH=/tmp/pw-browsers`，60s 与 180s 均超时；直接 playwright launch 正常）；浏览器交互用例未执行，未计入通过数。

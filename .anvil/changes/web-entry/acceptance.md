---
updated: 2026-12-21
---

# 验收记录 · web-entry

- 环境：vm 收口树 `t3code-wt-final` + mbpm2 真浏览器验收（`/tmp/p4` 本机 serve + 真项目 / 真 bot / 真审批 / 真角色，经配对 URL 登录）。
- 前轮独立复核：静态倾向有条件 PASS，验收层证据不足（报告 `output/batch2/review-web.md`）。
- 本轮真浏览器交互（P4，mbpm2）：`output/batch3/p4-evidence-mbpm2/` 证据 —— `browser-evidence/result.json` `ok:true`、`consoleErrors:[]`、`pageErrors:[]`，`p4-mbp.log` 输出 `P4_BROWSER_OK`；步骤覆盖：真 app 页面可见三分区 → 真 UI 新建 worktree + 保护位 + 受保护删除禁用 → bot 派消息 / 信箱 / 唤醒前置判定 / 审批通过 → 团队表单 / 角色加载 / 任务板详情 → server 读回确认落库；截图 `01-worktree.png`、`02-bot.png`、`03-team.png`。
- 本轮 UI 修复（`web-p4-fix.patch` 已合入本树）：`apps/web/src/ext/SectionPanel.tsx` 在 empty 状态也渲染 `children`（否则团队调用等入口在空列表时不可见）；与 mbpm2 真浏览器证据对应。
- 单元 + SSR：`rpc.test.ts` + `extActions.test.ts` + `ExtSidebar.static.test.tsx` 通过（既有证据，本轮未改 UI 测试逻辑）。
- 未决（非阻塞）：Vitest browser 会话在 vm 仍连接超时（环境问题），故真浏览器验收改在 mbpm2 执行；浏览器脚本证据在 mbpm2 侧生成，未纳入仓库测试（本轮只回传结果、截图与补丁）。

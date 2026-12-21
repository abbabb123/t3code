---
updated: 2026-12-21
---

# web-entry · 架构审查

**架构级别:** 架构
**审查者:** 独立复核子 Agent（独立只读复核，非实现者）
**结论:** 证据不足（静态倾向有条件 PASS，浏览器交互未验证）
**blocking:** 0

- 静态复核：未发现越权；Web 侧 12 个 RPC 全在册无新造；三分区、七态、保护位/删除确认、审批通过撤回、团队表单 loading/失败留输入均具备；无硬编码色值；接线仅 `AppSidebarLayout.tsx` +2 行。报告 vm `output/batch2/review-web.md`。
- 阻断：vm Playwright 浏览器会话连接超时（60s，`Failed to connect to the browser session ... within the timeout`，即便 `PLAYWRIGHT_BROWSERS_PATH=/tmp/pw-browsers` 指向已下载的 chromium_headless_shell-1248 仍失败）；`ExtSidebar.static.test.tsx` 在复核窗口曾 60s 超时，本轮合并树复跑通过；`ExtSidebar.browser.test.tsx` 用进程内 MemoryBridge 替身，非真服务持久化。
- 本轮补齐：worktree create/update 弹层、bot 唤醒前置判定/审批拒绝、团队任务板详情（`team.get`）；`rpc.test.ts` 8 + `ExtSidebar.static.test.tsx` 6 + `extActions.test.ts` 8 = 22 passed；合并树复跑 rpc/extActions/static 3 文件通过。
- **Status 保持 todo**：浏览器真交互未验证，不伪造 PASS。

## 边界核对

- 扩展代码全在 `apps/web/src/ext/`；核心只在 `AppSidebarLayout.tsx` 插入 import 与 `<ExtSidebarPanel />` 两行，核心预算变为 5 文件 / 37 行（≤5 / ≤200）。
- 不新造 RPC；不引第二套组件库；不改上游 `components/ui` 与主题文件。

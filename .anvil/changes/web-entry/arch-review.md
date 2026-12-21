---
updated: 2026-12-21
---

# web-entry · 架构审查

**架构级别:** 架构
**审查者:** 独立复核子 Agent（独立只读复核，非实现者）
**结论:** 证据不足（静态倾向有条件 PASS，浏览器交互未验证）
**blocking:** 0

- 静态复核：未发现越权；Web 侧 12 个 RPC 全在册无新造；三分区、七态、保护位/删除确认、审批通过撤回、团队表单 loading/失败留输入、本轮补口（worktree create/update、bot 唤醒/审批拒绝、团队任务板详情 `team.get`）均具备；无硬编码色值；接线仅 `AppSidebarLayout.tsx` +2 行。报告 vm `output/batch2/review-web.md`。
- 浏览器实测（本轮）：Playwright 直接 `chromium.launch` + `data:text/html` 通过；但 Vitest browser 会话始终连接超时——60s 与 `--browser.connectTimeout 180000` 均报 `Failed to connect to the browser session ... within the timeout`（chromium headless shell 已正常启动，dbus 报错非致命）；browser 用例数据层为进程内 MemoryBridge 替身。
- 单元+SSR：合并树 `rpc.test.ts` + `extActions.test.ts` + `ExtSidebar.static.test.tsx` 通过（回归 9 文件 91 passed 内含）。
- **Status 保持 todo**：浏览器真交互未验证，不伪造 PASS。

## 边界核对

- 扩展代码全在 `apps/web/src/ext/`；核心只在 `AppSidebarLayout.tsx` 插入 import 与 `<ExtSidebarPanel />` 两行，核心预算 5 文件 / 37 行（≤5 / ≤37）。
- 不新造 RPC；不引第二套组件库；不改上游 `components/ui` 与主题文件。

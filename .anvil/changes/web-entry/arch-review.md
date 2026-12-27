---
updated: 2026-12-21
---

# web-entry · 架构审查

**架构级别:** 架构
**审查者:** 独立复核子 Agent（只读交叉验收，非实现者）
**结论:** 有条件 PASS（0 blocking；独立交叉验收已回执；真浏览器证据在 mbpm2）
**blocking:** 0

- 前轮静态复核：未发现越权；Web 侧 12 个 RPC 全在册无新造；三分区、七态、保护位 / 删除确认、审批通过撤回、团队表单 loading / 失败留输入、worktree create/update、bot 唤醒 / 审批拒绝、团队任务板详情 `team.get` 均具备；无硬编码色值；接线仅 `AppSidebarLayout.tsx` +2 行（报告 `output/batch2/review-web.md`）。
- 本轮真浏览器验收（mbpm2）：`output/batch3/p4-evidence-mbpm2/p4-mbp.log` → `P4_BROWSER_OK`；`browser-evidence/result.json` `ok:true`、10 步全 PASS、`consoleErrors:[]` / `pageErrors:[]`；覆盖真 UI worktree 创建/保护/受保护删除禁用、bot 派消息/唤醒前置判定/审批、团队表单与任务板详情，以及 server 读回确认；三张截图存档。
- 独立交叉验收：**有条件 PASS（0 blocking）** —— 确认 `web-p4-fix.patch` 与树内 `SectionPanel.tsx` diff 逐字一致、mbpm2 `result.json` 10 步 OK / 0 console/page error、`03-team.png` 可见空态下表单与成员/任务板均渲染。非阻塞边界：真浏览器脚本与截图未纳入仓库自动化，vm 的 Vitest browser 会话连接超时属环境限制。
- 本轮 UI 修复：`apps/web/src/ext/SectionPanel.tsx` 在 empty 分支渲染 `children`（空列表时仍可见新建/调用入口），解决浏览器验收中暴露的入口不可见问题。
- 单元+SSR：`rpc.test.ts` + `extActions.test.ts` + `ExtSidebar.static.test.tsx` 通过（既有证据）。
- **Status 由 todo 转 PASS**：浏览器真交互已在真环境验证，非 MemoryBridge 替身；证据边界是执行环境在 mbpm2（vm 的 Vitest browser 会话连接超时属环境限制）。

## 边界核对

- 本轮改动全在 `apps/web/src/ext/`；核心仍只在 `AppSidebarLayout.tsx` 插入 import 与 `<ExtSidebarPanel />` 两行，核心预算 5 文件 / 37 行不变。
- 不新造 RPC；不引第二套组件库；不改上游 `components/ui` 与主题文件。

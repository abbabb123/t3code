# 卡 · P4 Web 入口最小切片

**验收证据承诺:** `apps/web/src/ext/rpc.test.ts`、`apps/web/src/ext/ExtSidebar.static.test.tsx`

- 三分区组件、资源钩子、RPC 客户端、thread 标记、单一核心挂接点；补齐 worktree create/update、bot 唤醒/审批拒绝、团队任务板详情（`extActions.test.ts`）。
- **Status:** todo — 静态/单测通过，浏览器真交互未验证（vitest browser 会话连接 60s/180s 超时），保留待复核

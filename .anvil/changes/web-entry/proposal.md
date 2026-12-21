# 变更提案 · web-entry（P4 最小可验收切片）

- 目标：按 `.anvil/overview.md` P4 与 `DESIGN.md` 第 4–6 节实现 Web 入口：左侧栏三分区（工作区 / Bot / 团队调用）、审批队列、团队调用表单、thread 页 bot/worktree 标记。
- 范围：`apps/web/src/ext/**` 新增；唯一核心接线 `apps/web/src/components/AppSidebarLayout.tsx` +2 行（登记 `fork/core-touches.md`）。
- 约束：只调用既有 `/ext/rpc` 的 worktree.* / bot.* / team.* 方法，不另造接口；只用上游 shadcn/ui、lucide、主题变量。

---
domain: web
updated: 2026-12-21
---

# web · 变更增量（web-entry）

- 侧栏三分区（工作区 / Bot / 团队调用）tab 切换，隐藏不卸载保留原分区状态；七态外壳（加载骨架 / 空 / 错可重试 / 正常）。
- 工作区：worktree.list + 保护位开关（protect/unprotect）+ 删除确认层（受保护禁用并显示原因，未保护确认后 remove）。
- Bot：bot.list、审批队列（bot.approval.list + approve / withdraw，失败保留原状态）、派发入口（bot.message.dispatch）。
- 团队：team.roles / team.list / team.form，角色选择提交 loading 后入任务板，失败保留输入。
- thread 标记：Bot / 工作区双徽标，不新增顶级路由。
- 复用 RPC：worktree.list·protect·remove、bot.list·message.list·message.dispatch·approval.list·approval.approve·approval.withdraw、team.roles·list·form。

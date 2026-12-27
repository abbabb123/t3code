---
domain: team
updated: 2026-12-27
---

# team · 变更增量（team-workflows）

- 角色层：`.t3/team/roles/*.md` 升级为 Workflows 原生字段——`runtimeMode` 必填（full-access|auto|auto-accept-edits|approval-required）、`interactionMode` 可选（default|plan，缺省 default）、`modelInstance`+`model` 成对（modelOptions 为 `[{id,value}]` JSON 数组）；`permissionMode` 退出；缺 `runtimeMode` 的旧角色解析报错并在启动时明确拒绝；`tools` 仅作提示词约束声明。
- 编排层：固定流程 `feature-dev` → workflow `team-feature-dev` v1（payload：teamId/projectDir/task/roles.{planner,builder,reviewer} 快照）；顺序 plan → implement(within team-write, limit 1) → review → blocking>0 时 fix(within team-write) → ask release(kind=team-gate, choices 继续/暂停) → 非继续 stop("人工闸门暂停") → 完成返回 {ok:true}。
- 适配层：ext 只保留 `ext_team_flow` 薄索引并读 `Workflows.start/get/list/questions` 做投影；`team.roles` 保留；新增 `team.flow.form`（operate）、`team.flow.list`/`team.flow.get`（read）；状态映射 running→active、waiting+问题→waiting_approval、waiting 无问题→active、paused→escalated、completed/stopped/skipped/cancelled 同名、未知→unknown；错误码 400 invalid_request / 404 team_role_not_found / 404 team_flow_not_found / 400 workflows_disabled / 404 team_flow_not_registered / 502 team_flow_start_failed。
- 下线：删除 `team.list/get/form/updateTask/receipt/escalate/finish/scan`、`teamCore`、`teamScan`、`teamWorker*`、旧 `ext_team*` 表创建与旧 Web 任务板；Web 团队分区改为「发起固定流程 + 只读流水线列表 + 跳转 `/workflows?run=<runId>`」，查看/回答/恢复/取消走 Workflows 原生页面与 `t3 workflow` 命令。
- 核心 0 改动。

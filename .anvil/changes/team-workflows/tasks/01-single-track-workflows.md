# 卡 · 单轨 Workflows 团队（角色层 + 适配层 + Workflow 脚本 + Web/CLI + 旧手工编队下线）

**Status:** doing

**验收证据承诺:** `packages/ext/src/service/team.test.ts`、`apps/server/src/ext/teamWorkflow.test.ts`、`apps/server/src/ext/team-server.test.ts`、`apps/server/src/ext/team-cli.test.ts`、`tests/e2e/team-flow-http.e2e.test.ts`

- 角色 md v2 字段与报错；薄索引 `ext_team_flow`；`team.roles` + `team.flow.form/list/get`；`teamFlowHost` 取核心 `Workflows` 服务并投影；固定流程脚本 `fork/workflows/team-feature-dev.ts`；Web TeamSection 重写（发起 + 只读列表 + `/workflows?run=` 跳转）；CLI roles（本地）+ form/list/show（运行中服务器 /ext/rpc）；删旧状态机/扫描/worker/teamCore/旧任务板；旧 P3 测试改 workflow 端到端。
- 核心 0 改动（`apps/server/src/workflows/**` 只读引用）。

## 完成记录

- 架构审查两个 blocking 已修：`teamFlowHost` 关闭态判定改为行为探测（`service.questions` 在 OFF 下拒绝 → 400 `workflows_disabled`），不再依赖 `service === Workflows.off` 引用恒等（运行时层是动态代理）；`form / list / get` 统一先过关闭闸门，关闭态未知 id 的 `get` 返回 400 而非 404。
- ext 层旧 team 残留（旧 RPC 方法名、`teamCore / teamScan / teamWorker*`、旧 `ext_team_*` 表与类型）已清空，仅保留新表 `ext_team_flow` 与「旧表不存在」的负向断言。
- 测试：`packages/ext/src` + `apps/server/src/ext` + web 静态/rpc/extActions 16 文件 187 passed；`ExtSidebar.browser.test.tsx` 真 Chromium 14 passed；`tests/e2e/team-flow-http.e2e.test.ts` 真 serve 5 passed；`teamWorkflow.test.ts` 真引擎 5 passed。
- 见同目录 `../acceptance.md`（独立验收记录）与 `../arch-review.md`（独立架构审查）。
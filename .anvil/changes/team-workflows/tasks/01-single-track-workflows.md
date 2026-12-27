# 卡 · 单轨 Workflows 团队（角色层 + 适配层 + Workflow 脚本 + Web/CLI + 旧手工编队下线）

**Status:** done

**验收证据承诺:** `packages/ext/src/service/team.test.ts`、`apps/server/src/ext/teamWorkflow.test.ts`、`apps/server/src/ext/team-server.test.ts`、`apps/server/src/ext/team-cli.test.ts`、`tests/e2e/team-flow-http.e2e.test.ts`

- 角色 md v2 字段与报错；薄索引 `ext_team_flow`；`team.roles` + `team.flow.form/list/get`；`teamFlowHost` 取核心 `Workflows` 服务并投影；固定流程脚本 `fork/workflows/team-feature-dev.ts`；Web TeamSection 重写（发起 + 只读列表 + `/workflows?run=` 跳转）；CLI roles（本地）+ form/list/show（运行中服务器 /ext/rpc）；删旧状态机/扫描/worker/teamCore/旧任务板；旧 P3 测试改 workflow 端到端。
- 核心 0 改动（`apps/server/src/workflows/**` 只读引用）。

## 完成记录

- 架构审查两个 blocking 已修：`teamFlowHost` 关闭态判定改为行为探测（`service.questions` 在 OFF 下拒绝 → 400 `workflows_disabled`），不再依赖 `service === Workflows.off` 引用恒等（运行时层是动态代理）；`form / list / get` 统一先过关闭闸门，关闭态未知 id 的 `get` 返回 400 而非 404。
- ext 层旧 team 残留（旧 RPC 方法名、`teamCore / teamScan / teamWorker*`、旧 `ext_team_*` 表与类型）已清空，仅保留新表 `ext_team_flow` 与「旧表不存在」的负向断言。
- 测试：`packages/ext/src` + `apps/server/src/ext` + web 静态/rpc/extActions 16 文件 188 passed（含 team-server.test.ts 10 条）；`ExtSidebar.browser.test.tsx` 真 Chromium 14 passed；`tests/e2e/team-flow-http.e2e.test.ts` 真 serve 5 passed / 0 skipped；`teamWorkflow.test.ts` 真引擎 5 passed。
- 独立红队验收 PASS（`../acceptance.md`）：首轮 hold「`team_flow_start_failed` 502 缺直接断言」已补 `team-server.test.ts`「启动通用失败：form 502 team_flow_start_failed 且不落薄索引」用例并由红队复跑 unit 批 16 文件 188 passed；生产代码未变，browser 14 / e2e 5 沿用首轮结果（已在 acceptance.md 注明理由）。
- 见同目录 `../acceptance.md`（独立验收记录）与 `../arch-review.md`（独立架构审查）。

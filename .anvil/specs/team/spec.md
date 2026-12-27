# ext · team 域规格（单轨 Workflows 团队）

> 2026-12-27 改写：旧「手工编队状态机（任务板 / 成员回执 / 子进程 worker / 扫描 / teamCore）」整体下线，team 改为单轨 —— T3 原生 Workflows 是唯一编排与状态源，ext 只做薄适配层。变更夹 `.anvil/changes/team-workflows/`。

## 做什么

项目内角色 md 可被解析、校验、列出；一次调用按固定流程拉起一个原生 Workflow run（`team-feature-dev` v1）；ext 只留一张 `teamId ↔ runId` 薄索引，运行状态 / 步骤 / 待答问题一律回读核心 `Workflows.get/list/questions` 做投影。

- 角色 md 落在 `<projectDir>/.t3/team/roles/<name>.md`，frontmatter 含 `name / description / prompt / tools / model / modelOptions / runtimeMode / interactionMode`；`runtimeMode` 必填（`full-access | auto | auto-accept-edits | approval-required`），缺省解析报错并点名 `runtimeMode`；`interactionMode` 可选默认 `default`（`default | plan`）；`modelInstance` 与 `model` 必须成对；`modelOptions` 为 `[{id, value}]` JSON 数组；旧字段 `permissionMode` 忽略；正文非空时追加到 prompt 末尾。
- 调用方以 `callerKind`（`owner | bot | thread`）+ `callerId`（不透明字符串）标识。
- 固定流程：key `feature-dev` → workflow `team-feature-dev` v1，槽位 `planner / builder / reviewer`；payload `{ teamId, projectDir, task, roles: { planner, builder, reviewer } 快照 }`。
- 流程：plan → implement（`within("team-write", { limit: 1 })`）→ review → `blocking > 0` 时 fix → `ask("release", { title: "审查已完成，是否继续？", choices: ["继续", "暂停"], kind: "team-gate" })` → 非继续 `stop("人工闸门暂停")` → 完成返回 `{ ok: true }`。
- 状态投影：`running → active`；`waiting` + 有待答问题 → `waiting_approval`；`waiting` 无问题 → `active`；`paused → escalated`；`completed / stopped / skipped / cancelled` 同名；未知 → `unknown`。
- 启动幂等：`team-flow:<teamId>` 作为 Workflows 幂等键；`recordTeamFlowRun` 按 `runId` 去重。
- 入口：扩展 RPC 只保留 4 个方法 —— `team.roles`（read，`{ projectDir }`）、`team.flow.form`（operate，`{ callerKind, callerId, projectDir, task, roles, flow?, idempotencyKey? }`）、`team.flow.list`（read，`{}`）、`team.flow.get`（read，`{ id }`，支持 `teamId` 或 `runId`）；CLI `t3 ext team roles --project-dir`（本地直读）+ `form / list / show`（经运行中服务器 `/ext/rpc`，无运行中服务器明确报错）。
- 查看 / 回答 / 恢复 / 取消走 Workflows 原生面：页面 `/workflows?run=<runId>` 与 `t3 workflow` 命令。
- 旧手工编队面全部删除：`team.list / get / form / updateTask / receipt / escalate / finish / scan`、`teamCore`、`teamScan`、`teamWorker*`、旧 `ext_team*` 表（members / tasks / receipts / escalations）、旧 Web 任务板。

## 怎么验（验收标准表）

| 编号 | 验收点                                     | 验法                                                                                     | 通过条件                                                                                                                                                                                                                           |
| ---- | ------------------------------------------ | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1   | 角色 md v2 字段解析                        | `packages/ext/src/service/team.test.ts` 读临时项目目录多份角色 md                        | `runtimeMode / interactionMode / modelInstance+model / modelOptions` 落定；`permissionMode` 被忽略；正文追加进 prompt                                                                                                              |
| T2   | 缺 `runtimeMode` 报错点名                  | service 测试读只有 `permissionMode` 的旧角色                                             | 解析抛 `TeamRoleValidationError`，消息含 `runtimeMode`；form 阶段 400 且消息含 `runtimeMode`                                                                                                                                       |
| T3   | 列出角色收集坏文件错误                     | service 测试混放合法 + 非法 md；RPC `team.roles`                                         | 合法角色返回，非法文件进 `errors`（带文件名与原因）；不存在项目 / 不存在角色 404 `team_role_not_found`                                                                                                                             |
| T4   | 薄索引只建 `ext_team_flow`                 | service 测试查 sqlite 表名                                                               | 只有 `ext_team_flow`，无旧 `ext_team_member / task / escalation` 表                                                                                                                                                                |
| T5   | form 启动真实 run 并投影                   | service + 进程内 RPC + 真 serve e2e                                                      | 返回 `teamId` / `runId` / `flow=feature-dev`；状态按投影表；`ext_team_flow` 落一行                                                                                                                                                 |
| T6   | 幂等                                       | service + RPC + e2e 用同 `idempotencyKey` 重复 form                                      | 返回同一 `runId` / `teamId`，list 不新增                                                                                                                                                                                           |
| T7   | 流程分支（plan→implement→review→fix→闸门） | `apps/server/src/ext/teamWorkflow.test.ts` 真引擎加载产品脚本                            | blocking>0 先 fix 再闸门；选「继续」完成 `{ok:true}`；选「暂停」`stopped` detail 含「人工闸门暂停」；模型缺省不传默认模型                                                                                                          |
| T8   | 关闭态 / 未注册 / 未知 id 错误码           | 进程内 RPC（含动态代理壳）+ e2e                                                          | Workflows 关：`form / list / get` 均 400 `workflows_disabled`（未知 id 的 get 也不得先落 404）；开但无脚本：`form` 404 `team_flow_not_registered`；未知 id：`get` 404 `team_flow_not_found`；参数 / 校验错误 400 `invalid_request` |
| T9   | RPC 认证与 scope                           | 进程内 RPC + e2e                                                                         | 无认证 401 `unauthenticated`；只读 scope 调 `team.flow.form` 403 `insufficient_scope`；读 + 操作 scope 200                                                                                                                         |
| T10  | 真 serve 端到端                            | `tests/e2e/team-flow-http.e2e.test.ts`（真子进程 serve + dev-replay + 真 workflow 脚本） | form → get 投影 `escalated`（plan 步 failed 且有 detail）；list 含该流程；按 runId 可取；原生 `t3 workflow show/list` 可见；CLI `ext team list/show/roles` 一致；重启后同一条可读                                                  |
| T11  | 旧方法下线                                 | e2e 调 8 个旧方法名                                                                      | 均 404 `unknown_method`                                                                                                                                                                                                            |
| T12  | Web 入口                                   | `apps/web/src/ext/ExtSidebar.browser.test.tsx` 真 Chromium + 静态测试                    | 团队分区发起流程成功后在列表出现并跳 `/workflows?run=`；失败保留输入并同屏报错；三分区切换正常                                                                                                                                     |
| T13  | 既有 worktree / bot 行为不回归             | 回归 `packages/ext/src` + `apps/server/src/ext` + web 静态/ext                           | 全绿                                                                                                                                                                                                                               |

## 写域

| 类别          | 允许                                                                                                                                                                                                            | 禁止                                                                 |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 领域 / 持久化 | `packages/ext/src/domain/team.ts`、`packages/ext/src/store/team.ts`、`packages/ext/src/service/team.ts`                                                                                                         | 在 core 领域模型里挂 team 概念；复制 Workflows 状态建任务板 / 成员表 |
| 宿主适配      | `apps/server/src/ext/teamFlowHost.ts`                                                                                                                                                                           | 改 core `apps/server/src/workflows/**`（只读引用，0 改动）           |
| CLI 接线      | `apps/server/src/ext/cli.ts` 注册 `team` 子命令组                                                                                                                                                               | 在 core `binCli.ts` / `server.ts` 写 team 分支                       |
| RPC 接线      | `apps/server/src/ext/server.ts` 的 `METHOD_TABLE` / `callService` / 错误映射                                                                                                                                    | 改 core HTTP 路由、认证、scope 定义                                  |
| 固定流程      | `fork/workflows/team-feature-dev.ts`、`fork/workflows/README.md`                                                                                                                                                | 把流程逻辑写回 ext 层                                                |
| Web           | `apps/web/src/ext/TeamSection.tsx`、`types.ts`、`ExtSidebar.tsx` 及对应测试                                                                                                                                     | 自建任务板 / 回执界面                                                |
| 测试          | `packages/ext/src/service/team.test.ts`、`apps/server/src/ext/teamWorkflow.test.ts`、`team-server.test.ts`、`team-cli.test.ts`、`apps/web/src/ext/ExtSidebar*.test.tsx`、`tests/e2e/team-flow-http.e2e.test.ts` | mock 存储 / 伪造外部服务                                             |

## 写域 · 测试

- 真实临时 `stateDir`、真实 `ext.sqlite`、真实 CLI 子进程 / 真实 serve 子进程（esbuild 打包 + 监听真实端口）；Workflows 用真引擎或内存最小真实现，不 mock 自身业务代码。
- 测试串行；不并发 vitest。子进程与临时目录在 `finally` 回收。
- 每个错误码（`invalid_request / team_role_not_found / team_flow_not_found / workflows_disabled / team_flow_not_registered / team_flow_start_failed`）、投影分支、流程分支都要有直接断言。
- 关闭态用例必须覆盖动态代理形状（`!== Workflows.off` 的转发壳），防止引用恒等判定回归。

## 不变量

1. Workflows 是唯一编排与状态源；ext 只存 `teamId ↔ runId` 薄索引，删库不丢 run（原生 `t3 workflow` 仍可查）。
2. 关闭态下 `team.flow.form / list / get` 一律 400 `workflows_disabled`，不得落 404 或 500。
3. 角色 md 缺 `runtimeMode` 必须在解析与启动两处都以 `runtimeMode` 点名拒绝，不静默给默认值。
4. 旧手工编队 RPC 方法、旧表、子进程 worker 不再存在；调用旧方法一律 404 `unknown_method`。
5. 核心 Workflows 代码 0 改动；team 不修改 `apps/server/src/workflows/**`。
6. 启动幂等按 `idempotencyKey` 与 `runId` 双去重；重复 form 不产生第二条索引与第二个 run。
7. 扩展层不依赖 bot 线代码；`callerKind=bot` 只作为调用方标识落库。

# 核心触点清单（已核实）

> 核实基座：`v0.1.17`（`7d83e0cad9`），仓库 `/Users/zl/ai/t3code`，日期 2026-12-19。
> 核心 = 除 `packages/ext/`、`apps/*/src/ext/`、`fork/`、`.anvil/`、`tools/`、`hooks/`、`DESIGN.md`、`tests/` 之外的任何文件（`hooks/` 属 fork 自带工具，见决策 0005；`tests/` 属 fork 自建 L4 测试目录，见决策 0006）。
> 预算：核心文件 ≤ 5 个、改动行 ≤ 200 行（`fork/sync.sh` 自动查，超了报错）。
> 纪律：核心 diff 不出现 bot / team 字样；只做插入不改流程；新增字段可选带默认值，无扩展时行为与上游一致。

## 结论速览

| #   | 触点                         | 核实结论                                                                                     | 核心改动        |
| --- | ---------------------------- | -------------------------------------------------------------------------------------------- | --------------- |
| 1   | turn 发起 / 事件出口         | 已可订阅、已可派发，**0 行**                                                                 | 无              |
| 2   | worktree 清理 / 保护位       | 清理谓词在 `storageCleanup.ts`；**1 文件插入 ≤10 行**                                        | 1 文件          |
| 3   | 共享契约可选字段             | 不需要（`createdBy`/`creationSource`/`senderThreadId` 已有），**0 行**                       | 无              |
| 4   | 持久化 / 迁移                | 单库 `statev2.sqlite`；扩展另开 `ext.sqlite` 不进核心迁移链，**0 行**                        | 无              |
| 5   | 权限 / 审批 / 写操作闸门     | 核心无通用审批扩展点；闸门只能做成扩展自己的队列 + 扩展工具                                  | 见下            |
| 6   | 扩展 RPC 路由挂载 `/ext/rpc` | `server.ts` 只新增 import 与 `layerMakeRoutes` 注册两行，路由内认证/scope/校验复用核心公开面 | 1 文件（+2 行） |

**核实后核心 diff 实测（原型提交 `91cd749ce8`）：3 个文件 / 33 行** —— `apps/server/src/storageCleanup.ts`（+10）、`apps/server/src/storageCleanup.test.ts`（+18）、`apps/server/src/binCli.ts`（+5 注册行）；其余全部在 `packages/ext/` 与 `apps/*/src/ext/`。`hooks/commit-msg` 672 行为 fork 自带工具，按决策 0005 不计核心预算。

**P1 worktree 切片收口实测（`834a842fab`）：4 个文件 / 35 行** —— 上述 3 个文件合计 33 行 + `apps/server/src/server.ts`（+2，`extRpcRouteLayer` import 与 `layerMakeRoutes` 注册）；`tests/e2e/` 与 `tests/helpers/` 为 fork 自建 L4 测试目录（上游 `v0.1.17` 不存在 `tests/`），按决策 0006 不计核心预算。

**P2 bot + P3 team 合并收口实测（2026-12-21）：核心触点仍 4 个文件 / 35 行，新增 0 行** —— bot 与 team 只改 ext 写域内的 `packages/ext/src/store/sqlite.ts`（追加 ext_bot / ext_team 表建表 hook）、`apps/server/src/ext/cli.ts` 与 `apps/server/src/ext/server.ts`（方法表 / service 分支 / 错误映射），核心 `apps/server/src/server.ts`、`binCli.ts`、`storageCleanup*` 无 diff、核心代码无 bot / team 字样。

**P4 web-entry 收口实测（2026-12-21）：核心触点 5 个文件 / 37 行（≤5 / ≤200 预算上限）** —— 在既有 4 文件 / 35 行基础上，仅 `apps/web/src/components/AppSidebarLayout.tsx`（+2 行：import `ExtSidebarPanel` 与 `<ThreadSidebar />` 后挂载 `<ExtSidebarPanel />`）；P4 其余代码全在 `apps/web/src/ext/**`，不新造 RPC，不改上游 `components/ui` 与主题。后续核心文件预算已满，新增核心触点需先腾挪或评估。

## 五个假设的核实结果

### 1. 编排引擎的 turn 起止事件是否已对外可订阅 — 是，0 核心改动

- 事件流：`EventSinkV2.stream({ threadId?, eventType?, afterSequence?, throughSequence?, bounded? })`（`apps/server/src/orchestration-v2/EventSink.ts:271`，实现 `:1364`）——Effect `Stream`，回放 + 实时订阅，可按 thread 或事件类型过滤。
- 相关事件：`run.created` / `run.updated`（携带完整 `OrchestrationV2Run`，含 `status`）/ `run.output-submitted`（`packages/contracts/src/orchestrationV2.ts:2541 / 2546 / 2556`）。
- 起止判定：`OrchestrationV2RunStatus` = `preparing | queued | starting | running | waiting | completed | interrupted | failed | cancelled | rolled_back`（contracts `:830-841`）。
- 发起 turn：`OrchestratorV2.dispatch(command)`（`Orchestrator.ts:530`，服务类 `:689`）；命令 `message.dispatch`（contracts `:3872`）自带 `createdBy: user|agent|system`、`creationSource: web|mobile|mcp|provider|server`（`:104-114`）、`senderThreadId`、`scheduledTaskId`、`dispatchMode`、`workspaceStrategy` 等。
- 对外：WS 已有 `orchestration.subscribeThread` / `subscribeShell` / `dispatchCommand`（contracts `:4436-4460`）；CLI `t3 thread` 与 MCP `t3_thread_send` / `t3_thread_wait` 均走同一套。
- 结论：扩展层以 Effect `Context.Service` 直接消费 `EventSinkV2` 与 `OrchestratorV2`；bot 被唤醒、回执监听都不需要改核心。

### 2. “共享 worktree 永不删”怎么实现 — 不是独立实体，是多 thread 指向同一路径

- 数据形态：worktree 只是 thread 的字段 `worktreePath`（`OrchestrationV2AppThread` contracts `:607`，`ThreadShell` `:2725`，投影列 `projection_threads.worktree_path`，`Migrations/005_Projections.ts:27`）。**核心库里没有 worktree 表、没有 worktree 实体/ID**。
- 多对一：启动契约允许 `existing_worktree { worktreePath, branch }`（contracts `:921-932`）与 `worktree`（`:905-920`）；服务端 `worktreeIsShared` 会扫全部 thread 绑定判断路径是否已被占用（`ThreadLaunchService.ts:673`），已有 worktree 的 thread 再走 worktree 策略时复用原目录（`:1965-1983`）。
- 清理分组：`storageCleanup.ts` 的 `cleanWorktrees`（`:1438`）把 `worktreePath != null` 的 thread 按 canonical 路径 `Map.groupBy` 成组；同路径多 thread 且找不到唯一合法 owner（`worktreeOwner` `:257`，只认完整 subagent / sideChat 链）→ `keep("shared by N threads")`（`:1821`）；lease 内二次复查 `latestElsewhere` 再拦一次（`:1905`）。
- 用户文档口径 “shared worktrees are never removed”（`docs/user/project-settings.md:43`）即上述逻辑。
- 对 P1 的影响：worktree 升级成独立实体 = 扩展库自建 `ext_worktree` 表（id / path / projectId / parentId / protected / owner），用核心 threadId 做逻辑关联，**不改核心**。核心唯一要碰的是“受保护位进入清理谓词”。

### 3. worktree 自动清理的谓词在哪 — `apps/server/src/storageCleanup.ts`

- 入口：`cleanWorktrees`（`:1438`）→ `inspectCheckout`（`:1558`）→ 候选循环（`:1700–2440`）→ 实际删除 `removeLinkedWorktree`（`:2442`）；定时由 `sweep`（`:2759`）/`start`（`:2918`）驱动。
- keep 判定是线性 if 链，顺序大致：共享（`:1821`）→ 项目不可用 → thread 非空闲（运行中/待处理）→ 无分支 → 分支不一致 → 有终端 → settle 脚本 → 刚 settle → 规则是否到期（`worktreeAfterDays` / `worktreeSettledAfterDays` / `worktreeOnMerge` / `worktreeUnchanged` / `worktreeOnDelete`）→ lease 内复查（项目根、最新绑定、终端、outbox、设置）。
- 改法（核心唯一插入）：在该 if 链靠前位置插 `if (protected) return keep("protected");`，保护位数据来自扩展库/扩展包导出的只读查询；1 个文件、≤10 行、无 bot/team 字样。

### 4. 核心持久化与迁移链 — 可另开独立库文件，0 核心改动

- 单库：`statev2.sqlite` 在 stateDir（`baseDir/userdata`，dev 为 `baseDir/dev`），`apps/server/src/config.ts:149-157`。
- 迁移：手写清单数组在 `apps/server/src/persistence/Migrations.ts`（`migrationManifest` `:486`，`BUILD_MIGRATION_HEAD` `:557`，`FIRST_V2_MIGRATION_ID = 55` `:555`），文件 `persistence/Migrations/NNN_Name.ts`，当前最新 `164_ProviderThreadNativeIdIndex`；V2 大表由 `055_OrchestrationV2` 从 `Migrations/OrchestrationV2/*` 合并建表。
- 防降级：`databaseMigrationHead.ts:44` 拒绝“库里的迁移号 > 本 build 头号”的启动。
- 对扩展友好的既有事实：`serverInternalPaths.ts:24` 把 stateDir 下所有 `*.sqlite` 屏蔽在客户端文件读取之外；`server-owner.sqlite`（`serverOwnership.ts:220`）独占锁只管这一个文件。
- 结论：扩展库放 `stateDir/ext/ext.sqlite` 完全可行、不进核心迁移链；schema 版本自管（如 `PRAGMA user_version` 或自建 `ext_migrations` 表）。注意：核心备份/清理逻辑不会自动带上 ext.sqlite，备份策略由 fork 自己定。

### 5. 权限 / 审批闸门与写操作的接入点

- 权限模式：thread 级 `runtimeMode`（Supervised / Auto-accept edits / Auto / Full access，`docs/user/permission-modes.md`），由 `RuntimePolicy.ts` 映射为各 provider 的 `approvalPolicy`（`:66 / :92 / :240`）。
- 审批请求是 provider 侧的 runtime request：事件 `runtime-request.updated`（contracts `:2601`）、应答命令 `runtime-request.respond`（`:4012`）、逻辑在 `RuntimeRequestService.ts`；待审批投影表 `projection_pending_approvals`（`005_Projections.ts:95`）。“始终允许 T3 工具”是 Codex 专属（`settings.ts:1467 / :1763`，`CodexAdapter.ts:7295-7376`）。
- RPC 授权：`clientRpcPermissions.ts:21` 的 `CLIENT_GUARDED_RPC_SCOPES` + `auth/RpcAuthorization.ts`（406 行）；新增原生 WS RPC 要动 `contracts/rpc.ts`（`WS_METHODS` `:541`，281 个 `Rpc.make`）与 `apps/server/src/ws.ts`。**扩展的 RPC 不走这里**，走 ext 自有路由，在 `server.ts` 的 `layerMakeRoutes`（`:991`）插 1 行。
- 合并 / 关闭 / 评论 / 删除的真实入口（均为 agent 可直接调用的 MCP 工具，无业主闸门）：
  - `pull_request_merge`（`mcp/toolkits/pullRequests/tools.ts:916`）、`pull_request_update`（`:836`）、`pull_request_respond`（`:862`）、`pull_request_review`（`:895`）
  - `comment_on_issue`（`mcp/toolkits/issues/tools.ts:310`）、`set_issue_state`（`:333`）
  - 删工作区：`removeLinkedWorktree`（`storageCleanup.ts:2442`）；删 worktree 的 WS 入口 `vcs.removeWorktree`（`rpc.ts:604`）
  - 工具总装：`McpHttpServer.ts`（imports `:82-130`）；只读白名单 `ClaudeAdapter.ts:3003`；呈现表 `packages/shared/src/t3McpToolPresentation.ts:426`
- 结论：核心没有“业主写操作闸门”这类通用审批扩展点。闸门只能做成扩展自己的：`ext.sqlite` 里的 pending approval 队列 + UI/CLI/消息通知业主 + 需闸门的动作包成 `ext` 工具（handler 先建审批，批准后再调核心能力）。provider 侧权限模式照旧管 shell/文件。

## 核实后发现的现成能力（影响 bot / team 设计）

- 已有的多 agent 原语：MCP `delegate_task` / `task_status` / `task_cancel`（`mcp/toolkits/orchestrator/tools.ts:94 / 108 / 123`）、`create_threads`（`:231`）、`t3_thread_send` / `t3_thread_wait` / `t3_thread_interrupt`（`:291 / 304 / 318`）、`t3_thread_launch`（`project/tools.ts:163`）、`t3_worktree_handoff`（`worktree/tools.ts:30`）。
- thread 间消息带来源语义（`senderThreadId`、`createdBy: agent` + `creationSource: server`，`contracts:825`），系统负责给消息加来源说明 `withMessageSenderNote`（`contracts:765-789`）。
- `apps/server/src/workflows/` 已有自己的 workflow 引擎（定义文件、步骤、运行、恢复、取消；`contracts/workflow.ts`）——agent team 的设计要先避开/复用它与 `delegate_task` 的重叠，不是从零。
- CLI 子命令注册是懒加载表：`apps/server/src/binCli.ts:220-227`（`project` / `thread`），加 `bot` / `team` 子命令在这里插 1~2 行。
- 扩展接服务层的位置：`apps/server/src/server.ts` 的 `layerMakeRoutes`（`:991`）/ layer 组合区，用于挂 ext 的 HTTP/WS 路由与启动钩子。

## 修正后的预算表

| 项                     | 原预算  | 核实后            | 说明                                                                                                                                                                               |
| ---------------------- | ------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 turn 发起 / 事件出口 | ≤100 行 | **0 行**          | 用 `EventSinkV2.stream` + `OrchestratorV2.dispatch`                                                                                                                                |
| 2 worktree 清理保护位  | ≤50 行  | **1 文件 ≈10 行** | `storageCleanup.ts` keep 链插 1 个判断                                                                                                                                             |
| 3 共享契约可选字段     | ≤30 行  | **0 行**          | `createdBy` / `creationSource` / `senderThreadId` 已有                                                                                                                             |
| 4 持久化               | —       | **0 行**          | `ext/ext.sqlite` 独立库                                                                                                                                                            |
| 新发现：MCP 工具注册   | 未计    | 视方案            | 挂原生 MCP 工具要碰 `McpHttpServer.ts` + `ClaudeAdapter.ts` 白名单 + `t3McpToolPresentation.ts`（3 文件，踩 5 文件预算）；建议先只走 CLI + ext 自有路由，MCP 挂载做成 1 处单点注册 |
| 新发现：ext 路由挂载   | 未计    | **1 文件 1~2 行** | `server.ts` `layerMakeRoutes`                                                                                                                                                      |
| 新发现：CLI 子命令     | 未计    | **1 文件 1~2 行** | `binCli.ts` 懒加载表                                                                                                                                                               |

## 对既有设计的修正

1. **worktree 不是实体**：上游只有 `thread.worktreePath` 字段。P1 的“独立实体、父子、归属保护位”全部由 `ext_worktree` 表实现；核心只留“受保护即不清理”一个插入点。
2. **bot 唤醒已有通路**：`message.dispatch` + `creationSource:"server"` + `senderThreadId`，无需新契约字段、无需改 turn 流程。
3. **回执不用轮询**：订阅 `run.updated`（`completed / failed / interrupted / cancelled`）与 `run.output-submitted`，状态与结构化输出都在事件里。
4. **团队功能别重复造**：核心已有 `delegate_task` / `t3_thread_send` / `workflows`；team 的差异点（任务板、回执协议、业主闸门、多 bot 协作）要在它们之上定义，而不是另起一套调度。
5. **审批闸门只能是扩展自己的**：核心的 `runtime-request.respond` 是 provider 审批流，没有给扩展动作用的通用钩子。

## 仍待拍板（不阻塞下一步）

- Bot 聊天形态：1 条长驻 thread 还是 1:N chats（建议照 Orca 1:N）。
- Team lead 只能是 bot 还是本人也可以（建议两者）。
- 扩展库文件确认放 `stateDir/ext/ext.sqlite`（随环境走；核心备份不自动带）。
- 是否要 HTTP 入站口（类似 Orca `/inject`；默认不要）。

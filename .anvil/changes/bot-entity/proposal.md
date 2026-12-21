---
updated: 2026-12-21
---

# bot-entity

## Problem Statement

P2 目标：把 bot 做成扩展层一等公民。当前扩展层只有 worktree 实体；bot 尚无可登记身份、无家目录与持久记忆、无信箱，也没有写操作审批闸门。脚本、后续 Web 与 owner 无法经 CLI 或扩展 RPC 管理 bot；破坏性写操作缺少先审批后生效的闸门。需要在不突破核心改动预算（核心文件零改动）、不 mock 外部服务的前提下，补齐身份 / 家目录 / 记忆 / 信箱 / 唤醒回执 / 审批闸门的可运行实体与双入口。

## Solution

按 0003 决策的垂直模块方向新增 `bot` 域：`domain/bot.ts`（纯类型、opType 白名单、id 生成、工具名归一）→ `store/bot.ts`（低层 CRUD，挂共享 `ext.sqlite`）→ `service/bot.ts`（业务唯一入口：校验、信箱状态流转、记忆与 outbox 文件读写、审批状态机、typed error）。CLI 新增 `t3 ext bot` 命令组，扩展 RPC 新增 18 个 `bot.*` 方法，两入口共用同一 service。共享底座只做最小挂接：`sqlite.ts` 的 `SCHEMA` 追加三张 `IF NOT EXISTS` 表；`cli.ts` 注册 bot 命令组；`server.ts` 注册方法表、`callService` 分支与三类 404 错误映射。核心文件 `server.ts` / `binCli.ts` / `storageCleanup*` 零改动。

## User Stories

1. 作为 owner，我想要用 CLI 登记 bot 身份（名称、角色、模型、工具子集），查看、列出并删除 bot，以便把 bot 纳入扩展层管理。
2. 作为 owner / 脚本，我想要给 bot 追加持久记忆笔记并读回，记忆落在 bot 自己的家目录文件里，不进核心库。
3. 作为调用方，我想要给 bot 派消息、标记唤醒、记录回复与回执、归档信箱消息，并关联原生 thread id 字符串。
4. 作为 owner，我想要合并 / 关闭 / 评论 / 删分支 / 删文件 / 清工作区这类写操作先入审批队列，可提交、列表、查看、批准、拒绝、撤回；批准前不标记为已生效。
5. 作为脚本 / 后续 Web 客户端，我想要经扩展自有 RPC `bot.*` 完成上述管理，复用既有认证、scope、信封与错误码约定。
6. 作为维护者，我想要身份校验、状态流转、not-found 与文件语义只在 bot-service 一处决定，CLI 与 RPC 不复制业务规则，以便跟随上游时扩散面最小。

## Implementation Decisions

**架构梳理（二·3 起手，均带代码定位）**

- ① 入口 / 路由：CLI 子命令树在 `apps/server/src/ext/cli.ts`，`extCommand` 既有 `worktreeCommand` 旁追加 `botCommand`；RPC 单端点 `POST /ext/rpc` 在 `apps/server/src/ext/server.ts`，`METHOD_TABLE` 追加 `bot.*` 条目，`callService` switch 追加对应分支。
- ② 涉及模块：`bot`（纯实体，`packages/ext/src/domain/bot.ts`）、`bot-store`（`packages/ext/src/store/bot.ts`）、`bot-service`（`packages/ext/src/service/bot.ts`）、共享 `ext-store`（`packages/ext/src/store/sqlite.ts` 仅追加建表）、`ext-cli`（`apps/server/src/ext/cli.ts`）、`ext-host`（`apps/server/src/ext/server.ts`）。
- ③ 共享面：`ext.sqlite` 唯一写入方仍是 `ext-store`；bot 三张表挂进既有 `SCHEMA`，`IF NOT EXISTS` 幂等；家目录 `<stateDir>/ext/bots/<botId>/` 由 service 读写（`memory.json`、`outbox/<msgId>.json`）；CLI 与 RPC 共调 `bot-service`，store 的业务调用方只有 service。
- ④ 共享面直接调用方与守卫：复用既有 `EnvironmentAuth.authenticateHttpRequest` 与 scope 常量（读 `orchestration:read`、写 `orchestration:operate`）；复用既有 `validateParams` 结构 / 类型校验（新增 `stringArray` kind）与固定错误顺序；复用 `ServerConfig.stateDir` 注入与 `core-config.deriveServerPaths` CLI 推导；请求体 1 MiB 上限沿用核心 `layerApiBodyLimit`。
- ⑤ 依赖方向 / 数据流：`bot` ← `bot-store` ← `bot-service` ← `ext-cli` / `ext-host`；`bot-store` 依赖 `ext-store` 的 `ExtStore` 句柄；`ext-host` 另依赖核心认证 / 配置；不反向依赖核心运行时编排器。
- ⑥ 必须动 / 不能动（红线）：必须动的是 `bot` 域三新文件、`ext-cli` 与 `ext-host` 的 bot 挂接、`ext-store` schema 追加；不能动核心 `server.ts` / `binCli.ts` / `storageCleanup*`，不改 `statev2.sqlite` 迁移链，核心代码不出现 bot 业务字样。
- ⑦ 旧句考古：overview 第 3 章「bot 一等公民」与第 6 章实体表（Bot / Bot 信箱消息 / 审批项）为既有认域结论；本批把这些实体从「只给可见性」落到可运行代码与测试。

**四问**

1. **复用清单**：复用 `openExtStore` / `ExtPaths` / `ExtStore` 与 WAL 模式、既有 `effect/cli` 命令树与 `baseDirFlag` / `jsonFlag` / `resolveStateDir` / `failBotError`、既有 RPC 信封 / scope 常量 / `validateParams` / 错误映射、既有 L4 辅助 `extCliHelper`（追加 `runExtBot`）与 `extHttpServer`（既有复用）。
2. **不碰清单**：不改核心 `server.ts` / `binCli.ts` / `storageCleanup*`；不改 `statev2.sqlite` schema 与迁移；不改既有 worktree 行为与既有测试；不挂 T3 原生 MCP 工具；不新增第三方依赖。
3. **新建理由**：新建 `bot-service` 是因为 CLI 与 RPC 需要同一套身份校验 / 状态机 / 记忆与 outbox 文件语义；新建 `bot-store` 是把 bot 低层 CRUD 与 worktree 低层持久化分开，保持域垂直切分；新建 `bot` domain 收口 opType 白名单与 id 格式。
4. **改动模块 + 依赖方向**：新增 `bot`（纯类型）、`bot-store`（依赖 domain + ext-store）、`bot-service`（依赖 domain + bot-store + ext-store）；`ext-cli` / `ext-host` 依赖 `bot-service`；`ext-store` 仅追加建表，不改既有 worktree 持久化函数。

**契约封口**

- **owner 划分（唯一决定者）**：`bot-service` 是唯一业务 API，唯一决定身份校验、信箱 / 审批状态流转、not-found 文案、记忆笔记与 outbox 命令文件读写、工具归一与 opType 白名单校验；`bot-store` 只做 INSERT / 等值读取 / 字段更新 / 删除与家目录路径推导，不导出同名业务函数、不决定校验 / 状态机 / not-found；`ext-cli` 只解析 flag 与输出文本 / JSON；`ext-host` 只做信封 / params 结构与类型校验、认证与 scope 调用、方法分发、错误码映射。
- **bot-service 对外函数**：`listBots` · `getBotById` · `createBot` · `updateBotById` · `removeBot` · `listBotMemory` · `rememberBot` · `dispatchToBot` · `listBotMessageRecords` · `markWaking` · `replyToBot` · `archiveMessage` · `submitApproval` · `listApprovalRecords` · `getApprovalById` · `approveApproval` · `rejectApproval` · `withdrawApproval`；typed error：`BotNotFoundError` / `BotMessageNotFoundError` / `ApprovalNotFoundError` / `BotValidationError` / `ApprovalInvalidStateError`。
- **连接生命周期**：每个公开函数按 `stateDir` 调 `openExtStore`，`try / finally` 关闭，不持有跨请求长连接；CLI 与 server 进程各自独立打开 `ext.sqlite`（WAL），不共享句柄。
- **stateDir 归属**：沿用 worktree 域约定——`core-config.deriveServerPaths` 是唯一推导规则；`ext-host` 读注入的 `ServerConfig.stateDir`；`ext-cli` 解析 `--base-dir` / `T3CODE_HOME` 后推导，不拼目录字面量、不探测活动 server。
- **审批闸门语义**：六类 opType（`merge / close / comment / delete_branch / delete_file / clean_worktree`）提交即 `pending`；只有 `pending` 可批准 / 拒绝 / 撤回；决定只写状态与 `decidedAt`，本切片不执行真实写操作，也不把审批项标记为已生效。
- **唤醒 / 回执边界**：派发在 `outbox/<msgId>.json` 落地 `queued` 命令；`wake` 置 `waking`；回复后原消息记 `replied` 与 `receiptAt`。本切片不直连 `OrchestratorV2.dispatch` / `EventSinkV2.stream`，不起常驻桥接进程；outbox 文件是 core-bridge 后继对接的本地落地形态。
- **RPC 错误码**：`unauthenticated` 401；`insufficient_scope` 403；`unknown_method` 404；`bot_not_found` 404；`bot_message_not_found` 404；`approval_not_found` 404；`invalid_request` 400（坏 JSON / 缺 method / params 类型或必填不符 / `BotValidationError` / `ApprovalInvalidStateError`）；`internal_error` 500；413 为 middleware 例外。

## Testing Decisions

- **测外部行为**：真实临时 `stateDir`、真实 `ext.sqlite`、真实家目录文件；验证身份增删改查、记忆读写、信箱流转与回执、审批状态机、表结构与跨 bot 隔离；不 mock `node:sqlite`。
- **测缝**：service 单测真实 temp stateDir；CLI 走真实 `effect/cli` 进程内解析；RPC 走真实 `HttpRouter` 装配 + 真实认证 / socket；L4 用真实 CLI 子进程与真实 serve 子进程（esbuild 打包真实入口起独立 Node 进程），token 由真实 CLI 子进程签发。
- **同类先例**：`worktree.test.ts`、`cli.test.ts`、`server.test.ts`、`ext-rpc.e2e.test.ts`、`tests/e2e/ext-rpc-http.e2e.test.ts`。
- **失败面**：空名称 / 空记忆文本 / 空消息文本被拒；未知 opType 被拒；非 pending 审批二次决定被拒；跨 bot 消息 / 审批 not-found；RPC 未认证 / 缺 scope / 未知方法 / 坏类型都回错误信封而不 500；既有 worktree 测试不回归。

## Out of Scope

- 不直连核心运行时编排器（`OrchestratorV2.dispatch` / `EventSinkV2.stream`），不起常驻桥接进程；outbox 对接属后继 core-bridge 切片。
- 不执行真实 git / 工作区写操作；审批闸门只记录状态，不触发合并 / 关闭 / 删分支等动作。
- 不做 bot 的 Web 界面（P4）、不做 agent team 域（P3）、不挂原生 MCP 工具面。
- 不改核心 `server.ts` / `binCli.ts` / `storageCleanup*`、不改 `statev2.sqlite` 迁移链、不改既有 worktree 行为。
- 不新增第三方依赖；`pnpm-lock.yaml` 环境噪声不提交。

## Further Notes

- `bot.update` 仅经 RPC 暴露；CLI 本切片不提供 update 子命令，后继按需补。
- 类型检查 `vp run check` 在本机因平台包 / astro 缺失可能跑不通；不伪造绿，结论记入变更说明与 overview 第 5 章「待验」。
- 本变更夹不归档进 `archive/`，随 P2 切片验收后按流程归档。

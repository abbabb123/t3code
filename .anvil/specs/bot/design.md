---
updated: 2026-12-21
---

# bot 域 · 设计

## 模块边界

**模块级写域 glob 的唯一出处。** 第 6 列写模块独有边界；域级不变量在 `spec.md`，两处不重复。

| 模块          | 职责                                                                                                                                                       | 对外接口                                                                                                                                                                                                                                                                                                                                                               | 写域 glob                          | 依赖方向                                                               | 不变量                                                                                                                        |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `bot`         | bot / 信箱 / 审批实体类型、opType 枚举、id 生成、工具名去重                                                                                                | `BotRecord` · `BotMessageRecord` · `ApprovalRecord` · `BOT_OP_TYPES` · `BotOpType` · 状态联合类型 · `newBotId` · `newMessageId` · `newApprovalId` · `newMemoryNoteId` · `isBotOpType` · `trimTools`                                                                                                                                                                    | `packages/ext/src/domain/bot.ts`   | 无（纯类型 / 纯函数）                                                  | 不碰 IO、不引用核心；工具名 trim 去重；opType 白名单在此收口                                                                  |
| `bot-service` | bot 业务唯一入口：身份校验、信箱状态流转、唤醒 / 回执记录、记忆与 outbox 文件读写、审批闸门状态机、not-found typed error；每次调用独立 open + close 独立库 | `listBots` · `getBotById` · `createBot` · `updateBotById` · `removeBot` · `listBotMemory` · `rememberBot` · `dispatchToBot` · `listBotMessageRecords` · `markWaking` · `replyToBot` · `archiveMessage` · `submitApproval` · `listApprovalRecords` · `getApprovalById` · `approveApproval` · `rejectApproval` · `withdrawApproval` · 五类 typed error · 输入 / 补丁类型 | `packages/ext/src/service/bot.ts`  | `bot` + `bot-store` + `ext-store`                                      | 不把 `ExtStore` 句柄泄给调用方；校验 / 状态机 / not-found / 记忆与 outbox 文件语义只在此层；store 不导出同名业务函数          |
| `bot-store`   | bot 身份 / 信箱 / 审批低层持久化，挂共享 `ext.sqlite`；家目录路径推导                                                                                      | `botHomeDir` · `insertBotRecord` · `listBots` · `getBot` · `updateBot` · `deleteBotRecord` · `insertBotMessage` · `listBotMessages` · `getBotMessage` · `updateBotMessage` · `deleteBotMessages` · `insertApproval` · `listApprovals` · `getApproval` · `updateApproval` · `deleteBotApprovals` · 过滤 / 补丁类型                                                      | `packages/ext/src/store/bot.ts`    | `bot` + `ext-store`（`ExtStore` 句柄）                                 | 只做 INSERT / 等值读取 / 字段更新 / 删除；不做校验、状态机、幂等、not-found 文案；家目录路径由 `store.paths.dir` 推导         |
| `ext-store`   | 扩展独立库连接、共享 schema；bot 三张表以最小建表 hook 挂入既有 `SCHEMA`                                                                                   | `openExtStore` · `ExtPaths` · `ExtStore`                                                                                                                                                                                                                                                                                                                               | `packages/ext/src/store/sqlite.ts` | `bot` 类型 + Node 内置模块                                             | 只有它写 `ext.sqlite`；bot 表只追加 `CREATE TABLE IF NOT EXISTS`，不改既有 `ext_worktree` 列与清单派生                        |
| `ext-cli`     | `t3 ext bot` 子命令树薄接线，解析参数与文本 / JSON 输出；经 service 调业务；stateDir 经 `core-config.deriveServerPaths` 推导                               | `extCommand`（bot 子组注册）                                                                                                                                                                                                                                                                                                                                           | `apps/server/src/ext/cli.ts`       | `bot-service` + `effect/cli` + 核心 `config` / `os-jank`               | 不写 SQL、不承载业务规则；`--base-dir` 显式覆盖缺省；复用既有 `baseDirFlag` / `jsonFlag` / `resolveStateDir` / `failBotError` |
| `ext-host`    | 扩展 RPC 单端点 `POST /ext/rpc`：认证、按方法 scope 授权、`params` 结构 / 类型校验、方法分发与错误映射；新增 `bot.*` 方法注册与 `callService` 分支         | `extRpcRouteLayer`（bot 方法表与分支）                                                                                                                                                                                                                                                                                                                                 | `apps/server/src/ext/server.ts`    | `bot-service` + 核心 `EnvironmentAuth` / `ServerHttp` / `ServerConfig` | 不直读写 store；只使用注入的 `ServerConfig.stateDir`；复用既有信封、scope 常量与错误映射顺序                                  |

## 数据 / 接口契约

### 实体类型（`domain/bot.ts`）

- `BotRecord`：`id: string`（`bot_<8 位十六进制>`）· `name: string` · `role: string | null` · `model: string | null` · `tools: ReadonlyArray<string>` · `createdAt: string` · `updatedAt: string`（ISO 时间）。
- `BotMessageRecord`：`id: string`（`msg_<8 位十六进制>`）· `botId: string` · `direction: "inbound" | "outbound"` · `kind: "dispatch" | "reply"` · `status: "pending" | "replied" | "archived"` · `text: string` · `replyToId: string | null` · `threadId: string | null`（原生 thread id 字符串，不解析）· `wakeupState: "queued" | "waking" | "replied" | null` · `receiptAt: string | null` · `createdAt: string` · `updatedAt: string`。
- `ApprovalRecord`：`id: string`（`apr_<8 位十六进制>`）· `botId: string | null` · `opType: BotOpType` · `target: string` · `payload: string | null` · `status: "pending" | "approved" | "rejected" | "withdrawn"` · `createdAt: string` · `updatedAt: string` · `decidedAt: string | null`。
- `BOT_OP_TYPES`：`merge` · `close` · `comment` · `delete_branch` · `delete_file` · `clean_worktree`；`isBotOpType(value)` 窄化；`trimTools(tools)` 去空串、去重、保持顺序。
- 记忆笔记（service 导出）：`MemoryNote = { id: string; at: string; text: string }`，id 前缀 `mem_`。

### `bot-service` 函数契约

- `listBots(stateDir)`：按 `createdAt, id` 顺序返回全部 bot。
- `getBotById(stateDir, botId)`：未登记抛 `BotNotFoundError`（`bot not found: <id>`）。
- `createBot(stateDir, { name, role?, model?, tools? })`：名称 trim 后非空，空抛 `BotValidationError`；tools 经 `trimTools`；建记录、建家目录 `outbox/`、写初始 `memory.json`；返回记录。
- `updateBotById(stateDir, botId, patch)`：未登记抛 `BotNotFoundError`；空串名称拒绝；只写传入字段，`role / model` 传 `null` 清空，tools 重新归一；返回更新后记录。
- `removeBot(stateDir, botId)`：未登记抛 `BotNotFoundError`；删消息、审批、记录并递归删家目录。
- `listBotMemory(stateDir, botId)`：未登记抛 `BotNotFoundError`；读家目录 `memory.json` 笔记（损坏按空记忆处理，不阻断信箱 / 审批）。
- `rememberBot(stateDir, botId, text)`：文本 trim 非空；追加笔记写回 `memory.json`；返回新笔记。
- `dispatchToBot(stateDir, botId, { text, threadId? })`：文本非空；建 inbound `pending / queued` 消息并写 outbox 命令文件；返回消息。
- `listBotMessageRecords(stateDir, botId, status?)`：未登记抛 `BotNotFoundError`；按状态可选过滤，按 `createdAt, id` 排列。
- `markWaking(stateDir, botId, messageId)`：bot 与消息须同属，否则抛 `BotMessageNotFoundError`；置 `wakeupState: waking` 并刷新 outbox 文件。
- `replyToBot(stateDir, botId, { replyToId, text, threadId? })`：只能回复 inbound 派发消息，否则抛 `BotValidationError`；建 outbound `replied` 回复记录，关联 `replyToId`；原消息置 `replied / replied` 并写 `receiptAt`；返回 `{ reply, original }`。
- `archiveMessage(stateDir, botId, messageId)`：归属校验同上；置 `status: archived`，保留既有唤醒态与回执。
- `submitApproval(stateDir, { botId?, opType, target, payload? })`：`opType` 须在白名单，否则抛 `BotValidationError`；target trim 非空；带 `botId` 时校验该 bot 存在；建 `pending` 审批。
- `listApprovalRecords(stateDir, { status?, botId? })`：按可选过滤，按 `createdAt, id` 排列。
- `getApprovalById(stateDir, approvalId)`：不存在抛 `ApprovalNotFoundError`。
- `approveApproval / rejectApproval / withdrawApproval(stateDir, approvalId)`：不存在抛 `ApprovalNotFoundError`；非 `pending` 抛 `ApprovalInvalidStateError`（`approval <id> is <status>, not pending`）；置状态并写 `decidedAt`。
- 每次调用 `openExtStore` → use → `close`，不跨调用持有 store 句柄。

### `ext-store` 持久化（bot 三张表）

数据库文件仍为 `<stateDir>/ext/ext.sqlite`，WAL 模式；bot 表追加在既有 `SCHEMA`，`IF NOT EXISTS` 幂等建表：

| 表                 | 关键列                                                                                                                                                                                                                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ext_bot`          | `id TEXT PRIMARY KEY` · `name TEXT NOT NULL` · `role TEXT` · `model TEXT` · `tools_json TEXT NOT NULL DEFAULT '[]'` · `created_at TEXT NOT NULL` · `updated_at TEXT NOT NULL`                                                                                                                 |
| `ext_bot_message`  | `id TEXT PRIMARY KEY` · `bot_id TEXT NOT NULL` · `direction TEXT NOT NULL` · `kind TEXT NOT NULL` · `status TEXT NOT NULL` · `text TEXT NOT NULL` · `reply_to_id TEXT` · `thread_id TEXT` · `wakeup_state TEXT` · `receipt_at TEXT` · `created_at TEXT NOT NULL` · `updated_at TEXT NOT NULL` |
| `ext_bot_approval` | `id TEXT PRIMARY KEY` · `bot_id TEXT` · `op_type TEXT NOT NULL` · `target TEXT NOT NULL` · `payload TEXT` · `status TEXT NOT NULL` · `created_at TEXT NOT NULL` · `updated_at TEXT NOT NULL` · `decided_at TEXT`                                                                              |

- `bot-store` 函数为纯低层：INSERT 不生成业务默认值；UPDATE 只写传入字段，未命中返回 `null`；不做校验 / 状态机 / not-found 文案。
- 家目录：`<stateDir>/ext/bots/<botId>/`；`memory.json` 结构 `{ notes: MemoryNote[] }`；`outbox/<msgId>.json` 结构 `{ version, messageId, botId, text, threadId, wakeupState, createdAt }`。

### 唤醒 / 回执与 core-bridge 边界

- 派发时 outbox 落地一条 `queued` 命令；`wake` 刷新为 `waking`；回复后原消息对应 outbox 记 `replied`。
- **本切片不直连核心运行时编排器**：不调用 `OrchestratorV2.dispatch` / `EventSinkV2.stream`，也不起常驻桥接进程；outbox 命令文件是 core-bridge 后继订阅 / 派发的本地落地形态。后继 core-bridge 接通后，按 outbox 文件唤醒 bot 并回流事件，本切片的消息记录与回执语义不变。

### CLI 命令面

- `t3 ext bot list [--base-dir <dir>] [--json]`
- `t3 ext bot show <bot-id> [--base-dir <dir>] [--json]`
- `t3 ext bot create [--name <n>] [--role <r>] [--model <m>] [--tools <a,b>] [--base-dir <dir>] [--json]`
- `t3 ext bot rm <bot-id> [--base-dir <dir>] [--json]`
- `t3 ext bot memory list <bot-id> [--base-dir <dir>] [--json]`
- `t3 ext bot memory add <bot-id> <text> [--base-dir <dir>] [--json]`
- `t3 ext bot msg list <bot-id> [--status <s>] [--base-dir <dir>] [--json]`
- `t3 ext bot msg dispatch <bot-id> <text> [--thread <threadId>] [--base-dir <dir>] [--json]`
- `t3 ext bot msg wake <bot-id> <message-id> [--base-dir <dir>] [--json]`
- `t3 ext bot msg reply <bot-id> <message-id> <text> [--thread <threadId>] [--base-dir <dir>] [--json]`
- `t3 ext bot msg archive <bot-id> <message-id> [--base-dir <dir>] [--json]`
- `t3 ext bot approval list [--status <s>] [--bot <id>] [--base-dir <dir>] [--json]`
- `t3 ext bot approval submit <op-type> <target> [--bot <id>] [--payload <p>] [--base-dir <dir>] [--json]`
- `t3 ext bot approval get <id> [--base-dir <dir>] [--json]`
- `t3 ext bot approval approve <id> [--base-dir <dir>] [--json]`
- `t3 ext bot approval reject <id> [--base-dir <dir>] [--json]`
- `t3 ext bot approval withdraw <id> [--base-dir <dir>] [--json]`
- `--base-dir` 缺省取 `~/.t3`（经 `os-jank.resolveBaseDir` 解析，`T3CODE_HOME` 可覆盖），状态目录固定 `<baseDir>/userdata`，由 `core-config.deriveServerPaths` 推导；CLI 不自行拼 stateDir。
- `bot.update` 仅经 RPC 暴露；CLI 本切片不提供 update 子命令。

### RPC 方法表（`POST /ext/rpc`）

| 方法                    | scope                   | params                                                                          | service 调用 / 成功 result                      |
| ----------------------- | ----------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------- |
| `bot.list`              | `orchestration:read`    | `{}`                                                                            | `listBots` → `{ bots: [...] }`                  |
| `bot.get`               | `orchestration:read`    | `botId: string`                                                                 | `getBotById` → 记录对象                         |
| `bot.create`            | `orchestration:operate` | `name: string`；`role?` / `model?: string`；`tools?: stringArray`               | `createBot` → 新建记录                          |
| `bot.update`            | `orchestration:operate` | `botId: string`；`name?`；`role?` / `model?: stringNull`；`tools?: stringArray` | `updateBotById` → 更新后记录                    |
| `bot.remove`            | `orchestration:operate` | `botId: string`                                                                 | `removeBot` → `{ removed: true }`               |
| `bot.memory.list`       | `orchestration:read`    | `botId: string`                                                                 | `listBotMemory` → `{ notes: [...] }`            |
| `bot.memory.add`        | `orchestration:operate` | `botId: string`；`text: string`                                                 | `rememberBot` → `{ note }`                      |
| `bot.message.list`      | `orchestration:read`    | `botId: string`；`status?: string`                                              | `listBotMessageRecords` → `{ messages: [...] }` |
| `bot.message.dispatch`  | `orchestration:operate` | `botId: string`；`text: string`；`threadId?: string`                            | `dispatchToBot` → 消息记录                      |
| `bot.message.wake`      | `orchestration:operate` | `botId: string`；`messageId: string`                                            | `markWaking` → 消息记录                         |
| `bot.message.reply`     | `orchestration:operate` | `botId: string`；`replyToId: string`；`text: string`；`threadId?: string`       | `replyToBot` → `{ reply, original }`            |
| `bot.message.archive`   | `orchestration:operate` | `botId: string`；`messageId: string`                                            | `archiveMessage` → 消息记录                     |
| `bot.approval.list`     | `orchestration:read`    | `status?: string`；`botId?: string`                                             | `listApprovalRecords` → `{ approvals: [...] }`  |
| `bot.approval.submit`   | `orchestration:operate` | `opType: string`；`target: string`；`botId?` / `payload?: string`               | `submitApproval` → 审批记录                     |
| `bot.approval.get`      | `orchestration:read`    | `id: string`                                                                    | `getApprovalById` → 审批记录                    |
| `bot.approval.approve`  | `orchestration:operate` | `id: string`                                                                    | `approveApproval` → 审批记录                    |
| `bot.approval.reject`   | `orchestration:operate` | `id: string`                                                                    | `rejectApproval` → 审批记录                     |
| `bot.approval.withdraw` | `orchestration:operate` | `id: string`                                                                    | `withdrawApproval` → 审批记录                   |

### 信封与错误码

- 成功：`200 { "ok": true, "result": <service 返回> }`。
- 错误：`{ "ok": false, "error": { "code": "...", "message": "..." } }`：

| HTTP  | code                            | 触发                                                                                                                                     |
| ----- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `401` | `unauthenticated`               | 认证凭证缺失或无效                                                                                                                       |
| `403` | `insufficient_scope`            | 会话 scope 不含方法所需 scope                                                                                                            |
| `404` | `unknown_method`                | 方法不在方法表                                                                                                                           |
| `404` | `bot_not_found`                 | service 抛 `BotNotFoundError`                                                                                                            |
| `404` | `bot_message_not_found`         | service 抛 `BotMessageNotFoundError`                                                                                                     |
| `404` | `approval_not_found`            | service 抛 `ApprovalNotFoundError`                                                                                                       |
| `400` | `invalid_request`               | body 非对象 / method 缺失或非字符串 / params 非对象 / 字段类型或必填不符 / service 抛 `BotValidationError` / `ApprovalInvalidStateError` |
| `413` | （middleware 例外，不要求信封） | 请求体超 1 MiB（`ServerHttp.layerApiBodyLimit`）                                                                                         |
| `500` | `internal_error`                | 认证边界内部错误或未预期兜底                                                                                                             |

### 固定处理顺序

`413` 请求体上限 middleware → `401` 认证 → `400` 信封 / method 缺失或非字符串 → `404` 未知 method → `403` scope → `400` params 结构 / 类型 → service 域校验（`404` not-found / `400` validation 与状态机 / `500` 兜底）。

### stateDir 归属

stateDir 推导规则只归核心 `core-config` 的 `deriveServerPaths`；`ext-host` 只从 `ServerConfig` 读取注入的 `stateDir`；`ext-cli` 只解析 `--base-dir` / `T3CODE_HOME` 后调用 `deriveServerPaths`，不拼目录字面量、不探测活动 server。

## 关键流程

1. owner 执行 `t3 ext bot create`：`ext-cli` 解析 `--base-dir` 与配置 → `bot-service.createBot` 校验名称 / 归一 tools → `bot-store` 写 `ext_bot`，service 建家目录、写初始 `memory.json`。
2. 派发消息：`msg dispatch` → `dispatchToBot` 写 `ext_bot_message`（inbound / pending / queued）并在 `outbox/<msgId>.json` 落地唤醒命令；桥接后继轮询 / 订阅 outbox 后调 `wake` 置 `waking`。
3. 回复：`msg reply` → `replyToBot` 新增 outbound 回复记录并关联原消息；原消息置 `replied`、写 `receiptAt` 并刷新 outbox；`archive` 把消息归档。
4. 写操作闸门：`approval submit` 落 `pending` 审批；`approve / reject / withdraw` 仅对 `pending` 生效并写 `decidedAt`；本切片只改闸门状态，不执行真实写操作。
5. 客户端经 `POST /ext/rpc` 调方法：`ext-host` 按固定顺序完成认证 / scope / params 校验后分发到 `bot-service`；成功回 `200 { ok: true, result }`，错误按上表映射信封。
6. 删除 bot：`rm` → service 删消息、审批、记录并递归删家目录，不留记忆文件与 outbox 残留。

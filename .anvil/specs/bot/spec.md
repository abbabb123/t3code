---
updated: 2026-12-21
---

# bot 域

## 做什么

把 bot 做成扩展层一等实体：独立身份与可选配置（名称、角色、模型、工具子集）；拥有自己的家目录 `<stateDir>/ext/bots/<botId>/` 与持久记忆文件；拥有信箱，可被派消息、标记唤醒、记录回复与回执、归档；六类破坏性写操作（合并 / 关闭 / 评论 / 删分支 / 删文件 / 清工作区）先入审批闸门，批准前不标记为已生效。入口为 `t3 ext bot ...` CLI 命令组与扩展自有 RPC `bot.*` 方法，二者共用同一 service。**边界**：本切片只登记身份、记忆、信箱与审批记录，不直连核心运行时编排器——唤醒命令以家目录 `outbox` 命令文件落地，后继 core-bridge 再接 `OrchestratorV2.dispatch` / `EventSinkV2.stream`；本切片不执行真实 git / 工作区写操作，审批只决定闸门状态；bot 的聊天界面仍是原生 thread，不另造会话；记忆是 bot 自己的文件，不进核心库，也不进 `ext.sqlite` 的混淆结构。

## 怎么验

| 功能点                              | 验收标准                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 登记 bot 身份                       | `t3 ext bot create --name <n> [--role <r>] [--model <m>] [--tools <a,b>] --json` → 输出 `bot_*` 记录；`list --json` 的 `bots` 含该记录；`show <id> --json` 返回完整字段；空名称报错 `bot name must not be empty`，不产生记录                                                                                                                                                                                                                                                                                                                                                                    |
| 工具子集去重归一                    | `--tools git,shell,git,`（空串 / 重复）→ 落库 `tools` 为去重 trim 后的字符串数组                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 家目录与持久记忆                    | 创建后家目录 `<stateDir>/ext/bots/<botId>/` 存在，含 `memory.json`（`{ notes: [] }`）与 `outbox/`；`memory add <id> <text>` 追加笔记到该文件；`memory list <id> --json` 读回同一笔记；空文本报错 `memory text must not be empty`                                                                                                                                                                                                                                                                                                                                                                |
| 信箱派消息                          | `msg dispatch <id> <text> [--thread <threadId>] --json` → 记录 `direction: inbound`、`status: pending`、`wakeupState: queued`，`threadId` 取传入的原生 thread id 字符串；家目录 `outbox/<msgId>.json` 落地唤醒命令；空文本报错 `message text must not be empty`                                                                                                                                                                                                                                                                                                                                 |
| 唤醒标记                            | `msg wake <id> <msgId> --json` → `wakeupState: waking`，outbox 命令文件同步更新；跨 bot 消息 / 不存在消息 → 非零退出并输出 `bot message not found`                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 回复与回执                          | `msg reply <id> <msgId> <text> [--thread <id>] --json` → 新增 `direction: outbound`、`status: replied` 的回复记录并关联 `replyToId`；原消息置 `status: replied`、`wakeupState: replied`、`receiptAt` 非空；只能回复 inbound 派发消息，否则报错                                                                                                                                                                                                                                                                                                                                                  |
| 信箱归档                            | `msg archive <id> <msgId> --json` → 记录 `status: archived`；`msg list <id> [--status <s>] --json` 按创建时间排列并可按状态过滤                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 删除 bot 及其家目录                 | `rm <id>` → 记录、消息、审批与家目录一并移除；`list` 回到 `no bots tracked`；未登记 id 非零退出并输出 `bot not found`                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 审批闸门提交                        | `approval submit <opType> <target> [--bot <id>] [--payload <p>] --json` → 记录 `status: pending`；`opType` 仅限 `merge / close / comment / delete_branch / delete_file / clean_worktree`，未知类型报错 `unknown op type`；空 target 报错；批准前记录不携带任何「已生效」标记                                                                                                                                                                                                                                                                                                                    |
| 审批列表 / 查看                     | `approval list [--status <s>] [--bot <id>] --json` 按创建时间排列并可过滤；`approval get <id> --json` 返回单条；不存在 → 非零退出并输出 `approval not found`                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 审批决定 / 撤回                     | `approval approve                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | reject | withdraw <id>`→ 记录置`approved / rejected / withdrawn`并记`decidedAt`；非 pending 状态再次决定 → 非零退出并输出 `approval ... is <status>, not pending`；闸门决定只改状态，本切片不触发真实写操作 |
| 扩展状态独立落库                    | 用临时 `--base-dir` 执行任一 bot 命令 → 生成 `<baseDir>/userdata/ext/ext.sqlite` 与家目录文件；bot 身份 / 信箱 / 审批不写入核心 `statev2.sqlite`                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 扩展 RPC 管理 bot                   | 经 `POST /ext/rpc` 调用 `bot.*`：已认证带 `orchestration:operate` 的 `bot.create` → `200 { ok: true, result: { id: "bot_*", ... } }`，再以 `orchestration:read` 请求 `bot.list` → result 含该记录；`bot.approval.submit` 后 `bot.approval.approve` 200；未认证 → `401 unauthenticated`；已认证缺 scope 调写方法 → `403 insufficient_scope`；未知方法 → `404 unknown_method`；缺字段 / 坏类型 → `400 invalid_request`；未登记 bot → `404 bot_not_found`；未登记消息 → `404 bot_message_not_found`；未登记审批 → `404 approval_not_found`；所有错误均为 `{ ok: false, error: { code, message } }` |
| CLI 与 RPC 共享 stateDir 与 service | CLI 与运行中 server 指向同一 stateDir 时，经 CLI 写入的 bot 与审批，RPC 可读到同一记录；两入口的校验、状态流转与错误语义只在 bot-service 一处决定                                                                                                                                                                                                                                                                                                                                                                                                                                               |

## 写域

```
packages/ext/src/domain/bot.ts
packages/ext/src/store/bot.ts
packages/ext/src/store/sqlite.ts
packages/ext/src/service/bot.ts
apps/server/src/ext/cli.ts
apps/server/src/ext/server.ts
```

## 写域 · 测试

- `packages/ext/src/service/bot.test.ts`
- `apps/server/src/ext/bot-cli.test.ts`
- `apps/server/src/ext/bot-server.test.ts`
- `tests/e2e/bot-identity.e2e.test.ts` · `tests/e2e/bot-rpc-http.e2e.test.ts`
- `tests/helpers/extCliHelper.ts`（追加 `runExtBot`）· `tests/helpers/extHttpServer.ts`（既有复用，不改契约）

## 不变量

- bot 身份、信箱、审批只存 `<stateDir>/ext/ext.sqlite`；持久记忆笔记与唤醒命令只存家目录文件；不进核心 `statev2.sqlite` 与核心迁移链。
- 家目录唯一路径：`<stateDir>/ext/bots/<botId>/`；`memory.json` 为 bot 自己的记忆笔记，`outbox/<msgId>.json` 为唤醒命令落地；删除 bot 时家目录连同移除。
- 信箱状态只在 `pending / replied / archived` 间流转；唤醒态只在 `queued / waking / replied` 间；回执 `receiptAt` 只在回复（或等价回执）时落时间戳，批准 / 派发不写回执。
- 审批状态只在 `pending / approved / rejected / withdrawn` 间；只有 `pending` 可批准、拒绝或撤回；闸门决定只写状态与 `decidedAt`，本切片不执行真实写操作，也不把审批项标记为已生效。
- 六类写操作 opType 唯一真源是 `domain/bot.ts` 的 `BOT_OP_TYPES`；未知 opType 在 service 层拒绝，不入库。
- 业务规则（身份校验、状态流转、not-found 文案、记忆 / outbox 文件读写、审批状态机）只在 `bot-service` 一处决定；`bot-store` 只做低层 INSERT / 等值读取 / 字段更新 / 删除，不导出同名业务函数、不决定校验 / 状态机 / not-found。
- CLI 与 RPC 共用 service：两入口不得绕过 service 直调 store；`ext-host` 只做信封 / params 结构与类型校验、认证与 scope 调用、方法分发与错误码映射。
- 扩展 RPC 共享面守卫复用既有约定：认证 → scope → params 结构 / 类型校验（失败 400，不进 service）→ service 域校验；请求体 1 MiB 上限走核心 `ServerHttp.layerApiBodyLimit`；`ext-host` 只使用注入的 `ServerConfig.stateDir`。
- 核心文件（`apps/server/src/server.ts`、`binCli.ts`、`storageCleanup*`）本切片零改动；核心代码不出现 bot 业务字样。

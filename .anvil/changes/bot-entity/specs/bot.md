---
domain: bot
updated: 2026-12-21
---

# bot · 变更增量

## 新增 · 功能点「登记 bot 身份」

- 做什么：登记 bot 独立身份与可选配置（名称、角色、模型、工具子集），CLI 与 RPC 均可增删改查。
- 怎么验：`t3 ext bot create --name <n> [--role <r>] [--model <m>] [--tools <a,b>] --json` → `bot_*` 记录；`list --json` 含该记录；`show <id> --json` 返回完整字段；空名称拒绝且不落记录。

## 新增 · 功能点「家目录与持久记忆」

- 做什么：bot 拥有自己的家目录 `<stateDir>/ext/bots/<botId>/`，记忆笔记存 `memory.json`，不进核心库、不进 `ext.sqlite` 的混淆结构。
- 怎么验：创建后家目录与 `outbox/` 存在；`memory add <id> <text>` 追加笔记，`memory list <id> --json` 读回；rm 递归删家目录。

## 新增 · 功能点「信箱与唤醒回执」

- 做什么：bot 收发消息，状态 `pending / replied / archived`，唤醒态 `queued / waking / replied`，回复关联原消息并记回执 `receiptAt`，消息可关联原生 thread id 字符串。
- 怎么验：`msg dispatch` → pending/queued 并写 outbox 命令文件；`msg wake` → waking；`msg reply` → 原消息 replied 且回执非空；`msg archive` → archived；`msg list` 可按状态过滤。

## 新增 · 功能点「写操作审批闸门」

- 做什么：合并 / 关闭 / 评论 / 删分支 / 删文件 / 清工作区六类写操作先入审批队列，可提交、列表、查看、批准、拒绝、撤回；只有 `pending` 可决定或撤回；批准前不标记为已生效。
- 怎么验：`approval submit <opType> <target>` → pending；`approve / reject / withdraw` 置对应状态并记 `decidedAt`；非 pending 二次决定被拒；未知 opType 被拒；本切片不执行真实写操作。

## 新增 · 功能点「扩展 RPC 管理 bot」

- 做什么：18 个 `bot.*` 方法挂在既有 `POST /ext/rpc` 单端点，复用既有认证 / scope / 信封 / 错误码。
- 怎么验：operate token `bot.create` 200，read token `bot.list` 读到；未认证 401，缺 scope 403，未知方法 404，params 类型 / 必填不符 400，未登记 bot / 消息 / 审批分别 404 `bot_not_found` / `bot_message_not_found` / `approval_not_found`。

## 新增 · 不变量「CLI 与 RPC 共用 service」

- 一句话：身份校验、信箱 / 审批状态流转、记忆与 outbox 文件语义、not-found 文案只在 `bot-service` 一处决定；两入口不绕过 service 直调 store，`bot-store` 只做低层持久化。
- 怎么判：代码复核 `cli.ts` / `server.ts` 导入链无直接 store 读写；`store/bot.ts` 不导出业务同名函数。

## 新增 · 不变量「core-bridge 边界」

- 一句话：本切片不直连 `OrchestratorV2.dispatch` / `EventSinkV2.stream`，不起常驻桥接进程；outbox 命令文件是后继 core-bridge 对接的本地落地形态，消息记录与回执语义后继不变。
- 怎么判：写域不含核心运行时编排器调用；service 不 import 核心 server / orchestrator 模块。

## 新增 · 写域「bot 域与测试」

- `packages/ext/src/domain/bot.ts` · `packages/ext/src/store/bot.ts` · `packages/ext/src/service/bot.ts`
- `apps/server/src/ext/cli.ts` · `apps/server/src/ext/server.ts`
- `packages/ext/src/service/bot.test.ts` · `apps/server/src/ext/bot-cli.test.ts` · `apps/server/src/ext/bot-server.test.ts`
- `tests/e2e/bot-identity.e2e.test.ts` · `tests/e2e/bot-rpc-http.e2e.test.ts` · `tests/helpers/extCliHelper.ts`

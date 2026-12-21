# 01: bot domain / store / service 与进程内单测

**Domain:** bot

> 读 `.anvil/specs/bot/spec.md`、`design.md`、本批 `proposal.md` 契约段与 `specs/bot.md` delta。

**涉及界面:** 否

**改动模块:** `bot`、`bot-store`、`bot-service`、`ext-store`（schema 追加）

**共享层影响:** `ext-store` 只在 `SCHEMA` 追加三张 `IF NOT EXISTS` 表，不改既有 `ext_worktree` 列与保护清单派生；`bot-store` 为新建垂直模块，不向 service 暴露业务语义。负向验收：`bot-store` 不导出同名业务函数、不做校验 / 状态机 / not-found 文案；service 不把 `ExtStore` 句柄泄给调用方。

**What to build:** 新增 `packages/ext/src/domain/bot.ts`（身份 / 信箱 / 审批类型、`BOT_OP_TYPES` 六类、id 生成、`trimTools`）；`packages/ext/src/store/bot.ts`（低层 CRUD 与家目录路径推导）；`packages/ext/src/service/bot.ts`（业务唯一入口：身份校验、信箱状态流转、记忆与 outbox 文件读写、审批状态机、五类 typed error、每操作 open/close）。`sqlite.ts` 追加 `ext_bot` / `ext_bot_message` / `ext_bot_approval` 建表。

**验收证据承诺:** `packages/ext/src/service/bot.test.ts`

**Blocked by:** None

**Status:** done

- [x] 身份：create/list/show/rm，空名称拒绝，tools 去重归一，未登记抛 `BotNotFoundError`。
- [x] 家目录与记忆：创建即建 `memory.json` 与 `outbox/`；memory add/list 读写 bot 自有文件；rm 递归删家目录。
- [x] 信箱：dispatch → pending/queued 并写 outbox；wake → waking；reply 关联原消息并写回执；archive；跨 bot / 不存在消息抛 `BotMessageNotFoundError`。
- [x] 审批闸门：六类 opType 白名单；submit/list/get；approve/reject/withdraw 仅 pending 生效，二次决定抛 `ApprovalInvalidStateError`；未登记抛 `ApprovalNotFoundError`。
- [x] 隔离：bot 数据只落 `ext.sqlite` 与家目录文件，不写核心 `statev2.sqlite`；既有 worktree service 测试不回归。

证据（真实临时 stateDir + 真实 ext.sqlite，未 mock；串行套锁）：

- `node_modules/.bin/vp test run packages/ext/src/service/bot.test.ts` → 退出码 `0`，`Tests 18 passed (18)`。

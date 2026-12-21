# 02: ext-cli bot 命令组与 ext-host RPC 方法

**Domain:** bot

> 读 `.anvil/specs/bot/design.md` 的「CLI 命令面」「RPC 方法表」「信封与错误码」。

**涉及界面:** 否（CLI / RPC，无 Web）

**改动模块:** `ext-cli`、`ext-host`

**共享层影响:** `cli.ts` 在既有 `extCommand` 下追加 `botCommand` 子组，复用既有 `baseDirFlag` / `jsonFlag` / `resolveStateDir` / `failBotError`；`server.ts` 在既有 `METHOD_TABLE` / `callService` / 错误映射内追加 18 个 `bot.*` 方法与三类 404，复用既有认证、scope 常量、`validateParams`（新增 `stringArray` kind）与固定错误顺序。不改核心 `server.ts` / `binCli.ts`。

**What to build:** CLI 子命令：`list / show / create / rm / memory list|add / msg list|dispatch|wake|reply|archive / approval list|submit|get|approve|reject|withdraw`。RPC 方法表与 `callService` 分支一一对应；service 错误映射：`BotNotFoundError` → 404 `bot_not_found`，`BotMessageNotFoundError` → 404 `bot_message_not_found`，`ApprovalNotFoundError` → 404 `approval_not_found`，`BotValidationError` / `ApprovalInvalidStateError` → 400 `invalid_request`。

**验收证据承诺:** `apps/server/src/ext/bot-cli.test.ts`、`apps/server/src/ext/bot-server.test.ts`

**Blocked by:** 01

**Status:** done

- [x] CLI 经 service 调业务，不直调 store；文本 / JSON 输出与既有 worktree 命令一致。
- [x] RPC 读方法要求 `orchestration:read`，写方法要求 `orchestration:operate`；未认证 401、缺 scope 403、未知方法 404、params 类型 / 必填不符 400。
- [x] 18 个 `bot.*` 方法在方法表与 `callService` 分支两侧一一对应（含 `bot.approval.submit` 分支）。
- [x] 既有 worktree CLI / server / RPC 进程内测试不回归。

证据（真实 `effect/cli` 解析层与真实 `HttpRouter` 装配 + 真实认证 / socket，未 mock；串行套锁）：

- `node_modules/.bin/vp test run apps/server/src/ext/bot-cli.test.ts` → 退出码 `0`，`Tests 6 passed (6)`。
- `node_modules/.bin/vp test run apps/server/src/ext/bot-server.test.ts` → 退出码 `0`，`Tests 9 passed (9)`。

# 03: L4 真进程 e2e、规格文档与变更夹收口

**Domain:** bot

**涉及界面:** 否

**改动模块:** `tests/e2e/*`、`tests/helpers/extCliHelper.ts`、`.anvil/specs/bot/*`、`.anvil/changes/bot-entity/*`、`.anvil/overview.md`

**共享层影响:** 辅助 `extHttpServer.ts` 既有复用不改契约；`extCliHelper.ts` 追加 `runExtBot`，既有 `runExtWorktree` 保留。overview 只更新第 8 章 P2 行、第 10 章变更记录，必要时第 5 章待验；不动 P3 / P4 行。

**What to build:** L4 真进程用例：CLI 子进程线（身份 / 家目录 / 记忆 / 信箱流转 / 回执 / 审批闸门 / 隔离 / 删除）与 serve 子进程 HTTP 线（401 / 403 / 200 / 审批链路 / 未知方法 404）。落 `.anvil/specs/bot/spec.md` 与 `design.md`，本变更夹 proposal / tasks / specs delta / 验收记录。

**验收证据承诺:** `tests/e2e/bot-identity.e2e.test.ts`、`tests/e2e/bot-rpc-http.e2e.test.ts`

**Blocked by:** 02

**Status:** done

- [x] CLI 真子进程：临时 `--base-dir`，断言身份落库、家目录与记忆文件、信箱状态流转、outbox 命令文件、审批二次决定拒绝、ext.sqlite 隔离、rm 删家目录。
- [x] serve 真子进程：esbuild 打包真实入口起独立 Node 进程，真实 CLI 签发 token；断言 401 / 403 / 200 建 bot、审批提交与批准、未知方法 404。
- [x] 既有 worktree L4 e2e 串行回归通过；冷启动抖动用例单独复跑确认绿。
- [x] 规格 / 设计 / 变更夹落盘；overview P2 行与变更记录更新。

证据（独立 Node 子进程，未 mock；串行套锁）：

- `node_modules/.bin/vp test run tests/e2e/bot-identity.e2e.test.ts` → 退出码 `0`，`Tests 5 passed (5)`。
- `node_modules/.bin/vp test run tests/e2e/bot-rpc-http.e2e.test.ts` → 退出码 `0`，`Tests 1 passed (1)`。

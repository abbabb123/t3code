# 卡 · team 执行器与扫描

**验收证据承诺:** `packages/ext/src/service/team.test.ts`、`apps/server/src/ext/team-server.test.ts`、`apps/server/src/ext/team-cli.test.ts`

- 子进程 worker 边界、回执收编、超时扫描与周期循环、终态守卫、RPC/CLI 接线；周期扫描挂载与真 serve L4（`tests/e2e/team-scan-http.e2e.test.ts`）。
- **Status:** done — 独立复核 PASS（0 blocking），L4 真 serve 用例通过

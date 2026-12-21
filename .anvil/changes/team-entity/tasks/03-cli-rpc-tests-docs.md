# 03 · CLI / RPC 接线、测试与文档

## 卡面

- CLI：`t3 ext team` 命令组（roles / list / show / form / task / receipt / escalate / finish），薄接线到 service；错误映射到非零退出与 stderr。
- RPC：`team.*` 八个方法登记 `METHOD_TABLE`；参数类型新增 `stringArray` / `objectArray`；scope 复用 read / operate；错误映射 400 / 404。
- 测试：
  - 进程内 CLI `apps/server/src/ext/team-cli.test.ts`（5 例）。
  - 进程内 RPC `apps/server/src/ext/team-server.test.ts`（8 例：401 / 403 / 200 / 404 / 400 / 升级 / 收口）。
  - CLI 真子进程 `tests/e2e/team-form.e2e.test.ts`（2 例：成功回执收口、失败回执升级）。
  - HTTP 真子进程 `tests/e2e/team-rpc-http.e2e.test.ts`（同基线保留，本机 serve 启动挂起未复测）。
- 回归：既有 worktree service / cli / server / 进程内 / CLI e2e 全绿。
- 文档：`.anvil/specs/team/`、本变更夹；overview 第 8 章 P3 行、第 10 章变更记录。

## 验收

- 接线层不复制业务规则；核心文件零改动、无 team 字样。
- 测试串行套锁；不 mock 存储 / 外部服务。

## 证据

- `apps/server/src/ext/cli.ts`、`apps/server/src/ext/server.ts`。
- 测试结果见 `acceptance.md`。

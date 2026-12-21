---
updated: 2026-12-21
---

# 验收记录 · team-exec

- 环境：vm 合并验证树 `t3code-wt-merged`，串行锁 `/tmp/t3-test-run.lock`，真 sqlite / 真子进程 / 真定时器，无 mock 存储。
- 独立复核：**PASS**（0 blocking，7 条 nit），报告见 vm `output/batch2/review-team.md`。
- 本轮 L4 真 serve：`team-scan-http` 2/2（含 `team.scan` 超时升级落库、`graceMs` 非法 400）、`team-rpc-http`、`team-form` 均通过；进程内 `server/team-server/bot-server + web rpc/extActions/static` 6 文件 62 passed。
- 周期扫描挂载：`extRpcRouteLayer` 合并 `teamScanLoopLayer`，间隔默认 60s 可由 `T3_TEAM_SCAN_INTERVAL_MS` 覆盖，释放即停定时器。
- 未决：核心线程派发（OrchestratorV2）未接，当前用子进程 worker 边界；扫描循环 release 路径无直接断言；间隔环境变量未纳入类型化配置。

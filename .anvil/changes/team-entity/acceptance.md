# 验收记录 · P3 team 实体

- 环境：vm（Linux，node v22.23.4）；测试串行套锁 `flock /tmp/t3-test-run.lock`；真实临时 stateDir / 真实 ext.sqlite / 真实 CLI 子进程，无 mock 存储、无伪造外部服务。
- 基线：`3f5635e827`；分支 `change/team-entity`；改动只在 `/home/user/ai/t3code-wt-team`。

## 测试结果

| 层                | 文件                                                                                                  | 命令                                                  | 通过 / 总数 | 证据                              |
| ----------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------- | --------------------------------- |
| service           | `packages/ext/src/service/team.test.ts`                                                               | `vp test run packages/ext/src/service/team.test.ts`   | 13 / 13     | `evidence/process-internal.log`   |
| CLI 进程内        | `apps/server/src/ext/team-cli.test.ts`                                                                | `vp test run apps/server/src/ext/team-cli.test.ts`    | 5 / 5       | `evidence/process-internal.log`   |
| RPC 进程内        | `apps/server/src/ext/team-server.test.ts`                                                             | `vp test run apps/server/src/ext/team-server.test.ts` | 8 / 8       | `evidence/process-internal.log`   |
| 既有 ext 回归     | `worktree.test.ts`、`cli.test.ts`、`server.test.ts`、`ext-rpc.e2e.test.ts`                            | 同进程内批次                                          | 58 / 58     | `evidence/process-internal.log`   |
| 小计（进程内）    | 7 文件                                                                                                | —                                                     | **84 / 84** | `evidence/process-internal.log`   |
| CLI 真子进程      | `tests/e2e/team-form.e2e.test.ts`                                                                     | `vp test run tests/e2e/team-form.e2e.test.ts`         | 2 / 2       | `evidence/team-form-e2e.log`      |
| 既有 CLI e2e 回归 | register / idempotent-add / path-normalization / persistence-isolation / protect / remove / unprotect | `vp test run tests/e2e/*.e2e.test.ts`（HTTP 除外）    | 7 / 7       | `evidence/cli-e2e-regression.log` |

## 验收点核对（对照 spec.md T1–T14）

- T1 角色 md 解析合法定义：service 用例通过。
- T2 非法 / 缺字段错误：service 用例抛 `TeamRoleValidationError` / `TeamRoleNotFoundError`；RPC 映射 400 / 404。
- T3 列出角色收集坏文件：service 用例 `errors` 带文件名与原因。
- T4 起临时编队：service / CLI / RPC 三入口 form，active + pending 成员 + todo 任务。
- T5 调用方标识校验：非法 kind / 空 callerId / 空 projectDir 拒绝且不落记录。
- T6 任务板状态机：合法流转落库，终态回退拒绝。
- T7 成功回执收口：成员 / 任务 done，摘要与产物落库，编队 active。
- T8 失败回执升级：成员 / 任务 failed，`member_failed` 升级，编队 escalated，记录可查。
- T9 主动升级：`timeout / missing_receipt` 入口可用。
- T10 临时性与隔离：无家目录、无跨次记忆；两 stateDir 互不可见。
- T11 终态可查询：`finishedAt` 落库，重复收口拒绝。
- T12 RPC 认证与 scope：401 无认证、403 只读写方法、200 读写操作。
- T13 错误码：404 `team_not_found` / `team_role_not_found`；400 `invalid_request`。
- T14 worktree 不回归：既有 ext 进程内 58 例 + CLI e2e 7 例通过。

## 未验 / 风险

1. **HTTP L4 e2e 已在合并树复测真绿**（2026-12-21）：`tests/e2e/team-rpc-http.e2e.test.ts` 1 passed / 81.86s；启动期约 30s 端口未监听后正常绑定，非挂起。前轮「本机 serve 挂起」判定为冷启动抖动。
2. **执行器 seam 未接核心调度**：成员默认不起核心线程；`OrchestratorV2.dispatch` / `EventSinkV2.stream` 适配层后继落位。测试以真实本机脚本 / 落盘回执文件驱动 seam。
3. **超时扫描调度未接**：只提供 `timeout / missing_receipt` 升级入口与记录；定时探测由后继调度器挂接。
4. **定向类型检查未跑通**：`effect-tsgo` 缺平台二进制 `@effect/tsgo-linux-x64`（`vp run check` 同基线受限）；未伪造绿，以 vitest 真环境运行作为实测证据。
5. 本机并发测试锁被并行主树任务占用时，CLI e2e 复测需排队；本变更不并发启动 vitest 实例。

## 合并树复测与独立交叉验收（2026-12-21）

- 合并验证树（worktree + bot + team）串行套锁复跑 23 文件 **135 passed / 0 failed**；team 相关：`team.test.ts` 13、`team-cli.test.ts` 5、`team-server.test.ts` 8、`team-form.e2e` 2、`team-rpc-http.e2e` 1 全绿。
- 独立交叉验收（独立子 Agent，红队复审）：**PASS / blocking 0**；Nit 见 `output/cross-review.md`。
- 证据：`/home/user/Doubao/chats/38461209954002434/output/merged-test-report.md`、`.../output/cross-review.md`。

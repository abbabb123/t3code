---
updated: 2026-12-21
---

# 验收记录 · P2 bot 实体

- 环境：vm（Linux，node v22.23.4）合并验证树 `/home/user/ai/t3code-wt-merged`（分支 `verify/merged`，基于 `3f5635e827`，含 worktree + bot + team 三域）；测试串行套锁 `flock /tmp/t3-test-run.lock`；真实临时 stateDir / 真实 ext.sqlite / 真实 CLI 子进程，无 mock 存储、无伪造外部服务。
- 基线：`3f5635e827`；原切片分支 `change/bot-entity`（`/home/user/ai/t3code-wt-bot`）；合并落 fork/main。
- 证据：`/home/user/Doubao/chats/38461209954002434/output/merged-test-report.md`、`/home/user/Doubao/chats/38461209954002434/output/cross-review.md`。

## 测试结果（合并树串行复跑）

| 层           | 文件                                                                                                                                        | 通过 / 总数               | 备注                      |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------------------- |
| service      | `packages/ext/src/service/bot.test.ts`                                                                                                      | 18 / 18                   | —                         |
|              | `packages/ext/src/service/worktree.test.ts`                                                                                                 | 21 / 21                   | 既有回归                  |
|              | `packages/ext/src/service/team.test.ts`                                                                                                     | 13 / 13                   | 合并后建表断言补 bot 三表 |
| CLI 进程内   | `apps/server/src/ext/bot-cli.test.ts`                                                                                                       | 6 / 6                     | —                         |
| RPC 进程内   | `apps/server/src/ext/bot-server.test.ts`                                                                                                    | 9 / 9                     | —                         |
|              | `apps/server/src/ext/cli.test.ts` / `server.test.ts` / `ext-rpc.e2e.test.ts`                                                                | 16 / 17 / 4               | 既有回归                  |
|              | `apps/server/src/ext/team-cli.test.ts` / `team-server.test.ts`                                                                              | 5 / 8                     | —                         |
| CLI 真子进程 | `tests/e2e/bot-identity.e2e.test.ts`                                                                                                        | 5 / 5                     | —                         |
| HTTP L4      | `tests/e2e/bot-rpc-http.e2e.test.ts`                                                                                                        | 1 / 1                     | 真实 serve 子进程         |
|              | `tests/e2e/ext-rpc-http.e2e.test.ts`                                                                                                        | 1 / 1                     | 既有回归                  |
|              | `tests/e2e/team-rpc-http.e2e.test.ts`                                                                                                       | 1 / 1                     | 81.86s                    |
| worktree L4  | `tests/e2e/remove-worktree.e2e.test.ts`                                                                                                     | 1 / 1                     | 39.54s，真绿              |
|              | 其余既有 worktree e2e（register / idempotent-add / path-normalization / persistence-isolation / protect / unprotect / ext-rpc / team-form） | 12 / 12                   | 既有回归                  |
| **合计**     | 23 文件                                                                                                                                     | **135 passed / 0 failed** | —                         |

## 验收点核对

- bot 身份与家目录、`memory.json`、信箱持久化：service + L4 identity 用例通过。
- 派发 / 唤醒 / 回复：消息落库与 outbox 文件落地，L4 用例通过（核心调度对接留后继）。
- 审批闸门：六类写操作 opType 提交 → 批准 / 拒绝 / 撤回，pending 外状态拒绝二次决定，RPC 进程内覆盖。
- CLI + RPC：`t3 ext bot …` 子命令与 `/ext/rpc` `bot.*` 方法表 ↔ switch 分支一致（交叉验收程序化核对）。
- 既有 worktree 功能不回归：worktree service 21 + CLI 16 + server 17 + ext RPC 4 + 9 个 L4 e2e 全绿。

## 独立交叉验收结论

- 由独立子 Agent 对合并验证树做红队式交叉验收：**PASS，0 阻断缺陷**，Nit 清单记在 `output/cross-review.md`（缺直接断言的错误码分支、边角状态守卫、文档口径回填），均不阻断交付。

## 未验 / 风险

1. **类型检查未权威跑通**：`vp run check` 缺 `astro`（marketing 依赖未装）、`effect-tsgo vp check` 缺 `@effect/tsgo-linux-x64` 平台包；兜底 plain tsc 的 12 条诊断非权威，不作绿证。
2. **core-bridge 未对接**：唤醒只落 outbox 文件，未接 `OrchestratorV2.dispatch` / `EventSinkV2.stream`；真实运行时唤醒与事件回流属后继切片。
3. **审批闸门只记状态**：不执行真实写操作，属本切片边界。
4. Nit：RPC `bot_message_not_found` 404、审批二次决定 400 等路径缺直接断言；`markWaking` 不校验当前唤醒态；`bot.update` 仅 RPC 暴露，CLI 无 update 子命令。
5. 变更夹 arch-review 的红队清单为自审 + 独立交叉验收抽检，未另起独立架构子 Agent 全量复审。

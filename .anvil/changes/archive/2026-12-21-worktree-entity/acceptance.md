# worktree-entity · 验收记录

验官: 红队验收（独立只读实例，未参与本批实现）
diff: 7e597c3e4d...e47eaafe64 | git diff 7e597c3e4d e47eaafe64 | sha256 76d53db3cb5dd47ae5f60927130b240c7dff4b606c5c56022773c62b9b201eac | HEAD e47eaafe641204d5ba32f2a7497f796fd1537e9d
命令: node_modules/.bin/vp test run packages/ext/src/service/worktree.test.ts ; node_modules/.bin/vp test run apps/server/src/ext/cli.test.ts ; node_modules/.bin/vp test run apps/server/src/ext/server.test.ts ; node_modules/.bin/vp test run apps/server/src/ext/ext-rpc.e2e.test.ts ; node_modules/.bin/vp test run tests/e2e ; node_modules/.bin/vp test run apps/server/src/storageCleanup.test.ts -t "protection manifest" ; sh tools/anchor-check.sh ; ANVIL_REDTEAM=1 bash /Users/zl/ai/anvil-forge/anvil-gate/scripts/gate.sh accept --change worktree-entity --domain worktree
退出码: 0（全部；三件套 21/16/17 本轮 vm 复跑 0 / anchor-check 0 / gate accept 0）

## 判定

通过 · blocking 0 · nit 4（两轴：流程/文档轴通过；覆盖/变异轴通过，缺口 1 条 + 存活变异体 3 条均有豁免五栏并获批）

## ① 流程

7e597c3e4d..e47eaafe64 提交均带 [worktree-entity] 与 Anvil-Gate: pass；绕过审计为空；.git/hooks/commit-msg（wrapper）.anvil 与 hooks/commit-msg 一致；live .anvil/specs/worktree/spec.md 未改，delta 在变更夹 specs/worktree.md；补票核为空；三卡 Status: done；proposal 第 4 段未改；4cc65e78fe 只动文档/决策/fork 工具、e47eaafe64 只动 3 个承诺测试文件 + 证据 + 任务卡（无生产代码逻辑变化）。

## ② 文档 / 闸

gate.sh accept --change worktree-entity --domain worktree → 8 项通过 / 0 项失败，EXIT=0。
变更夹 .anvil 改动 6 份：arch-review.md、evidence/03-rpc-ext-host-acceptance.md、specs/worktree.md、tasks/01,02,03。
仓级文档：决策 0006 与 .anvil/decisions/README.md 索引行同批新增；.anvil/overview.md 第 7 章决策表/里程碑/风险同步为 0006；fork/core-touches.md 含第 17 行「6 | 扩展 RPC 路由挂载 /ext/rpc」与第 21 行 P1 收口实测 4 文件 / 35 行；fork/sync.sh:50 白名单含 tests/；packages/ext/AGENTS.md:35 同步。
核心预算（只读复算，v0.1.17）：新白名单 4 文件 / 35 行 ≤ 5 / 200，通过（旧白名单 15 文件 / 601 行会失败，决策 0006 修正）。

## ③ 规格右列（worktree 域 9 功能点：2 改 · 4 新）

- 8 条由 L4 真子进程覆盖：tests/e2e/register-worktree.e2e.test.ts:15-27 · idempotent-add.e2e.test.ts:15-27 · ext-rpc.e2e.test.ts:15-32 · protect-worktree.e2e.test.ts:18-28 · unprotect-worktree.e2e.test.ts:18-28 · remove-worktree.e2e.test.ts:21-35 · persistence-isolation.e2e.test.ts:15-19 · path-normalization.e2e.test.ts:15-31
- 1 条「受保护 worktree 不被自动清理」由既有 L3 覆盖：apps/server/src/storageCleanup.test.ts:3937-3945（重跑 1 passed）
- delta 新增 4 条由 L3 覆盖：查看 worktree 详情（cli.test.ts:31,83）· 修改 worktree 归属与父子（cli.test.ts:156,197,241）· 扩展 RPC 管理 worktree（server.test.ts + tests/e2e/ext-rpc-http.e2e.test.ts:45-74）· CLI 与 RPC 共享 stateDir 与路径规范化（server.test.ts）

## ④ 界面

三卡「涉及界面: 否」，不适用。

## ⑤ 覆盖对账（anchor-check 输出原文）

域 / 功能点 / 有 E2E / 无 E2E
worktree 9 / 8 / 1 受保护 worktree 不被自动清理
合计 9 / 8 / 1
缺口处置：1 条，填豁免五栏（见下），经验官批准。本批可能影响的既有功能点：核心 apps/server/src/server.ts 仅 +import 与注册两行，未放宽既有路径；worktree 域 9 条全在册。

## ⑥ 测试执行记录（vm 副本串行；mini 无 node_modules；两机文件 sha256 对齐到 e47eaafe64）

- packages/ext/src/service/worktree.test.ts → 21 passed，退出码 0
- apps/server/src/ext/cli.test.ts → 16 passed，退出码 0
- apps/server/src/ext/server.test.ts → 17 passed，退出码 0
- apps/server/src/ext/ext-rpc.e2e.test.ts（L3 进程内）→ 4 passed，退出码 0
- tests/e2e（L4 真子进程 9 文件）→ 9 passed，退出码 0（ext-rpc-http 92.4s · remove 38.1s · unprotect 25.8s · path-normalization 25.8s · ext-rpc(list) 25.8s · idempotent-add 18.9s · protect 18.9s · register 12.1s · persistence 5.8s）
- apps/server/src/storageCleanup.test.ts -t "protection manifest" → 1 passed | 175 skipped，退出码 0
  合计 67 passed。本轮 e47eaafe64 新增三条真实断言：service 未建路径归一 · cli 空状态 list 输出 no worktrees tracked · server 空状态 worktree.list 200 空数组。

## ⑦ 变异结果

27 条存活体：24 杀（前轮 19 + 本轮 5：cli.ts:64 · cli.ts:193 · cli.ts:221 · cli.ts:246 · server.ts:217），3 条存活豁免（cli.ts:67 · server.ts:192 · server.ts:200）。变异后原样写回并 sha256 校验一致。

## 豁免五栏

| 功能点 / 分支                                                     | 理由                                                                                                                    | 影响面                                                                | 批准者                                   | 日期       |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------- | ---------- |
| 受保护 worktree 不被自动清理（无 E2E 锚）                         | 清理谓词由核心内部定时/触发调用，ext CLI 与 RPC 均不暴露「触发清理」入口，无法从外部子进程驱动                          | 仅该功能点 L4；L3 由 apps/server/src/storageCleanup.test.ts:3937 覆盖 | 红队验收（独立只读实例，未参与本批实现） | 2026-12-21 |
| apps/server/src/ext/server.ts:189 isServerAuthInternalError → 500 | 真环境触发须让认证边界抛内部错误，不替换 auth 边界实现（禁 mock 自身代码）无法构造                                      | 该错误映射分支；service 500 信封由 server.test.ts:409 覆盖            | 红队验收（独立只读实例，未参与本批实现） | 2026-12-21 |
| apps/server/src/ext/server.ts:197 兜底 Effect.catch → 500         | 同上，兜底分支无替身不可触发                                                                                            | 该兜底分支                                                            | 红队验收（独立只读实例，未参与本批实现） | 2026-12-21 |
| apps/server/src/ext/cli.ts:67 baseDirIsExplicit 恒 false 变异     | apps/server/src/config.ts:155 仅 devUrl !== undefined 时切换 dev/userdata 子目录，ext CLI 不传 devUrl，两取值无可观测差 | ext CLI 路径                                                          | 红队验收（独立只读实例，未参与本批实现） | 2026-12-21 |

## nit

- N1 specs/worktree.md:80-82 写域未含 apps/server/src/ext/ext-rpc.e2e.test.ts 与 tests/e2e/_、tests/helpers/_（后二者属测试目录豁免）；由 i7-archive 合并 delta 时补写域声明，不阻断
- N2 tests/helpers/extHttpServer.ts:114 用 1500ms 轮询就绪（整例 92.4s），AGENTS.md no sleeps/polling 约定
- N3 apps/server/src/ext/cli.ts:13 复用 os-jank.ts resolveBaseDir，proposal / arch-review 未声明该依赖
- N4 mini 无 node_modules / tsgo 类型诊断未跑（evidence:121）；evidence:122-123 引用的 round7 patch 仅存 vm 未入库

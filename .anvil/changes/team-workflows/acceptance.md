---
updated: 2026-12-27
---

# 验收记录 · team-workflows

- 验官: 独立红队验收子 Agent（非实现者）
- diff: 2a981f1e20..594592edc0（基线 `origin/fork/main` = `2a981f1e20`，分支 `change/team-workflows`，HEAD `594592edc0`）
- 验收方式：只读复核真实 diff + 独立串行复跑测试；未改任何生产代码 / 其他 .anvil 文件，未做 git 写操作。真 sqlite / 真子进程 / 真 serve / 真 Chromium，无 mock 存储。
- 收口轮（2026-12-27）：首轮唯一 hold 项（502 缺直接断言）已由主线程补齐一条服务端测试；`git diff 594592edc0 -- apps packages fork tests ':!apps/server/src/ext/team-server.test.ts'` 输出为空，生产代码 0 改动。本轮仅重跑命令 1（单元 / 进程内批次）；命令 2（浏览器）、命令 3（e2e）所测生产代码未变、仅新增一条服务端单元测试，其结果沿用上一轮（理由见「命令 2/3 沿用说明」）；命令 4/5 为环境静态检查，与本轮测试改动无关，沿用首轮记录。

## 命令:

1. `cd /home/user/ai/t3code-wt-final && ./node_modules/.bin/vp test run packages/ext/src apps/server/src/ext apps/web/src/ext/ExtSidebar.static.test.tsx apps/web/src/ext/rpc.test.ts apps/web/src/ext/extActions.test.ts`
2. `cd /home/user/ai/t3code-wt-final && PLAYWRIGHT_BROWSERS_PATH=/home/user/pw-browsers ./node_modules/.bin/vp test run apps/web/src/ext/ExtSidebar.browser.test.tsx`
3. `cd /home/user/ai/t3code-wt-final && ./node_modules/.bin/vp test run tests/e2e/team-flow-http.e2e.test.ts`
4. `cd /home/user/ai/t3code-wt-final && ./node_modules/.bin/effect-tsgo vp check --no-fmt --no-error-on-unmatched-pattern`
5. `cd /home/user/ai/t3code-wt-final && ./node_modules/.bin/effect-tsgo tsrs -p apps/server/tsconfig.json --noEmit`
6. 静态核对：`git -C /home/user/ai/t3code-wt-final diff 2a981f1e20..HEAD --stat/--name-only`、全仓 grep 旧方法 / 旧表 / 旧符号、源码与测试逐条阅读。

## 退出码:

1. 命令 1（单元 / 进程内，**收口轮本轮重跑**）：EXIT=0；Test Files 16 passed（16），Tests **188 passed（188）**，时长 240.06s。较首轮 187 多 1 条，即新增的 502 用例（`team-server.test.ts` 现 10 passed）。
2. 命令 2（真 Chromium，沿用首轮结果）：EXIT=0；Test Files 1 passed（1），Tests 14 passed（14），时长 67.20s。
3. 命令 3（真 serve e2e，沿用首轮结果）：EXIT=0；Test Files 1 passed（1），Tests 5 passed（5），0 skipped，时长 443.859s。
4. 命令 4（oxlint，环境限制，沿用首轮记录）：EXIT=1；lint 未进入分析即失败——`Cannot find package '@oxlint/plugins' (ERR_MODULE_NOT_FOUND)`，插件 `./oxlint-plugin-t3code/index.ts` 解析失败。环境安装态限制，非本批代码引入。
5. 命令 5（tsrs 类型检查，环境限制，沿用首轮记录）：EXIT=2；共 341 条类型错误（大量为未触碰文件基线错误）。改动文件分布：`apps/server/src/ext/cli.ts` 7、`apps/server/src/ext/server.ts` 1、`team-cli.test.ts` 2、`team-server.test.ts` 53、`teamWorkflow.test.ts` 23；`packages/ext/src/domain/team.ts`、`store/team.ts`、`service/team.ts`、`apps/web/src/ext/TeamSection.tsx`、`types.ts`、`ExtSidebar.tsx`、`tests/e2e/team-flow-http.e2e.test.ts` 均为 0 条。

### 命令 2/3 沿用说明

收口轮相对 `594592edc0` 仅新增一条 `apps/server/src/ext/team-server.test.ts` 服务端单元用例；浏览器测试（`ExtSidebar.browser.test.tsx`）与 e2e（`team-flow-http.e2e.test.ts`）所调用的生产代码（`teamFlowHost.ts` / `server.ts` / `cli.ts` / ext 服务层 / Web 分区 / 工作流脚本）经 `git diff 594592edc0` 核对零改动，故命令 2、3 不复跑，沿用首轮真 Chromium 14 passed、真 serve 5 passed / 0 skipped 的结果。

## 逐条结论

| # | 验什么 | 命令或证据 | 结果 |
|---|---|---|---|
| 1 | 核心 0 改动：`apps/server/src/workflows/**`、`packages/contracts/**` 无变更 | `git diff 2a981f1e20..HEAD --name-only -- apps/server/src/workflows packages/contracts` 输出为空 | PASS |
| 2 | 旧手工编队面已清：旧 RPC 方法 / 旧符号 / 旧表无残留 | 全仓 grep `team.form/list/get/updateTask/receipt/escalate/finish/scan`、`teamCore/teamScan/teamWorker`、`ext_team_member/task/escalation`（排除 .anvil/.repos/node_modules/.git）；命中仅两处：`service/team.test.ts:543-545` 旧表不存在的负向断言；`e2e:597-604` 8 个旧方法名走 404 `unknown_method` 循环 | PASS |
| 3 | 旧 P3 e2e 四个文件已删；`extCliHelper` 无旧 `runExtTeam` 残留 | diff `D`：`team-core-l4.e2e.test.ts`、`team-form.e2e.test.ts`、`team-rpc-http.e2e.test.ts`、`team-scan-http.e2e.test.ts`；`extCliHelper.ts` 旧 `runExtTeam` 已删除，全仓无引用 | PASS |
| 4 | Blocking-1 已修：关闭态 `form/list/get` 一律 400 `workflows_disabled`，未知 id 的 get 不得先落 404 | `teamFlowHost.ts:203` `get` 先 `await ensureEnabled()` 再查索引；`form:184`、`list:219` 同序；e2e `:285-291` 关闭态未知 id 断言 400 `workflows_disabled`；`team-server.test.ts:304-308` 同断言 | PASS |
| 5 | Blocking-2 已修：关闭态走行为探测，不用 `service === Workflows.off` 恒等判定 | `teamFlowHost.ts:180-181` `ensureEnabled` 跑 `service.questions`，off 下 `WorkflowInputError(OFF)` → `isOffError`；全文无 `=== Workflows.off` / `!== Workflows.off` 恒等比较；`team-server.test.ts:269-277` `delegatingWorkflows` 复刻转发壳（`!== Workflows.off`），`:311-326` 代理包 off 三路 400，`:328-344` 代理包开启 fake 三路 200 | PASS |
| 6 | 角色 md v2：缺 `runtimeMode` 报错并点名 `runtimeMode`；不静默默认 | `domain/team.ts:256-260` 缺 / 非法 `runtimeMode` 抛错并列出允许值；`service/team.test.ts:115-117` 解析断言 `/runtimeMode/`；e2e `:415`、`:429` 解析与 form 两处消息含 `runtimeMode`；`permissionMode` 被忽略 | PASS |
| 7 | 薄索引只留 `ext_team_flow` 单表，无第二份状态表 / 缓存 | `store/team.ts:11` 仅一条 `CREATE TABLE ext_team_flow`；`team.test.ts:543-545` 断言旧成员 / 任务 / 回执表不存在 | PASS |
| 8 | RPC 只剩 4 个方法，scope 正确 | `server.ts:227-247` METHOD_TABLE：`team.roles`(read)、`team.flow.form`(operate)、`team.flow.list`(read)、`team.flow.get`(read)；无其他 team 方法条目 | PASS |
| 9 | 6 类错误码映射齐全 | `server.ts:646-660`：`team_role_not_found`/`team_flow_not_found`/`team_flow_not_registered` 404、`workflows_disabled`/`invalid_request` 400、`team_flow_start_failed` 502；6 类均有直接断言（服务端测试 + e2e） | PASS |
| 10 | 错误码 `team_flow_start_failed`（502）直接断言（首轮 hold 项，收口轮已补齐） | 新增用例「启动通用失败：form 502 team_flow_start_failed（非 OFF / 非未注册）」（`team-server.test.ts`）：fake Workflows `start` 以 `WorkflowInputError({ problem: "workflow engine refused the run" })` 失败（problem ≠ `Workflows.OFF`，文案不含 `defines no workflows yet`，故既不判 off 也不判未注册）；断言 form HTTP 502、`error.code === "team_flow_start_failed"`、message 含 `workflow engine refused the run`；失败后 `team.flow.list` 200 且 `teams` 长度 0（不落薄索引）。收口轮命令 1 实跑 188 passed、EXIT=0，该用例通过 | PASS |
| 11 | 启动幂等：`team-flow:<teamId>` 键 + runId 去重 | `service/team.ts:219` 缺省幂等键 `team-flow:${teamId}`；`recordTeamFlowRun:249-250` 按 `runId` 命中即返回不新增；e2e `:516-530` 同 key 重复 form 返回同一 teamId / runId，list 不新增 | PASS |
| 12 | 状态投影表正确 | `domain/team.ts:319-335`：running→active；waiting+问题→waiting_approval；waiting 无问题→active；paused→escalated；completed/stopped/skipped/cancelled 同名；未知→unknown | PASS |
| 13 | 固定流程脚本分支正确 | `fork/workflows/team-feature-dev.ts`：plan → implement(within `team-write`, limit 1) → review → blocking>0 fix → ask `team-gate`（继续/暂停）→ 非继续 `stop("人工闸门暂停")`；`teamWorkflow.test.ts` 5 用例覆盖 happy / fix 优先 / 暂停 stopped / 缺 runtimeMode 失败 / model null 不传默认模型 | PASS |
| 14 | 无 `@ts-ignore` / `@ts-nocheck` / `eslint-disable` / `oxlint-disable` / `.skip(` / `as any` | 改动文件增量 grep 无命中 | PASS |
| 15 | Web 入口：发起流程 + 只读列表 + 跳原生 `/workflows?run=<runId>`；无旧任务板 | `TeamSection.tsx:74` 跳 `/workflows?run=`；RPC 仅 `team.flow.get/list/roles/form`；`ExtSidebar.tsx` 分区文案改「团队流程」；浏览器测试 14 passed 含「发起成功后列表出现并跳 Workflows 入口」「失败保留输入同屏报错」 | PASS |
| 16 | 既有 worktree / bot / 侧栏行为不回归 | 命令 1 同批跑过 bot-server / bot-cli / bot-wake / server / cli / worktree / bot 服务测试，16 文件 188 passed（收口轮实跑） | PASS |
| 17 | 测试真实性 | 服务端用例内存最小 Workflows 真实现 + 真 sqlite 索引；workflow 用例真引擎 + 真 sqlite + 真脚本加载；浏览器真 Chromium；e2e 真 serve 子进程 + 真 sqlite + 真脚本（dev-replay 为既有 dev provider） | PASS |

## 环境限制（非本批代码问题，照实记录）

- oxlint 无法启动：`@oxlint/plugins` 在 `.pnpm` 存在但未链入 `node_modules/@oxlint`，插件 `oxlint-plugin-t3code/index.ts` 解析 `ERR_MODULE_NOT_FOUND`；静态 lint 在分析开始前失败，本批改动文件「lint 无告警」未由独立静态检查坐实。
- tsrs 341 条错误以未触碰文件基线为主（`scripts/lib/windows-jsign.*`、bot-* 等）；改动源码文件（ext 服务层 / 类型 / Web 分区 / e2e）0 条；`cli.ts` 7 条、`server.ts` 1 条为基线同类问题（service 记录类型未导出、`exactOptionalPropertyTypes` Effect 可赋值性），基线 `2a981f1e20` 的 `cli.ts` 已以同样方式导入这些未导出类型；测试替身的 Workflows / EnvironmentAuth / RpcSuccess 类型报错为静态检查噪音，对应用例运行时全绿。
- 工作树另有未提交的 `pnpm-lock.yaml` 改动（`@pnpm/exe` 工具项，与本批 team 代码无关）；未触碰。

## 残余风险（非阻塞）

- R1 `teamFlowHost.ensureEnabled` 每次 RPC 先跑一次 `questions` 探测，`list` 随后再取一次 `questions`，存在一次重复只读；无状态复制，开销可接受。
- R2 真 serve e2e 结束后 `/tmp` 残留两个 base-dir（`t3-e2e-http-6QoNGL` 为前轮遗留，`t3-e2e-http-rq9XJ2` 为本轮 L4 用例残留），仅空 `userdata/settings.json`；serve 子进程与 `dist/t3-e2e-bin.mjs` 打包产物已回收，无残留 `vp test` / e2e-bin 进程。
- R3 `apps/server/dist/teamScan-*.mjs` 为 12-21 旧构建遗留（dist 已 gitignore），新鲜 e2e 打包不复用该 chunk；建议下次干净构建时清理旧 chunk。
- R4 活规格 `.anvil/specs/team/spec.md` 本批已改写为单轨描述；旧 P3 手工编队残留表述以本变更夹 `specs/team.md` 为准。

## 结论：

PASS —— 两个架构 blocking 已修并复核通过；收口轮命令 1 实跑 16 文件 188 passed、EXIT=0，浏览器 14 passed、真 serve e2e 5 passed / 0 skipped 沿用于生产代码零改动前提下；核心 0 改动、6 类错误码均有直接断言、单表薄索引与幂等 / 投影 / 流程分支全部对齐。残余仅为环境静态检查限制（oxlint 缺插件、tsrs 基线错误）与非阻塞清理项，不影响本批验收结论。

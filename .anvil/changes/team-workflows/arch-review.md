---
updated: 2026-12-27
---

# team-workflows · 架构审查（s3-review）

> 独立架构审查子 Agent（非实现者）填写；只读复核，唯一写入本文件。基线 `2a981f1e20`（`origin/fork/main`），工作树分支 `change/team-workflows`，改动未提交。

**架构级别:** 架构

**审查者:** 独立架构审查子 Agent（非实现者）

**审查输入:** 变更夹 `.anvil/changes/team-workflows/`（`proposal.md`、`specs/team.md`、`tasks/01-single-track-workflows.md`）；终稿契约 `team-workflows-contract.md`（角色层 / 原生 Workflows 编排层 / ext 薄适配层 / Web+CLI 入口 / 旧手工编队下线 / 核心 0 改动）；当前代码（`packages/ext/src`、`apps/server/src/ext`、`apps/web/src/ext`、`fork/workflows/`、`tests/e2e/`）。活规格 `.anvil/specs/team/spec.md` 为旧 P3 手工编队时代描述，回填属后续范围，不在本批写权内，仅作背景。

**架构影响判断:** 见下。本批动模块边界与适配层依赖方向：ext 包保持纯 TS、不反向引用核心；核心 Workflows 服务只在 `apps/server/src/ext/teamFlowHost.ts`（薄接线层）被 import 只读；删除旧手工编队状态机 / 扫描 / worker / 任务板。

**影响面与共享面核对:**

- 核心源码 0 改动：`git diff 2a981f1e20 --name-only -- apps/server/src/workflows/ packages/contracts/` 输出为空；`packages/contracts` 无改动。
- 依赖方向：`packages/ext/src` 内 `grep @t3tools` 无非类型 import；`teamFlowHost.ts:13` 对 `@t3tools/contracts` 为 `import type { WorkflowQuestion }`（类型只读），`teamFlowHost.ts:14` 只读 import 核心 `Workflows.ts`。ext 包不持有核心服务引用。
- 共享文件：`apps/server/src/ext/server.ts`（RPC 信封 / scope / 参数校验 / 错误码映射）、`apps/server/src/ext/cli.ts`（CLI 子命令）、`apps/web/src/ext/TeamSection.tsx` + `types.ts`（Web 分区）；无跨层共享可变状态。
- 薄索引：`packages/ext/src/store/team.ts` + `store/sqlite.ts` 只保留 `ext_team_flow` 一张表（`runId → 记录`），详情一律回读核心 Workflows；无冗余状态表 / 缓存。
- 直接调用方与守卫：`createTeamFlowHost` 唯一消费方为 `server.ts:743`，结果在 `server.ts:745` 的 `Effect.promise` 内 await；`METHOD_TABLE`（`server.ts:227-247`）守 scope 与必填参数。

**声明表（仅本批碰到的）**

**A 主轴与步骤:**

| 主轴·步             | owner      | 文件                                                      | 操作                                                                          |
| ------------------- | ---------- | --------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 发起流程（主要）    | ext 服务层 | `packages/ext/src/service/team.ts` `prepareTeamFlowStart` | 读角色定义、拼 Workflow 启动 payload、生成幂等键                              |
| 发起流程（主要）    | ext 薄宿主 | `apps/server/src/ext/teamFlowHost.ts` `form`              | `await ensureEnabled()` → `Workflows.start` → 落薄索引 → `Workflows.get` 投影 |
| 列表 / 详情（主要） | ext 薄宿主 | `teamFlowHost.ts` `list`/`get`                            | `await ensureEnabled()` → 读索引 → `Workflows.list/get/questions` 投影        |
| 角色查询（局部）    | ext 服务层 | `service/team.ts` `listRoles`                             | 本地扫 `.t3/team/roles`，不经核心                                             |
| Web 入口（局部）    | Web ext    | `TeamSection.tsx`                                         | 发起表单 / 只读列表 / 步骤与问题 / 跳转 `/workflows?run=<runId>`              |
| CLI 入口（局部）    | server CLI | `cli.ts`                                                  | `roles` 本地；`list`/`show`/`form` 经运行中服务器 RPC                         |

**B 归属方（owner）:**

- **packages/ext 服务层（`service/team.ts`、`domain/team.ts`、`store/team.ts`）**
  - Decides：角色槽位校验、角色字段（`runtimeMode`/`interactionMode`/`model`）缺省与报错、幂等键语义、薄索引读写、状态归并 `deriveTeamFlowStatus`。
  - Holds or writes：`ext_team_flow` 索引行。
  - Does not own：核心 Workflows 运行状态、线程、回答 / 恢复 / 取消（归核心 Workflows 原生页面与 `t3 workflow`）。
- **ext 薄宿主（`teamFlowHost.ts`）**
  - Decides：off / 未注册 / 启动失败 / 未找到四类错误的扩展层映射；开启态探测方式。
  - Publishes to：`TeamFlowHost` 接口（被 `server.ts` 消费）。
  - Does not own：角色定义、索引持久化细节、核心 run 生命周期。
- **RPC 接线层（`server.ts`）**
  - Decides：方法表 scope（`team.roles`/`flow.list`/`flow.get` = read；`flow.form` = operate）、HTTP 错误码映射、认证 / scope 守卫。
  - Used by：Web、CLI、e2e。
- **核心 Workflows（`apps/server/src/workflows/`，未改动）**
  - Holds or writes：run / step / question 真源、引擎启停、线程与恢复。
  - Does not own：ext 角色与薄索引。

**重叠检查记录:**

| Pass | Item             | Owners(path:line)                                                                                             | Verdict    | 理由 / 选定 owner                                                      | 改什么 |
| ---- | ---------------- | ------------------------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------- | ------ |
| 1    | 流程状态归属     | 服务层 `deriveTeamFlowStatus`（`domain/team.ts:319-335`）；薄宿主只透传 `run.status`（`teamFlowHost.ts:138`） | 一个 owner | 状态归并规则唯一在服务层；宿主不二次判状态                             | 无     |
| 2    | off 判定         | 薄宿主 `ensureEnabled`（`teamFlowHost.ts:180-181`）；核心 `Workflows.off` 仅被引用不被改动                    | 分开       | 宿主负责把 off 信号翻译成 `TeamFlowDisabledError`；核心 off 行为归核心 | 无     |
| 3    | 索引行写入       | 服务层 `recordTeamFlowRun`（`service/team.ts`）；宿主 `form` 只调用不直写 SQL                                 | 一个 owner | 持久化唯一在 ext 服务层                                                | 无     |
| 4    | 错误码 HTTP 映射 | `server.ts` `mapServiceError`（`server.ts:618-660`）；宿主抛扩展层错误类                                      | 分开       | 错误类归宿主 / 服务层，HTTP status + code 归接线层                     | 无     |

**D 计划依赖图:**

| From                                  | To                                                      | 主轴步骤            | 允许 / 禁止                    |
| ------------------------------------- | ------------------------------------------------------- | ------------------- | ------------------------------ |
| `apps/server/src/ext/teamFlowHost.ts` | `apps/server/src/workflows/Workflows.ts`（只读 import） | form/list/get 调用  | 允许：薄接线层只读引用核心服务 |
| `apps/server/src/ext/teamFlowHost.ts` | `@t3tools/contracts`（type-only `WorkflowQuestion`）    | 问题投影            | 允许：类型只读                 |
| `apps/server/src/ext/server.ts`       | `packages/ext/src/service/team.ts`                      | roles/form/list/get | 允许：ext 服务层在上游         |
| `packages/ext/src/**`                 | 核心 `apps/server/src/**`                               | —                   | 禁止：反向依赖；grep 无命中    |
| `packages/ext/src/**`                 | `@t3tools/*` 运行时 import                              | —                   | 禁止：grep 无非类型 import     |

**删除项与替代:**

- 旧方法 `team.list/get/form/updateTask/receipt/escalate/finish/scan` → 替代为 `team.roles`、`team.flow.form/list/get`；旧方法在 `server.ts` 方法表无条目，e2e 循环 8 个旧方法均 404 `unknown_method`（`tests/e2e/team-flow-http.e2e.test.ts:596-609`）。
- `teamCore.ts` / `teamScan.ts` / `teamWorker.ts` / `teamWorkerRunner.ts` → 已删除（`git diff --stat` 显示 -213/-189/-171/-68 行）；运行 / 扫描 / 并发编队职责由核心 Workflows 承担。
- 旧 `ext_team*` 成员 / 任务 / 回执表创建 → 替代为单表 `ext_team_flow`；schema 测试断言旧表不存在。
- 旧 Web 任务板（成员 / 任务 / 回执视图） → 替代为「发起固定流程 + 只读流水线列表 + 跳转 Workflows 原生页」。

**发现:**

- **Blocking-1（已关闭）关闭态 `get` 误落 404，off 与未找到被混淆。** 初版实现先查本地索引、未命中即抛 `TeamFlowNotFoundError`，未先过 off 闸门；在核心动态代理下关闭态未知 id 返回 404 `team_flow_not_found`，而非契约要求的 400 `workflows_disabled`。
  - 现证据：`teamFlowHost.ts:202-207` `get` 先 `await ensureEnabled()` 再查索引；`teamFlowHost.ts:183-184`、`218-219` `form`/`list` 同序；e2e `:285-291` 关闭态 get 断言 400 `workflows_disabled`；服务端测试 `team-server.test.ts:304-308`（直注 off）、`:323-325`（代理包 off）同断言。
- **Blocking-2（已关闭）off 判定用对象恒等，对运行时动态代理失效。** 运行时注入的 Workflows 服务是每次调用转发到当前生效服务的代理对象（`WorkflowRuntime.gate` 内 `service` 闭包），恒不等于 `Workflows.off`；`service === Workflows.off` 恒为 false，关闭态探测失效。
  - 现证据：恒等判定已删除，改为行为探测 `teamFlowHost.ts:171-181`：`ensureEnabled` 跑 `Effect.runPromise(service.questions)`，off 下 `questions` 以 `WorkflowInputError(OFF)` 拒绝 → `isOffError`（`:56-58`）→ `TeamFlowDisabledError`；`service.get/list/questions` 的 OFF 错误在 `:193`、`:209`、`:221`、`:222` 统一映射。回归守卫：`team-server.test.ts:269-277` `delegatingWorkflows` 复刻代理形状（`!== Workflows.off`），`:311-326` 代理包 off 三路 400，`:328-344` 代理包开启 fake 三路 200。
- 其余逐条核对（无阻塞）：
  - 角色 md：缺 `runtimeMode` 不静默默认，报错点名 `runtimeMode`（e2e `:418-429`；`service/team.ts` 解析）；旧 `permissionMode` 字段忽略。
  - 薄索引只留 `ext_team_flow`；无第二份状态表 / 缓存。
  - 4 个 RPC 方法与 6 类错误码（`400 invalid_request` / `404 team_role_not_found` / `404 team_flow_not_found` / `400 workflows_disabled` / `404 team_flow_not_registered` / `502 team_flow_start_failed`）与 `server.ts:618-660`、`host:68-78` 一致。
  - 固定流程脚本 `fork/workflows/team-feature-dev.ts`：plan → implement → review → fix(blocking>0) → `ask("release", { kind: "team-gate" })` → 继续 `{ ok:true }` / 暂停 `stop`；脚本无 import，`agent()` 所用键均在 `AGENT_OPTIONS` 内。
  - 类型安全：改动文件无 `as any` / `@ts-ignore` / `@ts-nocheck` / `eslint-disable` / `oxlint-disable` / 测试 skip（grep 无命中）。
  - 测试真实性：服务端用例为内存最小 Workflows 真实现 + 真实 sqlite ext 索引；Workflow 用例真引擎 + 真 sqlite + 真脚本加载；浏览器用例真 Chromium；e2e 为真 serve 子进程 + 真 sqlite + 真 Workflows 脚本（dev-replay 为既有 dev provider，允许）。

**残余风险（非 blocking）:**

- R1 `ensureEnabled` 每次 RPC 先跑一次 `questions` 探测；`list` 随后在 `:222` 再取一次 `questions`，存在一次重复只读；无状态复制，开销可接受。
- R2 类型 / lint 静态检查受环境限制：`effect-tsgo vp check` 因缺 `@oxlint/plugins` 无法启动 oxlint（环境基线，非本批引入）；`tsrs` 报错含大量未触碰文件的基线错误。本批改动文件「无类型错」未由独立静态检查完全坐实，结论由下述测试间接覆盖。
- R3 真 serve e2e 改动后全量 5 用例由主线程后台串行跑（日志 `o_0002jIe74Mp/e2e-final.log`）；本轮复核为避免并发未复跑。前一轮全量 5 passed；本次改动为错误码映射收紧与旧方法用例扩到 8 个。
- R4 活规格 `.anvil/specs/team/spec.md` 仍为旧 P3 手工编队描述，需在后续回填；不影响本批架构判定。

**测试复跑记录（串行，无残留进程）:**

- 独立复跑：`vp test run packages/ext/src/service/team.test.ts apps/server/src/ext/teamWorkflow.test.ts apps/server/src/ext/team-server.test.ts apps/server/src/ext/team-cli.test.ts` → 4 文件 53 passed（101s / 6.98s / 3.60s / 2.64s 分文件）。
- 独立复跑：`PLAYWRIGHT_BROWSERS_PATH=/home/user/pw-browsers vp test run apps/web/src/ext/ExtSidebar.browser.test.tsx` → 14 passed（90.37s，真 Chromium）。
- 聚焦复跑：e2e 首个认证用例单独 `-t unauthenticated` → 1 passed（58.4s）；首轮并发下该用例曾因争用失败，隔离串行后通过，判为环境争用而非代码缺陷。
- 主线程已复跑（未由本审查者重复执行）：`team-server.test.ts` 9 passed；ext/server/web 静态/rpc/extActions 16 文件 187 passed；browser 14 passed。

**blocking:** 0

**结论:** PASS

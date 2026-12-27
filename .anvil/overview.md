---
updated: 2026-12-28
---

# 总方案 · T3 Code 自家 fork（worktree · bot · agent team）

> **这份文件是项目的总方案 —— 大方面与关键细节都记在这里。**
> **阶段一期间它是唯一载体**（`specs/` `changes/` 那时还没生成）；阶段二起细节被抽走，它退回「纲」，只留结论 ＋ 指向。所以**它先厚后薄**，别因为「该下沉」就写薄。
> **判据**：写在这里的每一行，几个月后回看仍然成立。会变的、某一次需求才要的 → 一律下沉。
> **单需求 spec 绝不写进来**（那是 `.anvil/changes/<变更>/`）。
> **章号即锚点**：下面十章**不重排、不新增顶级章** —— `SKILL.md` / `layout.md` 是按「第 6 章」指事的，章序一变那些指向就空转。补写老项目也归到对应章，不另起一套。
> **用图说话**：结构 / 关系 / 流程 / 分层 / 时序，**能画图就别堆长句**（围栏写在 md 里，不贴外部图片）。
> **细节真源指向**：原方案 → `<reports/... 或 docs/...>`；域真相 → `.anvil/specs/<域>/spec.md`；**架构基线（模块边界 / 契约）→ `.anvil/specs/<域>/design.md`**；硬决策 → `.anvil/decisions/`（定义见 skill `references/layout.md`「判断规则」）。
> **两份同源**：本文件是**真源**（agent 读）；改完立即整份重建 `.anvil/overview.html`（给人看）。同目录、不带版本号。

## 1 要什么

**终态**：一份自家的 T3 Code fork —— 保留上游原生体验与机制，把 **worktree、bot、agent team** 三样做成一等公民，并且每次上游发稳定版都能低成本同步回来。给本人（owner）及其派出去的 bot、团队用。

**成功长什么样**：

- **跟随上游不费力**：上游发新 stable tag 后跑一次 `fork/sync.sh`，自家改动 rebase 到新 tag、过核心改动预算闸（核心 ≤5 文件 / ≤200 行）、推送；核心代码里不出现 bot / team 字样。
- **worktree 是一等公民**：能独立建档、设父子、设归属、设保护位；受保护的 worktree，自动清理不会碰它。
- **bot 是一等公民**：bot 有身份、自己的家目录、持久记忆、信箱；能被派消息、被唤醒、会回执；和它说话就是 T3 原生 thread。
- **agent team 随叫随到**：项目里放几份角色 md（prompt / 工具子集 / 模型 / runtimeMode / interactionMode），按项目、按次拉起 T3 原生 Workflow 固定流程；无家目录、无跨次记忆；owner、bot、普通线程都能调。

## 2 不做什么

1. **不另造聊天 / 消息 / 事件 / 调度** —— 聊天用 T3 原生 thread，派活与事件用原生 `message.dispatch` / Orchestrator / EventSink。为什么：重造一套必然与上游分叉，直接违背跟随上游的目标。
2. **不把角色与派活塞进 provider（opencode / Claude 等）里实现** —— 落在 T3 扩展层，跨 provider 一致。为什么：provider 内的自定义 agent 是进程内子代理，T3 对其只读，也拿不到 T3 的 worktree 隔离、回执与审批。
3. **不把 agent team 做成常驻身份，不依附 bot** —— 不给它家目录、跨次记忆。为什么：持久身份是 bot 的事，team 只是一次性编队。
4. **不搬 Orca 的外围**（connector / import / google-setup 等）—— 只搬 bot 与 worktree 的核心语义。为什么：与目标无关，搬进来就是核心负债。
5. **不 merge upstream，只 rebase 到 stable tag** —— 为什么：merge 会积累长期合并债，核心 diff 预算无法维持（见决策 0001）。
6. **不覆写上游自有文件（根 AGENTS.md 等）** —— 本项目约定和说明写进新增文件（扩展自有 AGENTS.md、`fork/` 文档）或模板约定的明确段落。为什么：上游文件是 rebase 基座，覆写就产生核心冲突。**元约束⑤本项部分不适用**：根 `AGENTS.md` 不能加常驻入口，替代读取路径为 `fork/README.md`（开发规范索引）与 `fork/core-touches.md`（核心触点与预算），改核心文件前必须先读这两份；扩展路径的常驻规则在 `packages/ext/AGENTS.md`。
7. **P1–P3 不挂 T3 原生 MCP 工具** —— 先走 CLI + 扩展自有路由。为什么：挂载会新增对 `McpHttpServer` 等三个核心文件的改动，超预算；原生 MCP 挂载留作单点注册的后继项（属于「以后做」）。
8. **不做无认证 HTTP 入站口**（类似 Orca 的 `/inject`）—— 属于「以后做」，当前不需要；已认证的本机扩展 RPC（`POST /ext/rpc`）是 P1 的扩展管理入口，不属于入站口。
9. **P1–P3 不动 Web UI** —— 界面入口放 P4（属于「以后做」），P4 范围到阶段一·2 再拍板。

## 3 关键功能框架

```
┌──────────────────── 上游 T3 Code（跟随，不改自家逻辑） ─────────────────────┐
│  Web / CLI · WebSocket RPC · MCP 工具面                                      │
│  OrchestratorV2  ──►  EventSinkV2（事件回放 + 实时订阅）                     │
│  thread · run · worktreePath · runtimeMode · message.dispatch                │
└───────────▲───────────────────────────────────────────────────▲──────────────┘
   唯一核心插入点：清理谓词加「受保护跳过」        公开读：EventSinkV2.stream
   （storageCleanup，≤10 行）                      公开写：OrchestratorV2.dispatch
┌───────────┴───────────────────────────────────────────────────┴──────────────┐
│ 扩展层  packages/ext + apps/*/src/ext    独立库 stateDir/ext/ext.sqlite      │
│  ① worktree 实体：独立 id · 路径 · 父子 · 归属 · 保护位                     │
│  ② bot 身份：家目录 · 持久记忆 · 信箱 · 唤醒 · 回执 · 业主闸门               │
│  ③ agent team：角色定义 md（一次一队）──► 起临时 thread 干活                │
└──────────────────────────────────────────────────────────────────────────────┘
            ▲                         ▲                         ▲
     你（owner）                    bot                   普通 thread   ← 统一调用入口
```

- **跟随上游的 fork 骨架**：`main` 镜像上游只快进；`fork/main` 上自家提交全部 rebase 在官方最新 stable tag 上；`fork/sync.sh` 一条命令同步并跑核心改动预算闸；`fork/core-touches.md` 记录已核实的核心触点。**边界**：自家代码只在白名单路径（`packages/ext/`、`apps/*/src/ext/`、`fork/`、`.anvil/`、`tools/`、`hooks/`、`DESIGN.md`、`tests/`），核心只做通用小改（见决策 0001、0005、0006）。
- **worktree 一等公民**：独立实体（id、路径、项目、父子、归属、保护位）＋ 独立命令组 list / show / create / set / rm / ps；清理保护接进核心清理谓词。**边界**：不替换原生 `thread.worktreePath`，thread 与 worktree 是引用关系。
- **bot 一等公民**：身份与配置、自己的家目录（持久记忆）、信箱（消息类型、回复、状态）、唤醒与回执（走原生派消息与 run 事件）、写操作闸门（合并 / 关闭 / 评论 / 删分支 / 删文件 / 清工作区先入审批队列）。**边界**：bot 的聊天界面就是原生 thread，不另造会话；记忆是它自己的文件，不进核心库。
- **agent team（单轨 Workflows，2026-12-27 改写）**：角色定义 md（name / description / prompt / 工具子集 / modelInstance+model / modelOptions / runtimeMode / interactionMode）放在项目里；一次调用 = 起一个 T3 原生 Workflow run（固定流程 `team-feature-dev`：plan → implement → review → fix → 人工闸门），编排 / 步骤状态 / 重试 / 暂停恢复 / 人工审批全部归原生 Workflows；ext 只留 `teamId ↔ runId` 薄索引 `ext_team_flow`，查看 / 回答 / 恢复 / 取消走 `/workflows?run=<runId>` 与 `t3 workflow`。**边界**：无家目录、无跨次记忆；与 bot 解耦，`callerKind=bot` 只作调用方标识。旧手工编队（任务板 / 成员回执 / 子进程 worker / 扫描 / teamCore）已下线。
- **扩展底座**：`packages/ext`（domain ← store ← server ← web/cli 单向依赖）＋ `apps/server/src/ext` 薄接线（启动注册扩展 host）＋ CLI 子命令 ＋ 扩展自有 RPC 路由；数据放独立库 `stateDir/ext/ext.sqlite`，不进核心迁移链。**边界**：只经核心公开服务与事件对接，不改核心表结构（见决策 0002）。

## 4 视觉 / 交互

**基调**：P1–P3 没有界面改动；Web 界面的新增入口全部在 P4，且全部在上游 T3 现有框架内做（沿用上游布局、主题、组件库），不另立设计体系。

- **形态 / 布局**：**布局与信息层级参考 Orca**（左侧栏按分区承载 Bot / Agents 列表 / 任务导航，主内容区是当前 thread，右侧栏放详情，抽屉 / dock 承载看板与终端）；**视觉语言（配色 / 字体 / 圆角 / 动效）与组件库沿用上游 T3**，不另立设计体系；P4 在左侧栏加三个分区——工作区（worktree 列表 + 保护位标记）、Bot（列表 + 状态）、团队调用（一次性调用入口），现有 thread 页加 bot / worktree 标记，不新增顶级路由；细表在 `DESIGN.md` 第 4 节
- **设计语言**：沿用上游主题与 shadcn/ui 变量体系（亮暗两套、圆角、字体、间距、动效档位全部照上游），**不新增品牌色**；色值与设计值不在此重复，见 `DESIGN.md` 第 1–3 节
- **关键交互原则**：
  1. 新增能力只从侧栏三个分区进入，不新增顶级路由：点侧栏分区即看到对应列表（端到端可测：进入首页 → 侧栏可见三个分区 → 点击即出列表）
  2. 破坏性动作先审批：合并 / 关闭 / 评论 / 删分支 / 删文件 / 清工作区点击后先入审批队列，审批前可撤回（端到端可测：点击 → 出现待审批项 → 撤回后列表回到原状）
  3. 操作失败就地报错、保留输入，不整页跳转（端到端可测：触发失败 → 同屏出现错误文案 → 输入未丢）
  4. 键盘可达：新增条目可 Tab 聚焦、Enter 触发、Esc 关闭浮层、焦点可见（端到端可测：只按 Tab/Enter/Esc 完成一次打开与关闭）
  5. 亮暗两套主题与上游一致，不引入第二套视觉规范（端到端可测：切主题后新增区域无孤立色值）
- **UI 组件库**：shadcn/ui（沿用上游 `base-mira` / zinc / lucide 配置；详见根 `DESIGN.md` 第 6、8 节）
- **定稿指向**：根 `DESIGN.md`（第 1–3 节色板 / 字体 / 设计值，第 4–5 节布局与交互契约，第 6、8 节组件白名单与清单）

## 5 直出原型 · 实测结论

- 跑通：worktree 最小实体落 ext.sqlite、核心清理保护位生效、核心改动预算守住（证据见下条）
  - **worktree 最小实体落库**：`t3 ext worktree add / protect / unprotect / list / rm` 读写 `<stateDir>/ext/ext.sqlite`，并在 protect / unprotect / rm 时同步重写保护清单 `<stateDir>/ext/protected-worktrees.txt`（CLI 冒烟实测 `/tmp/t3proto/base`：add→protect→list→unprotect 输出正常，`ext.sqlite` 生成；见 `packages/ext/src/store/sqlite.ts`、`apps/server/src/ext/cli.ts`）。
  - **核心清理保护位生效**：清单内的 worktree，存储自动清理跳过并报 `Protected`；从清单移除后同一清理服务下一轮直接清理（实测 `vp test run apps/server/src/storageCleanup.test.ts -t "extension protection manifest"`：1 passed / 175 skipped；新增测试 “keeps a worktree listed in the extension protection manifest”）。
  - **核心改动预算守住**：按决策 0001 + 0005 + 0006 的白名单，核心触点 4 个文件 / 35 行：`storageCleanup.ts`（+10）、`storageCleanup.test.ts`（+18，新增 1 条保护清单测试）、`binCli.ts`（+5，ext 子命令注册）、`server.ts`（+2，`extRpcRouteLayer` import 与注册）；其余全部在 `packages/ext/`、`apps/server/src/ext/` 与 fork 自建 `tests/` 白名单内。
- 推翻：packages/ext 不能独立承载 effect CLI；核心清理保护位不能在外层提前 return（证据见下条）
  - **「packages/ext 可独立承载 effect CLI 命令」被推翻**：`packages/ext` 不是 workspace 包，直接 import `effect` 解析失败 → CLI 命令树放到白名单 `apps/server/src/ext/cli.ts` 做薄接线，领域模型与存储仍留在 `packages/ext`（不改安装依赖）。
  - **「核心清理里在外层提前 return 保护」被推翻**：外层提前返回会丢失 `cleanWorktrees` 的 `{waiting, kept}` 返回值，清理运行时报错 → 保护判断必须放进内层 `Effect.gen` 中走 `keep("protected")`。
- 待验：定向类型检查（证据见下条）
  - **扩展 RPC 路由挂真实 server：已验。** `POST /ext/rpc` 经真实 server 子进程 HTTP 打通（L4 9 例），进程内 `ext-rpc.e2e` 4 例；合计 67 passed（service 21 · cli 16 · server 17 · 进程内 4 · L4 9）；anchor-check `worktree 9 / 8 / 1`；gate accept 8 / 0。
  - **定向类型检查**：根 `vp run check` 因 marketing 未装 astro 失败，`effect-tsgo` 缺平台二进制 `@effect/tsgo-linux-x64` 未跑通；当前以 vitest 运行与 CLI 冒烟为实测证据。
  - **P2/P3 收尾 + P4 Web 入口（r8，2026-12-21）**：bot 唤醒/回执桥接 `OrchestratorV2.dispatch` / `EventSinkV2.stream`（缺服务 503 不静默）；team 成员真实子进程 worker 边界 + 超时/缺回执幂等扫描 `team.scan` / 周期挂接；补齐独立验收点名的直接断言（`bot_message_not_found` 404、审批二次决定 400、`missing_receipt` 升级）与守卫（`markWaking` 仅 pending、终态编队拒回执）；P4 最小可验收切片落在 `apps/web/src/ext/**`（侧栏三分区、审批队列、团队调用、thread 双标记），核心仅 `AppSidebarLayout.tsx` +2 行，核心预算 5 文件 / 37 行。合并树串行测试见第 5 章证据报告 `output/batch2/merged2-test-report.md`；类型检查仍因 astro / tsgo 平台包缺失未跑通。
  - **独立复核与补口（r9，2026-12-21）**：四路只读独立复核 —— team PASS（0 blocking、7 nit）、核心预算与接线 PASS（核心四文件零 diff，预算 5 文件 / 37 行，METHOD_TABLE↔switch 33↔33，CLI 29 叶子全挂）、bot PASS（0 已证实 blocking、6 nit）、Web 证据不足（静态倾向有条件 PASS，浏览器会话连接超时）。本轮补齐：team 周期扫描挂到 `extRpcRouteLayer`，新增真 serve L4 `team-scan-http.e2e.test.ts` 2/2（含 `team.scan` 超时升级落库）；Web 补 worktree create/update、bot 唤醒前置判定/审批拒绝、团队任务板详情（`team.get`），单元+SSR 22 passed。真 serve 实测 `bot.message.wake` 返回 503 `bridge_unavailable`（ext 路由上下文未解析到核心 V2 标签，根因未定位、核心装配超预算未修），bot-bridge 保持 todo。
  - **P2 bot + P3 team 合并验收（fork/main 3f5635e827 基线合并）**：合并树（worktree + bot + team 三域，共享底座 cli.ts / server.ts / sqlite.ts / extCliHelper.ts 已合并接线）串行套锁复跑 23 个测试文件 **135 passed / 0 failed**：service 52（worktree 21 · bot 18 · team 13）· server ext 进程内 65（cli 16 · server 17 · ext-rpc 4 · bot-cli 6 · bot-server 9 · team-cli 5 · team-server 8）· L4 真子进程 18（既有 worktree 9 · bot-identity 5 · bot-rpc-http 1 · team-form 2 · team-rpc-http 1）；`remove-worktree` 与 `team-rpc-http` 真进程均真绿；核心文件零改动、核心预算仍 4 文件 / 35 行。类型检查因缺 astro / `@effect/tsgo-linux-x64` 仍未跑通（兜底 plain tsc 非权威，不作绿证）。
  - **收官收口（r11，2026-12-21）**：① **bot 唤醒真 serve 成功链路 PASS**：`tests/e2e/bot-wake-l4.e2e.test.ts` 1/1（111s，`output/batch3/wake-l4-r11.log`）—— 真 serve + dev-replay provider，真 CLI 建项目并跑完首轮，`POST /ext/rpc` 走 `bot.create → bot.message.dispatch → bot.message.wake`，核心真实执行第二轮，原消息 `replied` + outbound reply 落库，回复文本非空且不等于 `"completed"`；订阅先记 sequence 基线再投递新事件，首条终态后卸载。② **team 成员接核心线程派发 PASS**：新增 `apps/server/src/ext/teamCore.ts`（`ThreadLaunchService.launch` 起真实线程、等终态、读投影、写成员回执，走既有扫描收编；失败/超时写失败回执），`tests/e2e/team-core-l4.e2e.test.ts` 1/1（174s，`output/batch3/team-core-l4.log`）：`externalRef=thread:team:<memberId>`、周期扫描收编成员/任务 `done`、摘要为核心 assistant 文本。③ **P4 真浏览器交互 PASS**：mbpm2 真 app 页面执行 10 步（三分区可见 → worktree 创建/保护/受保护删除禁用 → bot 派消息/唤醒前置/审批 → 团队表单/任务板 → server 读回），`P4_BROWSER_OK`、`consoleErrors:[]`、`pageErrors:[]`、三张截图（`output/batch3/p4-evidence-mbpm2/`）；配套 `SectionPanel` empty 状态渲染 children 修复已合入本树。④ **断言与旧 nit**：退订 / Effect PubSub subscriber 计数 / 扫描 loop stop / `recordBridgeReply` archived 无 prior 抛错均有直接断言；stale 注释已改；`pnpm-lock.yaml` 不入 diff（新树从 `origin/fork/main` 起，不引入锁文件 churn）。⑤ **类型检查/lint 边界**：补 `@effect/tsgo-linux-x64` 后 `effect-tsgo oxlint` 改动文件 0 errors / 5 既有 warnings；tsgo 全量在 4GB vm 会 OOM，改用 `--singleThreaded --checkers 1` 定向检查 `teamCore.ts` 无 TS 错误，另见既有基线错误（`server.ts` 旧行、`packages/ext` 既有严格模式问题），不伪造全绿。⑥ 独立交叉验收：**有条件 PASS（0 blocking / 8 条非阻塞 nit）**，确认写域白名单与核心零改动、两条 L4 真实、P4 补丁与证据一致；按复核意见归档 `r11-final-units.log`（55 passed）、`r11-final-team-server.log`（11 passed）、`r11-final-oxlint.log`（0 errors / 5 既有 warnings）、`r11-final-tsgo-teamcore.log`（teamCore 0 TS 错误，保留传递依赖既有基线错误），并把空回复占位由 `"completed"` 改为 `thread run completed with no assistant text`；`team-core-l4` 最终代码复跑 1/1 PASS（`r11-final-team-core-l4.log`，111.74s）。

## 6 逻辑 / 架构 / 技术

**技术选型**（每行**必带版本** —— 没写版本号 = 没写完）

| 层             | 选了什么                                                                                                       | 为什么                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 前端           | `React @19.3.0` + `Vite @8.4.0`（vite-plus-core） + `Tailwind CSS @4.3.3`                                      | 沿用上游 `apps/web` 栈，不引第二套构建 / 样式体系；P1–P3 不动前端 |
| 前端 UI 组件库 | `shadcn/ui`（`@shadcn/lint @0.1.5`；上游 `components.json`：style `base-mira` · baseColor zinc · 图标 lucide） | 上游已在用；新增组件只放 `apps/web/src/ext/`，不引第二套组件库    |
| 后端           | `TypeScript @6.0.3` + Node @22.16+ + `Effect @4.2.0`（`@effect/platform-node`、`@effect/cli` 同上游版本）      | 沿用上游服务端运行时与 Effect 服务模型，不引第二套框架            |
| 数据库         | 核心主库沿用上游 SQLite @v0.1.17；扩展库用 Node 内置 `node:sqlite @22.16+`（`stateDir/ext/ext.sqlite`）        | 与上游同栈、零新增依赖；扩展自有 schema 不进核心迁移链            |
| 构建 / 部署    | `pnpm @12.26.0` + `Vite @8.4.0` + `vitest`（`vite-plus @1.9.0`）                                               | 沿用上游 workspace 与测试工具链；不新增构建系统                   |
| 第三方服务     | 不适用                                                                                                         | 不接入外部 SaaS / 云服务；全部能力跑在本机 T3 server 与本地文件   |

**关键数据实体**（只写名字 ＋ 一句职责；字段与关系在 `design.md`）

| 实体          | 一句话职责                                                                                           |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| Worktree      | worktree 实体：独立 id、路径、所属项目、父子关系、归属与保护位                                       |
| Bot           | bot 持久身份：配置、自己的家目录与持久记忆归属                                                       |
| Bot 信箱消息  | bot 收发的消息与状态（待处理 / 已回复 / 已归档），关联原生 thread                                    |
| 审批项        | 写操作闸门的待审批记录（合并 / 关闭 / 评论 / 删分支 / 删文件 / 清工作区）                            |
| Team 角色定义 | 项目内的一份角色 md（name / description / prompt / 工具子集 / 模型 / runtimeMode / interactionMode） |
| Team 调用     | 一次固定流程：原生 Workflow run + `ext_team_flow` 薄索引，步骤 / 待答 / 结果回读 Workflows           |

**对外接口清单**（名词级：有哪几个口子 ＋ 一句用途；**契约细节在 `design.md`**）

| 口子                                      | 一句话用途                                                 | 契约详见                                                |
| ----------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------- |
| `t3 ext worktree / bot / team` CLI 命令组 | owner 与脚本管理三类能力的命令行入口，经 `binCli` 单点注册 | `.anvil/specs/worktree/design.md`（worktree 命令面）    |
| 扩展自有 RPC 路由                         | 客户端与 Web 调扩展能力的 RPC 入口，经 `ext-host` 单点注册 | `.anvil/specs/worktree/design.md`（RPC 方法表与信封）   |
| 核心清理保护位                            | 核心清理谓词读扩展保护清单，跳过受保护 worktree            | `.anvil/specs/worktree/design.md`（保护清单与清理契约） |
| `EventSinkV2.stream`                      | 扩展只读订阅原生 thread / run 事件，用于唤醒与回执         | 阶段二认域后落 `.anvil/specs/<域>/design.md`            |
| `OrchestratorV2.dispatch`                 | 扩展派消息、起临时 thread、传工具覆盖等原生写入口          | 阶段二认域后落 `.anvil/specs/<域>/design.md`            |

> **改这张表 = 改架构** —— 同批必须更新该域 `design.md` 模块表；只有这里改了、`design.md` 没动，就是架构静默漂移（本文件不拦提交，靠验收节点对账）。

**模块边界草图**（5–9 个模块名 ＋ 一句职责；细表与接口签名在 `design.md`）

| 模块          | 一句话职责                                                                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `worktree`    | worktree 业务域：实体管理、父子 / 归属 / 保护位与清理保护语义；内部按 domain → store → service 单向分层                                                               |
| `bot`         | bot 业务域：身份、家目录、持久记忆、信箱、唤醒回执与审批闸门；内部同向分层                                                                                            |
| `team`        | team 业务域（单轨 Workflows）：角色 md v2 解析、固定流程启动、`ext_team_flow` 薄索引与 Workflows 投影；宿主适配 `teamFlowHost` 只读核心 `Workflows` 服务，核心 0 改动 |
| `ext-store`   | 扩展库基础件：`ext.sqlite` 连接、建表、低层读写与受保护清单派生，不承载业务语义                                                                                       |
| `ext-host`    | 扩展 RPC 单端点 `POST /ext/rpc`：认证 / scope / params 校验 / 方法分发与错误映射，业务规则走各扩展 service，不直读写 store                                            |
| `core-bridge` | 只经核心公开面（`EventSinkV2.stream` / `OrchestratorV2.dispatch`）对接的适配层，隔离核心类型                                                                          |
| `ext-cli`     | CLI 命令树薄接线（`apps/server/src/ext/`），不承载业务逻辑                                                                                                            |
| `ext-web`     | P4 前端入口（侧栏三分区与 thread 标记，`apps/web/src/ext/`），只走 RPC                                                                                                |

**保护位数据流**：`ext.sqlite` 是保护位唯一真源；每次 `protect / unprotect / rm` 后由 `ext-store` 原子重写派生清单 `<stateDir>/ext/protected-worktrees.txt`，核心清理只读该清单、不回写；清单缺失或为空等价于无保护，行为与上游一致。

## 7 关键决策

> **改这一章 = 改决策** —— 同批必须有 `decisions/` 的对应记录（这里只写结论一行，论据在那）；只改这里、ADR 没动 = 决策没留痕（本文件不拦提交，靠验收节点对账）。

| 决策                            | 选择                                                                                                                                                 | 为什么                                                                                                                           | 放弃了什么                                                                                                                                              |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 跟随上游的方式（0001）          | `main` 镜像上游；`fork/main` 单提交 rebase 到最新 stable tag；核心改动 ≤5 文件 / ≤200 行                                                             | 冲突债最小、自家 diff 永远只有一层可审可回滚                                                                                     | 放弃 merge upstream、直接改核心不设预算、跟 nightly、核心写 bot / team 分支（见 `decisions/0001-fork-track-upstream-and-core-budget.md`）               |
| 扩展数据与边界（0002）          | 扩展独立成包、独立库 `stateDir/ext/ext.sqlite`，只走核心公开面，核心只留清理保护位                                                                   | 避开核心迁移编号与 schema 冲突，跟版不改核心                                                                                     | 放弃改核心 schema、靠共享 worktree 规则绕开保护位、provider 插件、直写核心库（见 `decisions/0002-extension-package-and-independent-store.md`）          |
| 扩展代码怎么组织（0003）        | 按业务域垂直切：`worktree` / `bot` / `team` 各含 domain → store → service；公共底座 `ext-store` / `ext-host` / `core-bridge` / `ext-cli` / `ext-web` | 单域改动集中、接口面窄、加能力不扩散；公共底座只做技术件                                                                         | 放弃按技术层横切（domain / store / server 各一层）：每加一个能力要同时改四处、扩散面大（见 `decisions/0003-ext-vertical-modules.md`）                   |
| 技术栈（0004）                  | 原有的一律复用上游：Node @22.16+、`Effect @4.2.0`、`pnpm @12.26.0`、`Vite @8.4.0`；新增存储用 Node 内置 `node:sqlite`                                | 与上游同栈、零新增依赖，跟随上游不用维护第二套工具链                                                                             | 放弃引入 ORM、第二套 Web 框架或独立数据库服务：多一套依赖与迁移体系，跟版冲突与运维成本都上升（见 `decisions/0004-reuse-upstream-stack.md`）            |
| fork 自带工具计哪里（0005）     | `hooks/` 纳入自家白名单，不计核心改动预算；核心预算只算上游原有文件                                                                                  | `hooks/commit-msg` 是本 fork 自带的提交闸（672 行），不是核心业务代码；不纳白名单会让预算闸把自家工具算成核心、每次误报超支      | 放弃把 hooks 算核心（会让核心预算恒超 200 行、闸失效）；放弃把提交闸移出仓库（失去团队统一入口与自包含，见 `decisions/0005-hooks-are-fork-tooling.md`） |
| fork 自建测试目录计哪里（0006） | `tests/` 纳入自家白名单，不计核心改动预算；核心预算仍只算上游原有文件                                                                                | 上游 `v0.1.17` 没有根 `tests/` 目录，L4 测试放在这里不与上游冲突、也不参与产品运行时；不纳白名单会把 11 个测试文件误算成核心改动 | 放弃把 `tests/` 算核心（预算闸恒误报）；放弃把 E2E 塞进产品源码目录躲统计（混淆分层与写域，见 `decisions/0006-fork-tests-outside-core-budget.md`）      |

## 8 里程碑

| 期  | 终点（做到什么算这期完了）                                                                                                                                                          | 状态                                                                                                                                                                                                                                                            |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | fork 同步链路可用：`fork/sync.sh` 能把自家提交 rebase 到最新 stable tag 并过核心预算闸；worktree 成为一等公民：CLI / RPC 可建、改父子与归属、设保护位，受保护 worktree 不被自动清理 | worktree 切片已完成（CLI / RPC 建改父子归属保护位、清理保护位、真实 server 端到端已验）；fork 同步链路待上游 stable tag 实跑 rebase                                                                                                                             |
| P2  | bot 成为一等公民：身份、家目录、持久记忆、信箱可用；能被派消息唤醒并回执；写操作先进审批队列                                                                                        | 切片完成：r11 真 serve 成功链路 L4 PASS（唤醒 → 核心真实执行 → 终态回执写回信箱，回复文本非空且非 `"completed"`）；503 已修、订阅先记基线、首条终态退订、CLI 显式拒绝、回执幂等；退订/PubSub 订阅回收有直接断言                                                 |
| P3  | agent team 随叫随到：项目内角色 md 可解析；一次调用按固定流程起原生 Workflow run，状态 / 待答 / 暂停恢复走原生 Workflows                                                            | r12 单轨改版：角色 md v2 + 固定流程 `team-feature-dev` + `ext_team_flow` 薄索引 + 4 个 RPC（team.roles / team.flow.form / list / get）+ Web 团队流程分区 + CLI；旧手工编队下线；真 serve e2e 5 用例、真 Chromium 14 用例、进程内/单元 187 用例全绿；核心 0 改动 |
| P4  | Web 入口上线：在上游 T3 框架内，左侧栏三分区（工作区 / Bot / 团队调用）与 thread 页标记可用                                                                                         | 最小可验收切片 + 真浏览器验证：mbpm2 真 app 页面 10 步 PASS（`P4_BROWSER_OK`，0 console/page error，三张截图）；`SectionPanel` empty 态渲染 children 修复已合入；单元+SSR 22 passed                                                                             |

## 9 风险与开口项

| 类型   | 内容                                                        | 处置                                                                                                                                                              |
| ------ | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 风险   | 上游 stable tag 更新触碰到核心触点，rebase 产生冲突         | `fork/sync.sh` 每次同步跑 range-diff 与核心预算闸；核心改动先登记 `fork/core-touches.md`，超预算即停手重议                                                        |
| 风险   | 扩展 RPC 路由、CLI 注册点仍会碰核心文件                     | 只在预算内单点注册、不写业务；超过 ≤5 文件 / ≤200 行即停下改用公开面                                                                                              |
| 风险   | 云主机 `effect-tsgo` 全量类型检查在 4GB 内存 OOM            | 平台包已补入会话工作区（未改全局）；改用 `--singleThreaded --checkers 1` 定向检查，新代码无 TS 错误；全量仍受内存阻断，如实记入第 5 章「待验」，另见既有基线错误  |
| 风险   | 云主机沙箱不长期保留、且无 GitHub 凭据                      | 改完立即本地提交，导出补丁回 mini `git am` 后推送 `fork/main`                                                                                                     |
| 开口项 | P1–P3 是否挂 T3 原生 MCP 工具                               | 暂不挂（会多改 3 个核心文件、超预算）；留作后继单点注册能力，单独评估                                                                                             |
| 开口项 | P4 界面的具体范围（侧栏分区内的字段与 thread 标记细表）     | 阶段二认域时按 `DESIGN.md` 第 4、5 节展开，不在阶段一细化                                                                                                         |
| 开口项 | 类型检查工具链补齐方式（修 linux 平台二进制 / 换检查入口）  | 平台二进制已在会话工作区可用；全量受 4GB 内存阻断，待 maintainer 在更大内存环境补跑全量                                                                           |
| 开口项 | `bot.update` 仅 RPC 暴露，CLI 无 update 子命令              | 留后继补齐或保持 RPC-only                                                                                                                                         |
| 开口项 | 订阅回放范围与 TTL                                          | 保留 unbounded 流 + threadId 过滤取舍（不背压旧语义，代码注释说明）；核心 run 永不终态时订阅长挂属旧版遗留                                                        |
| 开口项 | team 扫描循环 release 路径黑盒断言 / 间隔环境变量类型化配置 | 挂载处 `acquireRelease` + `stop()` 已实现且 `stop()` 后不再扫描有单测；进程释放级黑盒断言与类型化配置留后继                                                       |
| 开口项 | P4 浏览器交互 e2e 纳入仓库                                  | mbpm2 真浏览器 10 步已 PASS 并留证（脚本/截图在 `output/batch3/p4-evidence-mbpm2/`）；vm 的 Vitest browser 会话仍连接超时（环境限制），仓库内自动化待环境可用后补 |
| 开口项 | 真实付费 provider 跑通                                      | 本轮 L4 使用 dev-replay 真 provider 进程；真实付费模型环境待有凭证时补跑                                                                                          |

**对既有判据与文件的影响**

- 核心测试 `storageCleanup.test.ts` 原有 175 条不动，新增 1 条（+18 行）；保护清单缺失或为空时清理行为与上游一致。
- 核心 `storageCleanup.ts` 只在 keep 链插 1 处（+10 行），`binCli.ts` 只插 ext 子命令注册（+5 行），不改原有流程。
- 白名单补 `hooks/`（决策 0005）：`hooks/commit-msg` 是 fork 自带提交闸，不再计核心预算；上游 `v0.1.17` 没有 `hooks/` 目录，无覆盖冲突。
- 根 `AGENTS.md` 与上游文档不改；新增规范只在 `packages/ext/AGENTS.md`、`fork/README.md`。
- 云主机 `pnpm install` 会改 `pnpm-lock.yaml`，按规范不提交（记在 `packages/ext/AGENTS.md`）。

**解决程度**

| 要求                   | 程度                   | 说明                                                                                                                                                                                                                          |
| ---------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 跟随上游骨架与核心预算 | 部分（待实跑）         | `fork/sync.sh` + `fork/core-touches.md` + 决策 0001/0005/0006，白名单含 `hooks/` 与 `tests/` 后核心 4 文件 / 35 行；待上游发新 tag 时实跑 rebase                                                                              |
| worktree 一等公民      | 完整                   | CLI + RPC + `ext.sqlite` + 清理保护位已实测；真实 server 端到端已验（67 passed，anchor `9 / 8 / 1`）                                                                                                                          |
| bot 一等公民           | 完整（切片内）         | 身份 / 家目录 / 记忆 / 信箱 / 审批闸门 + 唤醒桥接；r11 真 serve L4 成功闭环（唤醒 → 核心执行 → 终态回执写回）PASS                                                                                                             |
| agent team             | 完整（单轨 Workflows） | 角色 md v2 + 固定流程 `team-feature-dev` + 原生 Workflows 编排 + `ext_team_flow` 薄索引 + Web/CLI 入口（r12）；旧任务板 / worker / 扫描 / teamCore 下线；真 serve e2e 5 passed、真 Chromium 14 passed、单元/进程内 188 passed |
| Web 入口（P4）         | 可验收                 | `apps/web/src/ext/**` 三分区 + 审批队列 + 团队调用 + thread 标记；mbpm2 真浏览器 10 步 PASS（`P4_BROWSER_OK`），单元/SSR 22 passed；核心挂接 2 行                                                                             |

**砍到不能再砍**

| 保留项                               | 不写它，多久静默出一次错                                                      |
| ------------------------------------ | ----------------------------------------------------------------------------- |
| worktree 清理保护位                  | 下次自动清理就误删受保护 worktree                                             |
| 独立 `ext.sqlite` + 白名单预算闸     | 每次跟上游 rebase 都会在迁移编号与核心改动上冲突；超预算无人拦                |
| 保护位真源与派生清单约定             | 两处表示漂移后，清理误删或保护失效                                            |
| 白名单含 `hooks/`（决策 0005）       | 每次同步预算闸都误报 4 文件 / 705 行，闸失效                                  |
| 白名单含 `tests/`（决策 0006）       | 每次同步预算闸把 fork 自建 L4 测试误算成核心改动，报 15 文件 / 601 行，闸失效 |
| 审批队列                             | bot 第一次执行破坏性写操作就无闸门直接生效                                    |
| 角色 md + 固定流程（原生 Workflows） | team 退化成一次性拼 thread，失败无人升级                                      |
| 5 条关键交互原则 + `DESIGN.md`       | P4 界面各自造风格，验收无统一基准                                             |

## 10 变更记录

- r1 2026-12-19 初版（阶段一·1 核心需求落盘）
- r2 2026-12-19 阶段一定稿（UI 基线沿用上游 + 布局参考 Orca；原型实测结论；技术栈与模块边界定稿；决策 0003/0004）
- r3 2026-12-19 阶段一出口修订（清理模板残留与 DESIGN 值重复；白名单补 `hooks/` 并记决策 0005；核心预算改为实测 3 文件 / 33 行；补保护位数据流、既有影响、解决程度与砍到不能再砍）
- r4 2026-12-20 出口评审收口（第 2 章第 6 条写明元约束⑤部分不适用及替代读取路径；跟随上游解决程度改为「部分（待实跑）」）
- r5 2026-12-21 worktree 切片交付并归档：67 passed（service 21 · cli 16 · server 17 · 进程内 4 · L4 9）；变异 24 杀 + 3 豁免；核心预算 4 文件 / 35 行；红队验收通过（blocking 0 · nit 4）；归档路径 `.anvil/changes/archive/2026-12-21-worktree-entity/`
- r6 2026-12-21 team 切片交付（工作树内，未归档）：临时编队 / 角色 md / 任务板 / 回执与升级 / 终态收口；进程内 84 passed（team 26 + 既有 58）、CLI 真子进程 e2e 2 passed；HTTP L4 受本机 serve 启动挂起阻塞待复测；变更夹 `.anvil/changes/team-entity/`
- r7 2026-12-21 P2 bot + P3 team 合并落 fork/main：两线 patch 依次落到 3f5635e827，共享底座 cli.ts / server.ts / sqlite.ts / extCliHelper.ts 手工合并并保留 worktree 全部功能；合并树串行 23 文件 135 passed / 0 failed（含 P2 remove-worktree e2e 与 P3 team-rpc-http HTTP L4 e2e 复测真绿）；独立子 Agent 交叉验收；变更夹 `.anvil/changes/bot-entity/` 与 `.anvil/changes/team-entity/`；核心预算仍 4 文件 / 35 行
- r8 2026-12-21 P2/P3 收尾 + P4 Web 入口最小切片落 fork/main：bot 唤醒/回执桥接核心公开面；team 子进程 worker 边界 + 超时扫描 `team.scan`/周期挂接；P4 侧栏三分区/审批队列/团队调用/thread 双标记（核心 `AppSidebarLayout.tsx` +2 行，核心预算 5 文件 / 37 行）；三路并行工作树顺序合并，合并树进程内 + Web 批量 13 文件 154 passed；独立交叉验收因预算截断未完成（FAIL-HOLD 证据不足，未坐实缺陷，开口项保留）；类型检查仍缺平台包未跑通
- r9 2026-12-21 独立复核与收口：四路只读复核 team PASS / 核心预算与接线 PASS / bot PASS（单测层）/ Web 证据不足；team 周期扫描挂 `extRpcRouteLayer` 并新增真 serve L4 `team-scan-http` 2/2；Web 补 create/update、唤醒/审批拒绝、任务板详情（单元+SSR 22 passed）；合并树 6 文件 62 passed；真 serve `bot.message.wake` 返回 503 `bridge_unavailable`（保留 todo）；浏览器交互用例因会话连接超时未跑；核心预算仍 5 文件 / 37 行
- r10 2026-12-21 修 bot 唤醒 503 根因与收口：核心生产装配不导出 `EventSinkV2` 标签 → ext 改用 `OrchestratorV2.streamStoredEvents`（按 threadId 过滤），核心预算未变；真 serve 唤醒由 503 变为核心真实响应（缺 thread 400 / 未知 thread 502）；CLI `bot msg wake` 改显式拒绝；`recordBridgeReply` 幂等；回执订阅首条终态后退订；独立复核有条件 PASS（端到端成功闭环未证明）；测试：单元 4 文件 46 + 回归 9 文件 91 + L4 team-scan-http 2/2、bot-rpc-http 1/1、bot-identity 5/5；浏览器复测仍会话超时（60s/180s）
- r11 2026-12-21 收官收口：① bot 唤醒真 serve 成功链路 L4 PASS（`bot-wake-l4` 1/1，111s）：订阅先记基线、读投影 assistant 文本非 `"completed"`、终态写回 + 退订；② team 成员接核心线程派发（`teamCore.ts`）+ 真 serve L4 PASS（`team-core-l4` 1/1，174s）：`externalRef=thread:team:<memberId>` → 真实核心线程 run → 回执落盘 → 周期扫描收编；③ P4 真浏览器交互 PASS（mbpm2 真 app 10 步，`P4_BROWSER_OK`，0 console/page error，三张截图），`SectionPanel` empty 态 children 修复合入；④ 断言补齐（退订/PubSub subscriber/scan stop/archived 无 prior 抛错）；⑤ 类型检查：补平台包后 `effect-tsgo oxlint` 改动文件 0 errors / 5 既有 warnings，tsgo 全量受 4GB 内存 OOM 阻断，定向 `--singleThreaded` 下 `teamCore.ts` 无 TS 错误、保留既有基线错误；⑥ 独立交叉验收（`.anvil/changes/*/arch-review.md` + `output/batch3/`）

- r12 2026-12-27 单轨 Workflows 团队改版（`.anvil/changes/team-workflows/`）：① 角色 md v2（`runtimeMode` 必填 / `interactionMode` / `modelInstance+model` / `modelOptions`，旧 `permissionMode` 忽略）；② 固定流程 `fork/workflows/team-feature-dev.ts`（plan → implement(team-write, limit 1) → review → fix → 人工闸门，原生 Workflows 唯一编排与状态源）；③ ext 薄适配层 `teamFlowHost` + `ext_team_flow` 薄索引 + 4 个 RPC（`team.roles` / `team.flow.form` / `team.flow.list` / `team.flow.get`）+ CLI `ext team roles/form/list/show` + Web 团队流程分区（跳 `/workflows?run=`）；④ 下线 `team.list/get/form/updateTask/receipt/escalate/finish/scan`、`teamCore`、`teamScan`、`teamWorker*`、旧 `ext_team*` 表、旧 Web 任务板与旧 P3 e2e；⑤ 架构审查两个 blocking 已修：关闭态判定改行为探测（不再靠 `service === Workflows.off` 恒等），关闭态 `form/list/get` 一律 400 `workflows_disabled`；⑥ 验证：ext 单元/进程内 16 文件 188 passed、`teamWorkflow.test.ts` 真引擎 5 passed、`ExtSidebar.browser.test.tsx` 真 Chromium 14 passed、`tests/e2e/team-flow-http.e2e.test.ts` 真 serve 5 passed；核心 Workflows 0 改动；独立验收与架构审查见变更夹 `acceptance.md` / `arch-review.md`。

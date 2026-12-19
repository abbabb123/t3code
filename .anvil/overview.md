---
updated: 2026-12-19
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
- **agent team 随叫随到**：项目里放几份角色 md（prompt / 工具子集 / 模型 / 权限），按项目、按次调用临时成队；无家目录、无跨次记忆；owner、bot、普通线程都能调。

## 2 不做什么

1. **不另造聊天 / 消息 / 事件 / 调度** —— 聊天用 T3 原生 thread，派活与事件用原生 `message.dispatch` / Orchestrator / EventSink。为什么：重造一套必然与上游分叉，直接违背跟随上游的目标。
2. **不把角色与派活塞进 provider（opencode / Claude 等）里实现** —— 落在 T3 扩展层，跨 provider 一致。为什么：provider 内的自定义 agent 是进程内子代理，T3 对其只读，也拿不到 T3 的 worktree 隔离、回执与审批。
3. **不把 agent team 做成常驻身份，不依附 bot** —— 不给它家目录、跨次记忆。为什么：持久身份是 bot 的事，team 只是一次性编队。
4. **不搬 Orca 的外围**（connector / import / google-setup 等）—— 只搬 bot 与 worktree 的核心语义。为什么：与目标无关，搬进来就是核心负债。
5. **不 merge upstream，只 rebase 到 stable tag** —— 为什么：merge 会积累长期合并债，核心 diff 预算无法维持（见决策 0001）。
6. **不覆写上游自有文件（根 AGENTS.md 等）** —— 本项目约定和说明写进新增文件（扩展自有 AGENTS.md、`fork/` 文档）或模板约定的明确段落。为什么：上游文件是 rebase 基座，覆写就产生核心冲突。
7. **P1–P3 不挂 T3 原生 MCP 工具** —— 先走 CLI + 扩展自有路由。为什么：挂载会新增对 `McpHttpServer` 等三个核心文件的改动，超预算；原生 MCP 挂载留作单点注册的后继项（属于「以后做」）。
8. **不做 HTTP 入站口**（类似 Orca 的 `/inject`）—— 属于「以后做」，当前不需要。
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

- **跟随上游的 fork 骨架**：`main` 镜像上游只快进；`fork/main` 上自家提交全部 rebase 在官方最新 stable tag 上；`fork/sync.sh` 一条命令同步并跑核心改动预算闸；`fork/core-touches.md` 记录已核实的核心触点。**边界**：自家代码只在白名单路径（`packages/ext/`、`apps/*/src/ext/`、`fork/`、`.anvil/`、`tools/`、`DESIGN.md`），核心只做通用小改（见决策 0001）。
- **worktree 一等公民**：独立实体（id、路径、项目、父子、归属、保护位）＋ 独立命令组 list / show / create / set / rm / ps；清理保护接进核心清理谓词。**边界**：不替换原生 `thread.worktreePath`，thread 与 worktree 是引用关系。
- **bot 一等公民**：身份与配置、自己的家目录（持久记忆）、信箱（消息类型、回复、状态）、唤醒与回执（走原生派消息与 run 事件）、写操作闸门（合并 / 关闭 / 评论 / 删分支 / 删文件 / 清工作区先入审批队列）。**边界**：bot 的聊天界面就是原生 thread，不另造会话；记忆是它自己的文件，不进核心库。
- **agent team**：角色定义 md（name / description / prompt / 工具子集 / 模型 / 权限模式）放在项目里；一次调用 = 一个临时编队：建任务板、按角色起临时 thread、收 worker 回执、失败升级回调用方；调用方统一为 owner / bot / 普通 thread；成员默认普通 thread，可选 bot。**边界**：无家目录、无跨次记忆（用完即散）；与 bot 解耦，唯一接触点是「成员可选 bot」。
- **扩展底座**：`packages/ext`（domain ← store ← server ← web/cli 单向依赖）＋ `apps/server/src/ext` 薄接线（启动注册扩展 host）＋ CLI 子命令 ＋ 扩展自有 RPC 路由；数据放独立库 `stateDir/ext/ext.sqlite`，不进核心迁移链。**边界**：只经核心公开服务与事件对接，不改核心表结构（见决策 0002）。

## 4 视觉 / 交互

<形态方向＋设计语言（配色 / 字体 / 基调，带具体值）＋ 3–5 条关键交互原则 ＋ 定稿指向。**细节值（色板亮暗两套 / 间距 / 圆角 / 阴影 / 动效 / 层级 / 断点 / 交互契约表）一律在根 `DESIGN.md`** —— 这里只写方向与指向，不复制值>

**基调**：P1–P3 没有界面改动；Web 界面的新增入口全部在 P4，且全部在上游 T3 现有框架内做（沿用上游布局、主题、组件库），不另立设计体系。

- **形态 / 布局**：**布局与信息层级参考 Orca**（左侧栏按分区承载 Bot / Agents 列表 / 任务导航，主内容区是当前 thread，右侧栏放详情，抽屉 / dock 承载看板与终端）；**视觉语言（配色 / 字体 / 圆角 / 动效）与组件库沿用上游 T3**，不另立设计体系；P4 在左侧栏加三个分区——工作区（worktree 列表 + 保护位标记）、Bot（列表 + 状态）、团队调用（一次性调用入口），现有 thread 页加 bot / worktree 标记，不新增顶级路由；细表在 `DESIGN.md` 第 4 节
- **设计语言**：沿用上游主题（Tailwind 4 + shadcn/ui 变量体系）：亮色底 zinc-25 / 文字 zinc-900 / 主色 oklch(0.488 0.217 264)；暗色底 #000 / 文字 neutral-100 / 主色 oklch(0.571 0.21 264)；圆角基线 8px；字体、间距、动效档位照上游；**不新增品牌色**；细值在 `DESIGN.md` 第 1–3 节
- **关键交互原则**：
  1. 新增能力只从侧栏三个分区进入，不新增顶级路由：点侧栏分区即看到对应列表（端到端可测：进入首页 → 侧栏可见三个分区 → 点击即出列表）
  2. 破坏性动作先审批：合并 / 关闭 / 评论 / 删分支 / 删文件 / 清工作区点击后先入审批队列，审批前可撤回（端到端可测：点击 → 出现待审批项 → 撤回后列表回到原状）
  3. 操作失败就地报错、保留输入，不整页跳转（端到端可测：触发失败 → 同屏出现错误文案 → 输入未丢）
  4. 键盘可达：新增条目可 Tab 聚焦、Enter 触发、Esc 关闭浮层、焦点可见（端到端可测：只按 Tab/Enter/Esc 完成一次打开与关闭）
  5. 亮暗两套主题与上游一致，不引入第二套视觉规范（端到端可测：切主题后新增区域无孤立色值）
- **UI 组件库**：shadcn/ui（沿用上游 `base-mira` / zinc / lucide 配置；详见根 `DESIGN.md` 第 6、8 节）
- **定稿指向**：根 `DESIGN.md`（第 1–3 节色板 / 字体 / 设计值，第 4–5 节布局与交互契约，第 6、8 节组件白名单与清单）

## 5 直出原型 · 实测结论

<跑通了什么（实测，不是设想）＋ 推翻了什么 ＋ 还没验的。每条一句结论 ＋ 证据指向。原型代码不进本文件>

- 跑通：worktree 最小实体落 ext.sqlite、核心清理保护位生效、核心改动预算守住（证据见下条）
  - **worktree 最小实体落库**：`t3 ext worktree add / protect / unprotect / list / rm` 读写 `<stateDir>/ext/ext.sqlite`，并在 protect / unprotect / rm 时同步重写保护清单 `<stateDir>/ext/protected-worktrees.txt`（CLI 冒烟实测 `/tmp/t3proto/base`：add→protect→list→unprotect 输出正常，`ext.sqlite` 生成；见 `packages/ext/src/store/sqlite.ts`、`apps/server/src/ext/cli.ts`）。
  - **核心清理保护位生效**：清单内的 worktree，存储自动清理跳过并报 `Protected`；从清单移除后同一清理服务下一轮直接清理（实测 `vp test run apps/server/src/storageCleanup.test.ts -t "extension protection manifest"`：1 passed / 175 skipped；新增测试 “keeps a worktree listed in the extension protection manifest”）。
  - **核心改动预算守住**：核心触点只有 `storageCleanup.ts`（+10 行）与 `binCli.ts` 注册入口（+5 行）；其余 400+ 行全在 `packages/ext/`、`apps/server/src/ext/` 白名单内（`git show --stat 91cd749ce8`）。
- 推翻：packages/ext 不能独立承载 effect CLI；核心清理保护位不能在外层提前 return（证据见下条）
  - **「packages/ext 可独立承载 effect CLI 命令」被推翻**：`packages/ext` 不是 workspace 包，直接 import `effect` 解析失败 → CLI 命令树放到白名单 `apps/server/src/ext/cli.ts` 做薄接线，领域模型与存储仍留在 `packages/ext`（不改安装依赖）。
  - **「核心清理里在外层提前 return 保护」被推翻**：外层提前返回会丢失 `cleanWorktrees` 的 `{waiting, kept}` 返回值，清理运行时报错 → 保护判断必须放进内层 `Effect.gen` 中走 `keep("protected")`。
- 待验：扩展自有 RPC 路由挂真实 server；定向类型检查（证据见下条）
  - **扩展自有 RPC 路由与真实 server 启动**：`apps/server/src/ext/server.ts` 及 server 启动注册尚未落，起真实 server 调扩展接口这条端到端还没跑（当前由 CLI + 真实清理测试覆盖底座）。
  - **定向类型检查**：根 `vp run check` 因 marketing 未装 astro 失败，`effect-tsgo` 缺平台二进制 `@effect/tsgo-linux-x64` 未跑通；当前以 vitest 运行与 CLI 冒烟为实测证据。

## 6 逻辑 / 架构 / 技术

<走法 / 分层 / 核心流程，**能画图就画**。这里**只留名词级** —— 技术栈（带版本）＋ 关键实体名 ＋ 对外口子清单 ＋ 模块草图；**签名 / schema / 协议 / 状态机等契约细节一律在 `design.md`**（「数据 / 接口契约」段），本文件不重复。**伪代码与函数名也不进** —— 那不是名词级，是实现的副本。>

**技术选型**（每行**必带版本** —— 没写版本号 = 没写完）

| 层 | 选了什么 | 为什么 |
|---|---|---|
| 前端 | `React @19.3.0` + `Vite @8.4.0`（vite-plus-core） + `Tailwind CSS @4.3.3` | 沿用上游 `apps/web` 栈，不引第二套构建 / 样式体系；P1–P3 不动前端 |
| 前端 UI 组件库 | `shadcn/ui`（`@shadcn/lint @0.1.5`；上游 `components.json`：style `base-mira` · baseColor zinc · 图标 lucide） | 上游已在用；新增组件只放 `apps/web/src/ext/`，不引第二套组件库 |
| 后端 | TypeScript + Node @22.16+ + `Effect @4.2.0`（`@effect/platform-node`、`@effect/cli` 同上游版本） | 沿用上游服务端运行时与 Effect 服务模型，不引第二套框架 |
| 数据库 | 核心主库沿用上游 SQLite @v0.1.17；扩展库用 Node 内置 `node:sqlite @22.16+`（`stateDir/ext/ext.sqlite`） | 与上游同栈、零新增依赖；扩展自有 schema 不进核心迁移链 |
| 构建 / 部署 | `pnpm @12.26.0` + `Vite @8.4.0` + vitest（vite-plus） | 沿用上游 workspace 与测试工具链；不新增构建系统 |
| 第三方服务 | 不适用 | 不接入外部 SaaS / 云服务；全部能力跑在本机 T3 server 与本地文件 |

**关键数据实体**（只写名字 ＋ 一句职责；字段与关系在 `design.md`）

| 实体 | 一句话职责 |
|---|---|
| Worktree | worktree 实体：独立 id、路径、所属项目、父子关系、归属与保护位 |
| Bot | bot 持久身份：配置、自己的家目录与持久记忆归属 |
| Bot 信箱消息 | bot 收发的消息与状态（待处理 / 已回复 / 已归档），关联原生 thread |
| 审批项 | 写操作闸门的待审批记录（合并 / 关闭 / 评论 / 删分支 / 删文件 / 清工作区） |
| Team 角色定义 | 项目内的一份角色 md（name / description / prompt / 工具子集 / 模型 / 权限模式） |
| Team 调用 | 一次临时编队：任务板、成员临时 thread、worker 回执与终态 |

**对外接口清单**（名词级：有哪几个口子 ＋ 一句用途；**契约细节在 `design.md`**）

| 口子 | 一句话用途 | 契约详见 |
|---|---|---|
| `t3 ext worktree / bot / team` CLI 命令组 | owner 与脚本管理三类能力的命令行入口，经 `binCli` 单点注册 | 阶段二认域后落 `.anvil/specs/<域>/design.md` |
| 扩展自有 RPC 路由 | 客户端与 Web 调扩展能力的 RPC 入口，经 `ext-host` 单点注册 | 阶段二认域后落 `.anvil/specs/<域>/design.md` |
| 核心清理保护位 | 核心清理谓词读扩展保护清单，跳过受保护 worktree | 阶段二认域后落 `.anvil/specs/<域>/design.md` |
| `EventSinkV2.stream` | 扩展只读订阅原生 thread / run 事件，用于唤醒与回执 | 阶段二认域后落 `.anvil/specs/<域>/design.md` |
| `OrchestratorV2.dispatch` | 扩展派消息、起临时 thread、传工具覆盖等原生写入口 | 阶段二认域后落 `.anvil/specs/<域>/design.md` |

> **改这张表 = 改架构** —— 同批必须更新该域 `design.md` 模块表；只有这里改了、`design.md` 没动，就是架构静默漂移（本文件不拦提交，靠验收节点对账）。

**模块边界草图**（5–9 个模块名 ＋ 一句职责；细表与接口签名在 `design.md`）

| 模块 | 一句话职责 |
|---|---|
| `worktree` | worktree 业务域：实体管理、父子 / 归属 / 保护位与清理保护语义；内部按 domain → store → service 单向分层 |
| `bot` | bot 业务域：身份、家目录、持久记忆、信箱、唤醒回执与审批闸门；内部同向分层 |
| `team` | team 业务域：角色 md 解析、一次性编队、任务板、worker 回执与失败升级；内部同向分层 |
| `ext-store` | 扩展库基础件：`ext.sqlite` 连接、建表、事务与受保护清单同步，不承载业务语义 |
| `ext-host` | 扩展启动与生命周期：打开独立库、注册扩展 RPC 路由与 CLI 入口 |
| `core-bridge` | 只经核心公开面（`EventSinkV2.stream` / `OrchestratorV2.dispatch`）对接的适配层，隔离核心类型 |
| `ext-cli` | CLI 命令树薄接线（`apps/server/src/ext/`），不承载业务逻辑 |
| `ext-web` | P4 前端入口（侧栏三分区与 thread 标记，`apps/web/src/ext/`），只走 RPC |

## 7 关键决策

<选了什么 ＋ 为什么 ＋ 放弃了什么；**硬决策必指向** `.anvil/decisions/NNNN-slug.md`（硬决策定义见 skill `references/layout.md`「判断规则」）>

> **改这一章 = 改决策** —— 同批必须有 `decisions/` 的对应记录（这里只写结论一行，论据在那）；只改这里、ADR 没动 = 决策没留痕（本文件不拦提交，靠验收节点对账）。

| 决策 | 选择 | 为什么 | 放弃了什么 |
|---|---|---|---|
| 跟随上游的方式（0001） | `main` 镜像上游；`fork/main` 单提交 rebase 到最新 stable tag；核心改动 ≤5 文件 / ≤200 行 | 冲突债最小、自家 diff 永远只有一层可审可回滚 | 放弃 merge upstream、直接改核心不设预算、跟 nightly、核心写 bot / team 分支（见 `decisions/0001-fork-track-upstream-and-core-budget.md`） |
| 扩展数据与边界（0002） | 扩展独立成包、独立库 `stateDir/ext/ext.sqlite`，只走核心公开面，核心只留清理保护位 | 避开核心迁移编号与 schema 冲突，跟版不改核心 | 放弃改核心 schema、靠共享 worktree 规则绕开保护位、provider 插件、直写核心库（见 `decisions/0002-extension-package-and-independent-store.md`） |
| 扩展代码怎么组织（0003） | 按业务域垂直切：`worktree` / `bot` / `team` 各含 domain → store → service；公共底座 `ext-store` / `ext-host` / `core-bridge` / `ext-cli` / `ext-web` | 单域改动集中、接口面窄、加能力不扩散；公共底座只做技术件 | 放弃按技术层横切（domain / store / server 各一层）：每加一个能力要同时改四处、扩散面大（见 `decisions/0003-ext-vertical-modules.md`） |
| 技术栈（0004） | 原有的一律复用上游：Node @22.16+、`Effect @4.2.0`、`pnpm @12.26.0`、`Vite @8.4.0`；新增存储用 Node 内置 `node:sqlite` | 与上游同栈、零新增依赖，跟随上游不用维护第二套工具链 | 放弃引入 ORM、第二套 Web 框架或独立数据库服务：多一套依赖与迁移体系，跟版冲突与运维成本都上升（见 `decisions/0004-reuse-upstream-stack.md`） |

## 8 里程碑

<分几期 ＋ 每期终点（做到什么算这期完了）>

## 9 风险与开口项

<已知风险（各带对策，或明写「先不处理」）＋ 尚未拍板的开口项（选项 ＋ 影响面）。已解决的不写>

| 类型 | 内容 | 处置 |
|---|---|---|
| 风险 | <可能出什么问题> | <对策 ／ 先不处理> |
| 开口项 | <还没拍的事> | <待拍：选项 A ／ 选项 B> |

## 10 变更记录

<只增不改，一行一条。**只记总方案的版本** —— 「要什么 / 不做什么 / 架构走法」变了才记一行；某一次需求的改动在 `changes/` 与 `git`，不在这里流水>

- r1 2026-12-19 初版（阶段一·1 核心需求落盘）
---
updated: 2026-12-20
---

# worktree-entity

## Problem Statement

新的需求：把 worktree 做成扩展层一等公民（P1）。当前只有原型：`t3 ext worktree` 提供 add/list/protect/unprotect/rm，直接由 CLI 调 store；缺少查看与修改（父子、归属、项目、显示名）；扩展自有 RPC 路由和真实 server 启动注册尚未落地，脚本、客户端和后续 Web 无法通过 RPC 管理 worktree。核心清理保护位与独立库已经跑通，需要在不突破核心改动预算（≤5 文件 / ≤200 行）的前提下补齐 P1 入口面。

## Solution

在 `packages/ext` 增补 worktree 业务服务层，CLI 与扩展 RPC 共用同一 service；CLI 新增 `show` / `set`，补齐既有命令的查询与更新能力；在 `apps/server/src/ext/server.ts` 增加单个 `/ext/rpc` 路由（认证 + 方法分发 + 统一响应信封），核心 `server.ts` 只追加一行路由注册。保持现有 `ext.sqlite` schema、保护清单派生规则和核心清理保护位不变。

## User Stories

1. 作为 owner，我想要用 CLI 查看和修改 worktree 的父子、归属、项目与显示名，以便把 worktree 纳入 owner/bot 的管理体系。
2. 作为脚本或后续 Web 客户端，我想要通过扩展自有 RPC 列出、创建、更新、保护与删除 worktree，以便不依赖命令行就能管理 worktree。
3. 作为 owner，我想要受保护的 worktree 不被自动清理，取消保护后又恢复清理，以便避免重要工作目录被误删。
4. 作为维护者，我想要 worktree 的业务规则只在 service 一处表达、核心只增加一个路由注册行，以便跟随上游时保持核心改动预算。

## Implementation Decisions

**架构梳理（二·3 起手，均带代码定位）**

- ① 入口 / 路由 / 模式：CLI 入口在 `apps/server/src/binCli.ts:275-277`（`ext` 懒加载 `./ext/cli.ts`），命令树在 `apps/server/src/ext/cli.ts:165-168`；HTTP 路由由 `apps/server/src/server.ts:991` 的 `layerMakeRoutes` 汇总，现有自定义路由例子见 `apps/server/src/http.ts:923`（`HttpRouter.add`）；当前没有扩展路由。
- ② 涉及模块：`worktree`（实体/路径规则，`packages/ext/src/domain/worktree.ts`）、`ext-store`（`packages/ext/src/store/sqlite.ts`）、新增 `worktree-service`（`packages/ext/src/service/worktree.ts`）、`ext-cli`（`apps/server/src/ext/cli.ts`）、新增 `ext-host`（`apps/server/src/ext/server.ts`）、`core-cleanup`（`apps/server/src/storageCleanup.ts:1449-1456,1806` 只读保护清单）、`core-cli-registry`（`apps/server/src/binCli.ts`）。
- ③ 共享面：`ext.sqlite` 与 `protected-worktrees.txt` 的写入方目前是 `packages/ext/src/store/sqlite.ts`（CLI 直接调用）；核心清理只读清单（`apps/server/src/storageCleanup.ts:1449`、`1806`）；CLI 注册表 `apps/server/src/binCli.ts:275`；HTTP 路由表 `apps/server/src/server.ts:991`。保护清单的读取方（核心清理）已有回归测试 `apps/server/src/storageCleanup.test.ts:3931`（“keeps a worktree listed in the extension protection manifest”）。CLI 与 RPC 改为共调 `worktree-service`，store 写口只有 service 一个业务调用方。
- ④ 共享面直接调用方与守卫：保护清单只有 `storageCleanup` 读，核心不写；`binCli` 只做懒加载注册，不改既有命令；`server.ts` 只追加 `extRpcRouteLayer` 一行，路由自带认证守卫（未认证 401），不改既有 HTTP 路由。
- ⑤ 依赖方向 / 数据流：`worktree` ← `ext-store` ← `worktree-service` ← `ext-cli` / `ext-host`；`ext-host` 只经 service 读写 store，再注册到核心 `layerMakeRoutes`；核心 `core-cleanup` 仍只读派生清单，不依赖扩展代码；数据流仍是 `ext.sqlite`（真源）→ `protected-worktrees.txt`（派生）→ 核心清理谓词。
- ⑥ 必须动 / 不能动（红线）/ 待评审：必须动的只有 `worktree-service`、`ext-cli`、`ext-host`、`ext-store` 的更新函数，以及核心 `apps/server/src/server.ts` 一行注册；待评审项是 `apps/server/src/server.ts` 新增核心触点（核心由 3 文件 / 33 行变为 4 文件 / ≈34 行，仍 ≤5 文件 / ≤200 行）。不能动：核心 `storageCleanup.ts` 保护位逻辑、`statev2.sqlite` schema 与迁移链、`binCli.ts` 既有注册、前端与 MCP 工具面、依赖清单。

**四问**

1. **复用清单**：复用 `normalizeWorktreePath` / `newWorktreeId`（`packages/ext/src/domain/worktree.ts`）、`ext-store` 的 `openExtStore` / `addWorktree` / `setWorktreeProtected` / `removeWorktree` / `readProtectedManifest`、`storageCleanup` 既有只读保护清单逻辑、`EnvironmentAuth.authenticateHttpRequest` 认证能力、`effect/cli` 命令树与 `HttpRouter`。
2. **不碰清单**：不改 `packages/ext/src/domain/worktree.ts` 的实体字段语义；不改 `storageCleanup.ts` 的保护判断；不改 `statev2.sqlite` schema 与迁移；不改 `binCli.ts` 注册项；不碰 Web UI、bot、team、MCP 工具面。
3. **新建理由**：新建 `worktree-service` 是因为 CLI 与 RPC 需要同一套校验 / 幂等 / 错误语义，放 CLI 或 store 里会让入口各自复制规则；新建 `ext-host` 是因为扩展路由要独立于核心 HTTP 文件，核心只留一行注册，才能守住核心预算与依赖方向。
4. **改动模块 ＋ 依赖方向**：新增 `worktree-service`（依赖 `worktree` + `ext-store`）与 `ext-host`（依赖 `worktree-service` + 核心 HTTP/Auth）；`ext-cli` 从直接依赖 `ext-store` 改为依赖 `worktree-service`；核心 `server.ts` 只新增路由注册、`core-cleanup` 与 `core-cli-registry` 不变。模块与契约变更（新增 service 与 `/ext/rpc` 契约）在本段与 `specs/worktree.md` 声明，按规则 10 待 i7-archive 回填 `worktree` 域 `design.md`。

**实施边界要点**

- CLI 新增 `show` / `set`，保留既有 `add / list / protect / unprotect / rm` 行为；`set` 只修改传入字段，`label` 拒绝空串。
- RPC 单端点 `POST /ext/rpc`，方法 `worktree.list / get / create / update / protect / remove`，统一成功/错误信封，认证失败 401、未知方法 404、参数非法 400；核心只增 `layerMakeRoutes` 一行注册。
- 数据仍落 `<stateDir>/ext/ext.sqlite`，保护清单仍由 store 在 protect/unprotect/rm 后派生重写。

## Testing Decisions

- **测外部行为**：用真实临时 `stateDir` 打开 `ext.sqlite`，验证 `worktree-service` 的增删改查、同路径幂等、`set` 局部更新、未登记路径报错、保护清单与 `protected` 列一致；不 mock `node:sqlite`。
- **测缝**：CLI 验收走真实命令入口或真实 `effect/cli` 解析层（优先薄包装）；RPC 用真实 `HttpRouter` 挂 `extRpcRouteLayer` 发请求，验证 200 / 400 / 401 / 404 与信封结构；保护位复用 `apps/server/src/storageCleanup.test.ts` 的现有清理测试，不重复造清理 fixture。
- **同类先例**：`apps/server/src/storageCleanup.test.ts`（真实 temp dir + 真实 service）、`apps/server/src/preview/PreviewTunnel.test.ts`（真实 `HttpRouter.serve` 路由测试）。
- **失败面**：重复 `create` 不新增行；`update` 未传字段保持原值；空路径 / 空 label 被拒；RPC 未知方法、坏 JSON、未认证都返回错误信封而不 500；保护清单缺失时清理照常。

## Out of Scope

- 不执行真实 git worktree 的创建 / 删除 / 切换（只管理扩展实体与保护位，git 操作仍走核心 / 用户）。
- 不实现 `t3 ext worktree ps` 命令（留待后续 worktree 生命周期切片）。
- 不做 Web UI 入口（P4）与 bot / team 域。
- 不改核心 `storageCleanup` 保护位逻辑、核心 schema、核心迁移链与 `binCli` 既有注册。
- 不挂 T3 原生 MCP 工具、不做 HTTP 入站口。
- 不新增第三方依赖。

## Further Notes

- 原型已有 `add` 作为创建命令，本批沿用 `add`，不新增同义 `create` CLI；overview 中提到的 `ps` 留待后续，避免本批扩散。
- 核心新增触点 `apps/server/src/server.ts` 需在实现后登记到 `fork/core-touches.md`；预计核心总改动 4 文件 / ≈34 行，守住 ≤5 文件 / ≤200 行预算。

## 验收

owner 用 `t3 ext worktree` 在临时 stateDir 创建并 `set` 父子 / 归属，经 `/ext/rpc` 的 `worktree.get` / `list` 读到同一记录；`protect` 后自动清理保留该 worktree，`unprotect` 后下一轮清理删除它。
---
updated: 2026-12-20
---

# worktree-entity

## Problem Statement

新的需求：把 worktree 做成扩展层一等公民（P1）。当前只有原型：`t3 ext worktree` 提供 add/list/protect/unprotect/rm，直接由 CLI 调 store；缺少查看与修改（父子、归属、项目、显示名）；扩展自有 RPC 路由和真实 server 启动注册尚未落地，脚本、客户端和后续 Web 无法通过 RPC 管理 worktree。核心清理保护位与独立库已经跑通，需要在不突破核心改动预算（≤5 文件 / ≤200 行）的前提下补齐 P1 入口面。

## Solution

在 `packages/ext` 增补 worktree 业务服务层，作为路径规范化、业务校验、幂等与错误语义的唯一 owner；CLI 与扩展 RPC 共用同一 service。CLI 新增 `show` / `set`；在 `apps/server/src/ext/server.ts` 增加单端点 `POST /ext/rpc`（核心认证 + 按方法 scope 授权 + 方法分发 + 统一响应信封）；核心 `apps/server/src/server.ts` 只新增 `extRpcRouteLayer` 的 import 一行与 `layerMakeRoutes` 注册一行。保持现有 `ext.sqlite` schema、保护清单派生规则和核心清理保护位不变。

## User Stories

1. 作为 owner，我想要用 CLI 查看和修改 worktree 的父子、归属、项目与显示名，以便把 worktree 纳入 owner/bot 的管理体系。
2. 作为脚本或后续 Web 客户端，我想要通过扩展自有 RPC 列出、创建、更新、保护与删除 worktree，以便不依赖命令行就能管理 worktree。
3. 作为 owner，我想要受保护的 worktree 不被自动清理，取消保护后又恢复清理，以便避免重要工作目录被误删。
4. 作为维护者，我想要 worktree 的规范化、业务规则与错误语义只在 service 一处表达，核心只增加路由 import 与注册两行，以便跟随上游时保持核心改动预算。

## Implementation Decisions

**架构梳理（二·3 起手，均带代码定位）**

- ① 入口 / 路由 / 模式：CLI 入口在 `apps/server/src/binCli.ts:275-277`（`ext` 懒加载 `./ext/cli.ts`），命令树在 `apps/server/src/ext/cli.ts:165-168`；HTTP 路由由 `apps/server/src/server.ts:991` 的 `layerMakeRoutes` 汇总，现有自定义路由例子见 `apps/server/src/http.ts:923`（`HttpRouter.add`）；当前没有扩展路由。
- ② 涉及模块：`worktree`（纯实体类型与纯路径 helper，`packages/ext/src/domain/worktree.ts`）、`ext-store`（持久化与清单派生，`packages/ext/src/store/sqlite.ts`）、新增 `worktree-service`（`packages/ext/src/service/worktree.ts`）、`ext-cli`（`apps/server/src/ext/cli.ts`）、新增 `ext-host`（`apps/server/src/ext/server.ts`）、`core-auth`（`apps/server/src/auth/EnvironmentAuth.ts`、`apps/server/src/auth/http.ts`）、`core-config`（`apps/server/src/config.ts` 的 `deriveServerPaths`）、`core-cleanup`（`apps/server/src/storageCleanup.ts:1449-1456,1806` 只读保护清单）、`core-cli-registry`（`apps/server/src/binCli.ts`）、`core-http-registry`（`apps/server/src/server.ts`）。
- ③ 共享面：`ext.sqlite` 与 `protected-worktrees.txt` 唯一写入方是 `ext-store`；核心清理只读清单（`apps/server/src/storageCleanup.ts:1449`、`1806`）；CLI 注册表 `apps/server/src/binCli.ts:275`；HTTP 路由表 `apps/server/src/server.ts:991`。保护清单的读取方已有回归测试 `apps/server/src/storageCleanup.test.ts:3931`（“keeps a worktree listed in the extension protection manifest”）。CLI 与 RPC 共调 `worktree-service`，store 的业务调用方只有 service。
- ④ 共享面直接调用方与守卫：保护清单只有 `storageCleanup` 读，核心不写；`binCli` 只做懒加载注册，不改既有命令；`server.ts` 只新增 `extRpcRouteLayer` 的 import 与注册两行；`/ext/rpc` 先调用 `EnvironmentAuth.authenticateHttpRequest`（失败 401 `unauthenticated`），再按方法要求校验 `session.scopes`：`worktree.list/get` 要求 `AuthOrchestrationReadScope`（`orchestration:read`），`worktree.create/update/protect/remove` 要求 `AuthOrchestrationOperateScope`（`orchestration:operate`），缺 scope 返回 403 `insufficient_scope`；请求体上限复用核心 `API_MAX_BODY_BYTES`（1 MiB，`apps/server/src/http.ts:466`），不改既有 HTTP 路由。
- ⑤ 依赖方向 / 数据流：`worktree` ← `ext-store` ← `worktree-service` ← `ext-cli` / `ext-host`；`ext-cli` 另依赖 `core-config`（stateDir 推导），`ext-host` 另依赖 `core-auth`（认证 / scope）与 `core-config`（注入的 `ServerConfig.stateDir`）；`ext-host` 只经 service 读写 store，再注册到核心 `layerMakeRoutes`；核心 `core-cleanup` 仍只读派生清单，不依赖扩展代码；数据流仍是 `ext.sqlite`（真源）→ `protected-worktrees.txt`（派生）→ 核心清理谓词。
- ⑥ 必须动 / 不能动（红线）/ 待评审：必须动的是 `worktree-service`、`ext-cli`、`ext-host`、`ext-store`（拆出低层 CRUD 与 `updateWorktree`），以及核心 `apps/server/src/server.ts` 的 import 一行 + `layerMakeRoutes` 注册一行；待评审项是 `server.ts` 新增核心触点（核心由 3 文件 / 33 行变为 4 文件 / ≥35 行，仍 ≤5 文件 / ≤200 行）。不能动：`packages/ext/src/domain/worktree.ts` 的实体字段语义、核心 `storageCleanup.ts` 保护位逻辑、`statev2.sqlite` schema 与迁移链、`binCli.ts` 既有注册、核心 `config.ts` / `auth/*` 实现、前端与 MCP 工具面、依赖清单。
- ⑦ 旧句考古（二·3）：delta 改写的两句旧句「扩展自有 RPC 入口留给 P1 后续垂直切片」与「核心改动只允许落在清理谓词与 CLI 注册点」均来自 `2ec6ca78cd`（阶段二·1 认域：worktree 域 spec 与 design，既有原型回填），`git log -S` 仅命中该认域提交及本批修订提交；`overview.md` 与 `decisions/` 无更早来由，按 s1 原型边界的当时事实认定，本批因新增 `POST /ext/rpc` 与 `server.ts` 路由挂载而更新。

**四问**

1. **复用清单**：复用 `normalizeWorktreePath` / `newWorktreeId`（`packages/ext/src/domain/worktree.ts`）、`ext-store` 的 `openExtStore` / `extPaths` 与表结构、SQL 模式（查询函数沿用，写函数按低层契约重构）、`storageCleanup` 既有只读保护清单逻辑、`EnvironmentAuth.authenticateHttpRequest` 与 scope 常量、`ServerConfig.deriveServerPaths`、`ServerHttp.layerApiBodyLimit`、`effect/cli` 命令树与 `HttpRouter`。
2. **不碰清单**：不改 `packages/ext/src/domain/worktree.ts` 的实体字段语义；不改 `storageCleanup.ts` 的保护判断；不改 `statev2.sqlite` schema 与迁移；不改 `binCli.ts` 注册项；不碰 Web UI、bot、team、MCP 工具面。
3. **新建理由**：新建 `worktree-service` 是因为 CLI 与 RPC 需要同一套路径规范化 / 校验 / 幂等 / 错误语义，放 CLI 或 store 里会让入口各自复制规则；新建 `ext-host` 是因为扩展路由要独立于核心 HTTP 文件，核心只留 import 与注册两行，才能守住核心预算与依赖方向。
4. **改动模块 ＋ 依赖方向**：新增 `worktree-service`（依赖 `worktree` + `ext-store`）与 `ext-host`（依赖 `worktree-service` + `core-auth` + `core-config`）；`ext-cli` 从直接依赖 `ext-store` 改为依赖 `worktree-service` + `core-config`；核心 `server.ts` 新增 `ext-host` import 与 `layerMakeRoutes` 注册、`core-cleanup` 与 `core-cli-registry` 不变。模块与契约变更在本段与 `specs/worktree.md` 声明，按规则 10 待 i7-archive 回填 `worktree` 域 `design.md`。

**契约封口**

- **owner 划分（唯一决定者）**：`worktree-service` 是唯一业务 API，唯一决定路径规范化（expandHome → resolve → 存在时 realpath → `normalizeWorktreePath`）、域校验（路径非空、label 非空、可空字段语义）、幂等、默认 label、not-found 与 typed error；`ext-store` 只做表结构、SQL CRUD、保护清单派生重写，接收已规范化路径，不导出任何业务语义函数、不决定幂等 / 默认 label / not-found 文案。旧业务导出 `addWorktree` / `setWorktreeProtected` / `removeWorktree` 全部删除，改成低层持久化名（避免同名两套入口）；`ext-cli` 只解析 flag 与输出文本 / JSON；`ext-host` 只负责 HTTP body 解析、RPC 信封 / `params` 结构与必填字段类型校验（缺 method、params 非对象、必填字段缺失或类型错 → 400 `invalid_request`，不进入 service）、认证 / scope 调用、方法分发、错误码映射与信封；`core-config` 是 stateDir 规则唯一 owner。
- **worktree-service 对外函数**：`listWorktrees(stateDir): WorktreeRecord[]`；`getWorktree(stateDir, rawPath): WorktreeRecord`（缺失抛 `WorktreeNotFoundError`）；`createWorktree(stateDir, { path, label?, projectId?, parentId?, owner? }): WorktreeRecord`（同规范化路径返回既有记录，幂等；`label` 缺省取路径末段）；`updateWorktree(stateDir, rawPath, patch): WorktreeRecord`（缺失抛 `WorktreeNotFoundError`；`patch` 省略字段保持原值，`projectId/parentId/owner` 传 `null` 清空，`label` 须非空 trim 后字符串否则抛 `WorktreeValidationError`）；`setWorktreeProtected(stateDir, rawPath, protectedFlag): WorktreeRecord`（缺失抛 `WorktreeNotFoundError`；写库后重写清单）；`removeWorktree(stateDir, rawPath): void`（缺失抛 `WorktreeNotFoundError`；写库后重写清单）。路径规范化只在此 service 内发生：CLI 与 RPC 均传原始路径。
- **ext-store 低层契约（无业务语义）**：`insertWorktreeRecord(store, record)`（纯 INSERT，不判幂等、不默认 label、不生成 id）；`updateWorktree(store, path, patch)`（`patch.label?: string`、`projectId/parentId/owner?: string | null`；纯 UPDATE，返回更新后记录或 `null`，不校验空 label）；`updateWorktreeProtection(store, path, flag)`（纯 UPDATE `protected` + 重写派生清单，返回是否命中行，不抛 not-found）；`deleteWorktreeRecord(store, path)`（纯 DELETE + 重写清单，返回是否命中行）；`listWorktrees` / `getWorktree` 按传入的已规范化路径相等匹配，不再二次改路径。派生清单公式（`protected=1` 的 path 按行排序写文件）归 `ext-store` 持久化契约，保护 / 取消保护的业务决定归 service。删除零调用的 `readProtectedManifest`（全仓仅定义处），避免出现第二套清单读法。
- **连接生命周期**：`worktree-service` 每个公开函数按 `stateDir` 调用 `openExtStore`，用 `try / finally` 保证关闭，不持有跨请求长连接；CLI 与 server 进程各自独立打开 `ext.sqlite`（WAL 模式），不共享句柄。
- **stateDir 归属**：`core-config` 的 `deriveServerPaths` 是唯一规则，不引入第二个活动 server 探测 owner。`ext-host` 从 `ServerConfig` 读取注入的 `stateDir`；`ext-cli` 只解析 `--base-dir` / `T3CODE_HOME` 并调用 `deriveServerPaths(baseDir, undefined, { baseDirIsExplicit })` 得到 `<baseDir>/userdata`，自身不拼接目录字面量、不探测运行中的 server（`apps/server/src/cli/theme.ts` 的解析仅为只读参考，不 import、不修改、不纳入写域）。CLI 与 server 共享同一 stateDir 的条件：server 以显式 `--base-dir <base>` 启动或运行在非 dev 模式；dev 隐式 `<base>/dev` 状态不在本批 CLI 自动追踪范围。
- **CLI `show` / `set`**：`show <path> [--base-dir] [--json]` 返回完整记录，未登记非零退出并输出 `worktree not found`；`set <path> [--label <v>] [--project <id|"">] [--parent <id|"">] [--owner <id|"">] [--base-dir] [--json]`，省略的 flag 不改，传空串清空可空字段，`--label ""` 拒绝且记录不变。
- **RPC 单端点 `POST /ext/rpc`**，请求体 `{ "method": string, "params": object }`；校验顺序固定：① 请求体 >1 MiB 由核心 `layerApiBodyLimit` 在 handler 前返回 413（**唯一不走统一信封的例外**，由核心 middleware 响应）；② `EnvironmentAuth.authenticateHttpRequest` 失败 → 401 `unauthenticated`；③ JSON 解析失败、body 非对象、`method` 缺失或非字符串 → 400 `invalid_request`；④ `method` 是字符串但不在方法表 → 404 `unknown_method`；⑤ 按方法检查 scope，缺 scope → 403 `insufficient_scope`；⑥ `params` 非对象、已知方法必填字段缺失或类型错（path 为 string、protected 为 boolean、可空字段为 string | null、label 为 string）→ 400 `invalid_request`，不进 service；⑦ 进入 service 后，空路径 / 空 label 等域校验抛 `WorktreeValidationError` → 400，未登记抛 `WorktreeNotFoundError` → 404 `worktree_not_found`，未预期异常 → 500 `internal_error`。成功 `200 { "ok": true, "result": ... }`，②–⑦ 失败统一 `{ "ok": false, "error": { "code": string, "message": string } }`。方法表：
  - `worktree.list`（`orchestration:read`）params `{}` → result `{ worktrees: WorktreeRecord[] }`
  - `worktree.get`（`orchestration:read`）params `{ path }` → result `WorktreeRecord`
  - `worktree.create`（`orchestration:operate`）params `{ path, label?, projectId?, parentId?, owner? }` → result `WorktreeRecord`（幂等）
  - `worktree.update`（`orchestration:operate`）params `{ path, label?, projectId?, parentId?, owner? }`（省略保持、`null` 清空、`label` 空串非法）→ result `WorktreeRecord`
  - `worktree.protect`（`orchestration:operate`）params `{ path, protected: boolean }` → result `WorktreeRecord`
  - `worktree.remove`（`orchestration:operate`）params `{ path }` → result `{ removed: true }`
- **RPC 错误码全集**：`unauthenticated` 401（无有效凭据）；`insufficient_scope` 403（已认证但缺对应 scope）；`invalid_request` 400（坏 JSON、缺 method/非字符串、params 类型错或必填字段缺失、空路径、空 label）；`unknown_method` 404（method 为字符串但不在方法表）；`worktree_not_found` 404；`internal_error` 500（未预期异常）。413 由核心 `layerApiBodyLimit` middleware 返回，不用统一信封。`ext-host` 负责把 service 的 `WorktreeValidationError` 映射为 400 `invalid_request`、`WorktreeNotFoundError` 映射为 404 `worktree_not_found`。
- **RPC 共享面守卫**：`ext-host` 路由层按核心同款方式 `Layer.provide(ServerHttp.layerApiBodyLimit)`（复用 `apps/server/src/http.ts:467-469` 的 `MaxBodySize = API_MAX_BODY_BYTES`，不改核心）；超过 1 MiB 的请求体在 handler 前被核心 middleware 以 413 拒绝。`ext-host` 只使用注入的 `ServerConfig.stateDir`，不自行拼路径。
- 数据仍落 `<stateDir>/ext/ext.sqlite`，保护清单仍由 `ext-store` 在 protect/unprotect/rm 后派生重写。

## Testing Decisions

- **测外部行为**：用真实临时 `stateDir` 打开 `ext.sqlite`，验证 `worktree-service` 的增删改查、同路径幂等、`set` 局部更新与 null 清空、未登记路径 typed error、保护清单与 `protected` 列一致；不 mock `node:sqlite`。
- **测缝**：CLI 验收走真实命令入口或真实 `effect/cli` 解析层（优先薄包装）；RPC 用真实 `HttpRouter` 挂 `extRpcRouteLayer` 发请求，验证 200 / 400 / 401 / 403 / 404 与信封结构，验证各方法 scope 要求与 `insufficient_scope`，验证超过 1 MiB 的请求体被 413 拒绝；验证 CLI 写入后 RPC 可读同一 `stateDir` 记录，以及同一路径经 CLI / RPC 规范化后只落一条记录；保护位复用 `apps/server/src/storageCleanup.test.ts` 的现有清理测试，不重复造清理 fixture。
- **同类先例**：`apps/server/src/storageCleanup.test.ts`（真实 temp dir + 真实 service）、`apps/server/src/preview/PreviewTunnel.test.ts`（真实 `HttpRouter.serve` 路由测试）。
- **失败面**：重复 `create` 不新增行；`update` 未传字段保持原值、null 清空；空路径 / 空 label 被拒；RPC 未知方法、坏 JSON、未认证、缺 scope 都返回错误信封而不 500；`server.ts` diff 仅 import 与注册两行；保护清单缺失时清理照常。

## Out of Scope

- 不执行真实 git worktree 的创建 / 删除 / 切换（只管理扩展实体与保护位，git 操作仍走核心 / 用户）——本批未触及。
- 不实现 `t3 ext worktree ps` 命令（留待后续 worktree 生命周期切片）——本批未触及。
- 不做 Web UI 入口（P4）与 bot / team 域——本批未触及。
- 不改核心 `storageCleanup` 保护位逻辑、`statev2.sqlite` schema 与迁移链、`config.ts` / `auth/*` 实现与 `binCli` 既有注册（本批只触及核心 `server.ts` 路由挂载两行，上述文件未触及；红线验收进卡 01/03）。
- 除单端点 `POST /ext/rpc` 外，不挂 T3 原生 MCP 工具、不做其他 HTTP 入站口——本批未触及。
- 不新增第三方依赖——本批未触及。

## Further Notes

- 原型已有 `add` 作为创建命令，本批沿用 `add`，不新增同义 `create` CLI；overview 中提到的 `ps` 留待后续，避免本批扩散。
- 核心新增触点 `apps/server/src/server.ts` 需在实现后登记到 `fork/core-touches.md`；预计核心总改动 4 文件 / ≥35 行，守住 ≤5 文件 / ≤200 行预算。
- 规则 10 禁止在 i7-archive 前改 live `design.md`；本批临时真源优先级：`proposal.md` 契约段 + `specs/worktree.md` delta + 更新后的 `arch-review.md` 声明表，i7-archive 回填 `design.md` 四项（ext-store 低层接口与 updateWorktree、ext-cli 依赖改 service + core-config、新增 worktree-service/ext-host 模块行与写域、`/ext/rpc` 契约与错误码全集）并登记 `fork/core-touches.md`。

## 验收

owner 在显式 `--base-dir <tmp>`（CLI 与 server 指向同一 stateDir）用 `t3 ext worktree` 创建并 `set` 父子 / 归属，经 `/ext/rpc` 的 `worktree.get` / `list` 读到同一记录；只带 `orchestration:read` 的凭据调用 `worktree.create/update/protect/remove` 返回 403 `insufficient_scope`；`protect` 后自动清理保留该 worktree，`unprotect` 后下一轮清理删除它。

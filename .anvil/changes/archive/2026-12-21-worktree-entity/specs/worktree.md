---
domain: worktree
updated: 2026-12-20
---

# worktree · 变更增量

## 改 · 做什么「边界」

**改后**（原「扩展自有 RPC 入口留给 P1 后续垂直切片。」→）：

> 本批新增单端点扩展自有 RPC 入口 `POST /ext/rpc`，仅供已认证且有对应 scope 的本机客户端管理 worktree；其他 HTTP 入站口不做。

## 改 · 不变量「核心改动范围」

**改后**（原「核心改动只允许落在清理谓词与 CLI 注册点，核心 diff 不出现 bot / team 业务字样。」→）：

> 核心改动只允许落在清理谓词、CLI 注册点与核心 HTTP 路由挂载点（`apps/server/src/server.ts` 仅新增 `extRpcRouteLayer` 的 import 一行和 `layerMakeRoutes` 注册一行）；核心 diff 不出现 worktree 业务规则与 bot / team 业务字样。
>
> 机器判据在 `hooks/commit-msg` 提交闸、`fork/sync.sh` 核心改动预算检查（≤5 文件 / ≤200 行）与独立复核 / 批末复核。

## 改 · 功能点「删除登记记录」

**改后**（原「执行 `rm <path>` → 输出 `removed`（`--json` 为 `{ removed: true }`），`list` 与保护清单均不再含它；未登记路径输出 `not found`」→）：

> 执行 `rm <path>` → 已登记输出 `removed`（`--json` 为 `{ removed: true }`），`list` 与保护清单均不再含它；未登记路径非零退出并输出 `worktree not found`

## 改 · 功能点「路径规范化与非法输入」

**改后**（原「带尾斜杠的现存路径执行 `add` / `protect` → 归一后命中同一记录；空路径报错 `worktree path must not be empty`；未登记路径执行 `protect` 报错 `worktree not found in ext.sqlite`」→）：

> 带尾斜杠的现存路径执行 `add` / `protect` → 归一后命中同一记录；空路径报错 `worktree path must not be empty`；未登记路径执行 `protect` / `unprotect` 非零退出并输出 `worktree not found`

## 新增 · 功能点「查看 worktree 详情」

- 做什么：按路径查看单个 worktree 的完整字段
- 怎么验：执行 `t3 ext worktree show <path> --json` → 返回含 `id` / `path` / `label` / `projectId` / `parentId` / `owner` / `protected` / `createdAt` 的对象；未登记路径 → 非零退出并输出 `worktree not found`

## 新增 · 功能点「修改 worktree 归属与父子」

- 做什么：更新已有 worktree 的 label / 项目 / 父子 / 归属；省略字段保持原值，可空字段传空串清空
- 怎么验：执行 `t3 ext worktree set <path> --parent wt_x --owner bot_y` → `show --json` 的 `parentId` / `owner` 更新且其他字段不变；再执行 `set <path> --parent ""` → `parentId` 变为 null；`--label ""` 被拒绝且记录不变

## 新增 · 功能点「扩展 RPC 管理 worktree」

- 做什么：客户端经扩展自有 RPC 路由调用 worktree 的 list / get / create / update / protect / remove；统一成功 / 错误信封与原因为中文可读 message
- 怎么验：已认证且带 `orchestration:operate` 的请求 `POST /ext/rpc` `{ "method": "worktree.create", "params": { "path": "<p>" } }` → `200 { "ok": true, "result": { "id": "wt_*", ... } }`，再以 `orchestration:read` 请求 `worktree.list` → `result` 含该记录；未认证 → `401` `unauthenticated`；已认证但缺 scope 调用 `worktree.create` → `403` `insufficient_scope`；未知方法 → `404` `unknown_method`；缺少 path 或坏 JSON → `400` `invalid_request`；未登记路径 `worktree.get` → `404` `worktree_not_found`；所有错误均为 `{ "ok": false, "error": { "code": "...", "message": "..." } }`

## 新增 · 功能点「CLI 与 RPC 共享 stateDir 与路径规范化」

- 做什么：CLI 与运行中的 server 使用同一 stateDir 推导规则，并经同一 service 规范化路径
- 怎么验：以显式 `--base-dir <tmp>` 启动 server（`ServerConfig.stateDir = <tmp>/userdata`）并执行 CLI `add <p>`，经 RPC `worktree.get` 读到同一记录且仅一条；带尾斜杠 / 相对形式的同一现存路径分别经 CLI 与 RPC 创建 → 只产生一条记录

## 新增 · 不变量「CLI 与 RPC 共用 service」

- 一句话：CLI 与扩展 RPC 的所有 worktree 读写、路径规范化、业务校验、幂等与错误语义只在 `worktree-service` 一处决定；两入口不得绕过它直接调用 store，`ext-store` 只导出低层持久化（无同名业务函数、不决定幂等 / 默认 label / not-found / 可空字段校验）与保护清单派生。
- 怎么判：代码复核检查 `apps/server/src/ext/cli.ts` 与 `apps/server/src/ext/server.ts` 的导入与调用链无直接 store 读写；`apps/server/src/ext/cli.ts` 不含路径 realpath / normalize 实现；`packages/ext/src/store/sqlite.ts` 不导出 `addWorktree` / `setWorktreeProtected` / `removeWorktree` 业务函数。

## 新增 · 不变量「扩展 RPC 共享面守卫」

- 一句话：`POST /ext/rpc` 必须同时具备认证、按方法 scope 授权、`ext-host` 侧对已知方法的 `params` 结构与类型校验（失败 400，不进 service）以及请求体 1 MiB 上限（核心 `ServerHttp.layerApiBodyLimit`）；`ext-host` 只使用 `ServerConfig.stateDir`，不自行拼 stateDir。
- 怎么判：代码复核 `apps/server/src/ext/server.ts` 按固定顺序处理（413 middleware → 401 认证 → 400 信封/method 缺失或非字符串 → 404 未知 method → 403 scope → 400 params 结构 → service 域校验），并 `Layer.provide(ServerHttp.layerApiBodyLimit)`；测试覆盖 400 / 401 / 403 / 404 / 413，其中 413 为 middleware 例外不要求信封。

## 新增 · 不变量「核心路由单点注册」

- 一句话：扩展 RPC 路由只在 `ext-host` 实现，核心 `server.ts` 只新增 `extRpcRouteLayer` 的 import 一行与 `layerMakeRoutes` 注册一行，核心 diff 不出现 worktree 业务规则。
- 怎么判：核心预算闸与复核核对 `apps/server/src/server.ts` 只新增上述两行，核心文件总数 / 行数仍 ≤5 文件 / ≤200 行。

## 新增 · 不变量「stateDir 唯一 owner」

- 一句话：stateDir 推导规则只归核心 `core-config` 的 `deriveServerPaths`；`ext-host` 只用注入的 `ServerConfig.stateDir`，`ext-cli` 只解析 `--base-dir` / `T3CODE_HOME` 后调用 `deriveServerPaths`，不拼目录字面量、不探测活动 server。
- 怎么判：代码复核 `apps/server/src/ext/cli.ts` 与 `apps/server/src/ext/server.ts` 无 stateDir 字面量拼接与活动 server 探测，均经 `core-config` 获取；写域不含 `apps/server/src/cli/theme.ts` 与 `apps/server/src/config.ts`。

## 新增 · 写域「worktree-service 与 ext-host」

- `packages/ext/src/service/worktree.ts`
- `apps/server/src/ext/server.ts`
- `apps/server/src/server.ts`

## 新增 · 写域「worktree-entity 测试」

- `packages/ext/src/service/worktree.test.ts`
- `apps/server/src/ext/cli.test.ts`
- `apps/server/src/ext/server.test.ts`

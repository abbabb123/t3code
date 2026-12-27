# 03: 扩展 RPC /ext/rpc 与核心挂载

**Domain:** worktree

> 读 `.anvil/specs/worktree/spec.md`、本批 `proposal.md` 契约段与 `specs/worktree.md` delta。

**涉及界面:** 否

**改动模块:** `ext-host`、`core-http-registry`

> `worktree-service` 复用 01/02 产物，不在本卡改其内部规则。

**共享层影响:** 改共享面 `core-http-registry`（`apps/server/src/server.ts` 只新增 `extRpcRouteLayer` import 一行 + `layerMakeRoutes` 注册一行）；只读调用 `core-auth.authenticateHttpRequest`、scope 常量、`core-config` 注入的 `ServerConfig.stateDir` 与 `ServerHttp.layerApiBodyLimit`。负向验收：核心预算仍 ≤5 文件 / ≤200 行；403 / 404 / 413 / 401 错误码顺序与信封符合契约；非 `/ext/rpc` 路由不回归。

**What to build:** 新增 `apps/server/src/ext/server.ts` 的 `extRpcRouteLayer`，单端点 `POST /ext/rpc` 按固定顺序完成 413 body limit → 401 认证 → 400 信封/method 校验 → 404 unknown_method → 403 按方法 scope → 400 params 结构校验 → service 域调用与错误映射，提供 `worktree.list / get / create / update / protect / remove` 统一信封；核心 `server.ts` 仅 import + 注册两行。复用 `EnvironmentAuth.authenticateHttpRequest`、`AuthOrchestrationReadScope` / `AuthOrchestrationOperateScope`、`ServerHttp.layerApiBodyLimit`、`HttpRouter.add` 与 `worktree-service`，不新增依赖。跑通「扩展 RPC 管理 worktree」与「CLI 与 RPC 共享 stateDir 与路径规范化」。

**验收证据承诺:** `apps/server/src/ext/server.test.ts`

**Blocked by:** 01、02

**Status:** done

- 已对齐：目标 User Story #2、#3、#4 · spec 功能点「扩展 RPC 管理 worktree」「CLI 与 RPC 共享 stateDir 与路径规范化」· 不变量「扩展 RPC 共享面守卫」「核心路由单点注册」
- [x] 先写红 → 实现 → 转绿：`apps/server/src/ext/server.test.ts` 用真实 `HttpRouter` 挂 `extRpcRouteLayer`，覆盖 6 个方法成功信封、`worktree.create` 幂等、update null 清空；贴命令、输出末段与退出码。
- [x] 状态码与顺序：未认证 401 `unauthenticated`；坏 JSON / method 缺失或非字符串 400 `invalid_request`；method 字符串但未知 404 `unknown_method`；只读 scope 调写方法 403 `insufficient_scope`；缺 path / 类型错 400；未登记即 `worktree.get` 404 `worktree_not_found`；>1 MiB 请求体 413（middleware 例外，无信封）；未预期异常 500 `internal_error`。
- [x] service 域校验映射：`worktree.create` 空 path / 空 label、`worktree.update` 空 label、`worktree.protect` 空 path → `400` `invalid_request`；`worktree.get/update/protect/remove` 未登记路径 → `404` `worktree_not_found`；用不可用 stateDir（指向普通文件）触发 service 域外异常 → `500` `internal_error` 且保持统一错误信封。
- [x] CLI 与 RPC 共享：同一显式 `--base-dir <tmp>` 下 CLI `add` / `set` 后 RPC `worktree.get` / `list` 读到同一记录；同一现存路径经 CLI 与 RPC 以不同书写形式创建只落一条记录（路径规范化唯一 owner 在 service）。
- [x] 核心预算与否定断言：`git diff` 核对 `apps/server/src/server.ts` 只增 import 与注册两行；`ext-host` 不自行拼 stateDir、不直接读写 store、不依赖 `apps/server/src/ext/cli.ts`；核心 `storageCleanup.ts` / `binCli.ts` / `config.ts` / `auth/*`、`statev2.sqlite` schema 与迁移链、`packages/ext/src/domain/worktree.ts` 实体字段均无改动；不新增第三方依赖。

证据：`.anvil/changes/worktree-entity/evidence/03-rpc-ext-host-acceptance.md`（67 passed：service 21 · cli 16 · server 17 · 进程内 e2e 4 · 子进程 L4 9：CLI 8 + 真进程 HTTP 1）。

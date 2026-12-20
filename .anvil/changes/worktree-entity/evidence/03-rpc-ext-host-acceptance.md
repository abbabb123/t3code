# 03 ext-host RPC `/ext/rpc` — 验收证据

## 命令（vm 工作副本，串行真实临时 stateDir，未 mock 自身代码）

```
cd ~/ai/t3code
node_modules/.bin/vp test run packages/ext/src/service/worktree.test.ts
node_modules/.bin/vp test run apps/server/src/ext/cli.test.ts
node_modules/.bin/vp test run apps/server/src/ext/server.test.ts
node_modules/.bin/vp test run apps/server/src/ext/ext-rpc.e2e.test.ts
```

## 输出末段（串行，逐条退出码 `0`）

```
service  Tests  18 passed (18)
cli      Tests  11 passed (11)
server   Tests  15 passed (15)
e2e      Tests   4 passed (4)
```

分文件计数：service `worktree.test.ts` 18 · cli `cli.test.ts` 11 · server `server.test.ts` 15 · e2e `ext-rpc.e2e.test.ts` 4，合计 48 passed，四条命令退出码均为 `0`。

## 覆盖矩阵（对照卡 03 验收清单）

| 验收点 | 用例 | 结果 |
|---|---|---|
| 6 方法成功信封（list/get/create/update/protect/remove） | create round-trip、update/protect/remove round-trip、get 404、malformed | 绿 |
| create 同规范化路径幂等 | create 第二条以尾斜杠书写，`id` 相同 | 绿 |
| update null 清空可空字段 | update round-trip：`projectId/parentId/owner` 置 null | 绿 |
| 未认证 401 `unauthenticated` | unauthenticated | 绿 |
| 坏 JSON / method 缺失或非字符串 400 `invalid_request` | bad JSON 用例 | 绿 |
| 未知 method 404 `unknown_method` | bad JSON 用例 | 绿 |
| 只读 scope 调写方法 403 `insufficient_scope` | read-scoped 403 用例 | 绿 |
| 缺 path / 类型错 400 | malformed params 用例 | 绿 |
| 未登记 get 404 `worktree_not_found` | get 404 用例 | 绿 |
| >1 MiB 413（middleware 例外，无信封） | 413 用例 | 绿 |
| 未预期异常 500 `internal_error` 统一信封 | 500 用例 | 绿 |
| service 域校验映射：空 path/空 label 400、未登记 404 | update 空 label、protect 缺 path、get 404 | 绿 |
| CLI 与 RPC 共享同一 stateDir；不同书写形式只落一条 | CLI add 后 RPC get/list 读到同记录；RPC 尾斜杠 create 不重复 | 绿 |

## 413 判定实现要点

`request.json` 解析失败时顶层错误是 `HttpServerError`，`BodyTooLarge` 在嵌套 `reason` 里：
`reason._tag === "RequestParseError" && reason.reason === "BodyTooLarge"`。命中则 `Effect.fail(error)` 重抛，
由 HttpServer 按 Respondable 回空 413；其他解析失败才回 400 信封。

## 500 用例实现说明（对齐卡片「stateDir 指向普通文件」字面）

- 用正常 `ServerConfig.layerTest(cwd, baseDir)` 构建 `authLayer`（环境身份 env-id 初始化写正常目录，不在层构建期炸）。
- 另构造 `brokenConfig`（拷贝正常配置，仅 `stateDir` 指一个普通空文件）作为 route 层配置提供；
  请求期 service `openExtStore(stateDir)` 在该文件路径下建 `ext/` 失败，落入 500 `internal_error` 信封。
- 即：auth/secretStore 走正常配置，route handler 看到的 `ServerConfig.stateDir` 是坏文件，避免层构建期 `ENOTDIR` 先炸。

## 核心预算与否定断言（`git diff apps/server/src/server.ts`）

```
+import * as ExtRpc from "./ext/server.ts";
+    ExtRpc.extRpcRouteLayer,
```

仅 import 一行 + 路由注册一行。`ext-host`（`apps/server/src/ext/server.ts`）：
- 不直接读写 store、不依赖 `cli.ts`；业务规则经 `packages/ext/src/service/worktree.ts`。
- 未改 `storageCleanup.ts` / `binCli.ts` / `config.ts` / `auth/*` / `statev2.sqlite` schema 与迁移链 / `domain/worktree.ts` 实体字段。
- 未新增第三方依赖（`package.json` diff 为空）。

## 环境限制（如实记录）

- vm 无 TypeScript binary，effect-tsgo 类型诊断未跑；类型检查需在装齐依赖的环境补做。
- 本卡实现者自证绿，不等于独立验收通过；验收需独立子 Agent 复核。
- 认证侧 `isServerAuthInternalError`（500 `internal_error`）与兜底 `Effect.catch` 两条分支：要在真环境触发须替换认证边界实现（注入内部错误），按「不 mock 自身代码」规则本批未替身；service 侧未预期异常的 500 信封由「unexpected service failures map to 500」用例覆盖。
- L4 E2E 实现落在 `apps/server/src/ext/ext-rpc.e2e.test.ts`（随 server 项目解析 `@effect/platform-node` 等依赖，真实监听端口 + 真实 HTTP 走 401 / 403 / 200 / 404）；`tests/e2e/ext-rpc.e2e.test.ts` 为 anchor 闸锚点登记与用例转发件。根项目 runner 不解析 server 包的隔离 `node_modules`，转发件在根项目下不直接执行；真实用例以上述 server 项目文件为准，`sh tools/anchor-check.sh` 退出码 `0`（worktree 9 功能点 / 1 有 E2E，无无名 / 孤儿 / 空段）。

## 提交阻塞（待在有 tsgo 平台二进制的环境提交）

vm 预提交闸（lint-staged → `effect-tsgo vp lint`）解析不到可选平台包
`@effect/tsgo-linux-x64@0.76.2`（node_modules/.pnpm 内仅有 `@effect+tsgo@0.76.2`，无 linux-x64 包），
且缺 `typescript >= 7` / `@typescript/native` 原生包；`getExePath` 抛
“Unable to resolve @effect/tsgo-linux-x64 / native TypeScript package”，pre-commit 以 code 1 失败。
未使用 `--no-verify` 绕过闸。

- vm 工作区未提交，HEAD 仍为 `7e597c3e4d`；本轮增量补丁相对基线 `FETCH_HEAD 0dab980ca8`，见 `.anvil/changes/worktree-entity/evidence/worktree-entity-round3.patch`（仅含本轮补测 / E2E / 计数同步，不含源码与规格回退）。
- 需在装齐 tsgo 平台二进制（macOS mini 对应 darwin 包）与原生 TypeScript 的环境复跑回归后提交，或经授权走闸豁免；提交时保证测试文件与最后代码改动同提交或更晚（新鲜度闸 B2）。

# 03 ext-host RPC `/ext/rpc` — 验收证据

## 命令（vm 工作副本，串行真实临时 stateDir，未 mock 自身代码）

```
cd ~/ai/t3code
node_modules/.bin/vp test run apps/server/src/ext/server.test.ts \
  packages/ext/src/service/worktree.test.ts \
  apps/server/src/ext/cli.test.ts
```

## 输出末段

```
Test Files  3 passed (3)
     Tests  32 passed (32)
```

分文件计数：service `worktree.test.ts` 15 · cli `cli.test.ts` 7 · server `server.test.ts` 10。三条命令退出码均为 `0`。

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

## 提交阻塞（待在有 tsgo 平台二进制的环境提交）

vm 预提交闸（lint-staged → `effect-tsgo vp lint`）解析不到可选平台包
`@effect/tsgo-linux-x64@0.76.2`（node_modules/.pnpm 内仅有 `@effect+tsgo@0.76.2`，无 linux-x64 包），
且缺 `typescript >= 7` / `@typescript/native` 原生包；`getExePath` 抛
“Unable to resolve @effect/tsgo-linux-x64 / native TypeScript package”，pre-commit 以 code 1 失败。
未使用 `--no-verify` 绕过闸。

- 12 个改动文件已 `git add` 入暂存区（index 保留），HEAD 仍为 `7e597c3e4d`，未产生提交。
- 待提交全量补丁：`.anvil/changes/worktree-entity/evidence/worktree-entity-impl.patch`（12 文件，相对 HEAD，可 `git apply` / `git am`；补丁本身不入暂存）。
- 需在装齐 tsgo 平台二进制（macOS mini 对应 darwin 包）与原生 TypeScript 的环境复跑三件套回归后提交，或经授权走闸豁免。

# 03 ext-host RPC `/ext/rpc` — 验收证据

## 命令（vm 工作副本，串行真实临时 stateDir / 独立子进程，未 mock 自身代码）

```
cd ~/ai/t3code
node_modules/.bin/vp test run packages/ext/src/service/worktree.test.ts
node_modules/.bin/vp test run apps/server/src/ext/cli.test.ts
node_modules/.bin/vp test run apps/server/src/ext/server.test.ts
node_modules/.bin/vp test run apps/server/src/ext/ext-rpc.e2e.test.ts
node_modules/.bin/vp test run tests/e2e
sh tools/anchor-check.sh
```

## 输出末段（串行，逐条退出码 `0`）

```
service  Tests  21 passed (21)
cli      Tests  16 passed (16)
server   Tests  17 passed (17)
e2e(进程内) Tests 4 passed (4)
L4 子进程 9 例全部通过：CLI 8 例 + 真进程 HTTP 1 例（tests/e2e/*.e2e.test.ts）
anchor    worktree 9 / 8 / 1，exit 0
```

分文件计数：service `worktree.test.ts` 21 · cli `cli.test.ts` 16 · server `server.test.ts` 17 · 进程内 `ext-rpc.e2e.test.ts` 4 · 独立子进程 L4 9 例（CLI 8 + 真进程 HTTP 1）。

## 新鲜度闸 B2（测试不旧于最后代码改动）

```
stat -c '%y %n' apps/server/src/ext/*.ts packages/ext/src/service/worktree.ts packages/ext/src/store/sqlite.ts tests/helpers/*.ts tests/e2e/*.e2e.test.ts
```

- 本轮未改业务源码；最后源码改动为基线 `worktree.ts` 15:52、`sqlite.ts` 15:52、`cli.ts` 15:53、`server.ts` 16:00。
- 本轮测试/辅助件 mtime 均晚于上述源码：cli.test 16:27、server.test 16:22、进程内 e2e 16:34；本轮新增 `ext-rpc-http.e2e.test.ts` 17:16、`extHttpServer.ts` 17:17；service 测试已对齐到源码之后。
- 上述各套件本轮复跑退出码均为 `0`（见上「输出末段」），anchor 闸 `exit 0`。
- 2026-12-21 新鲜度复核：基线 `3d59e0ed0a` 之后串行复跑，service `worktree.test.ts` 20 passed、cli `cli.test.ts` 15 passed、server `server.test.ts` 16 passed、进程内 `ext-rpc.e2e.test.ts` 4 passed，逐条退出码 `0`；anchor `worktree 9 / 8 / 1`、`exit 0`。本轮在三份承诺测试内补本批真实断言：service 幂等不覆盖既有字段、label 首尾空白裁剪；cli 缺省 label 取路径尾段且 owner/projectId 为 null；server 必填路径缺失/类型错、可空字段类型错在进业务前 400。承诺指向的 `.anvil` 外测试源码按提交闸 C 口径豁免新鲜度比对（TDD 先测后码合法）。
- 2026-12-21（i7-fix）基线 `834a842fab` 之后串行复跑：service `worktree.test.ts` 21 passed、cli `cli.test.ts` 16 passed、server `server.test.ts` 17 passed、进程内 `ext-rpc.e2e.test.ts` 4 passed，逐条退出码 `0`；anchor `worktree 9 / 8 / 1`、`exit 0`。本批新增断言：service 未建路径归一为规范化绝对路径；cli 空状态 `list` 输出 `no worktrees tracked`；server 空状态 `worktree.list` 返回 200 且 `worktrees` 为空数组。承诺指向的 `.anvil` 外测试源码按提交闸 C 口径豁免新鲜度比对（TDD 先测后码合法）。

## 覆盖矩阵（对照卡 03 验收清单）

| 验收点                                                  | 用例                                                                    | 结果 |
| ------------------------------------------------------- | ----------------------------------------------------------------------- | ---- |
| 6 方法成功信封（list/get/create/update/protect/remove） | create round-trip、update/protect/remove round-trip、get 404、malformed | 绿   |
| create 同规范化路径幂等                                 | create 第二条以尾斜杠书写，`id` 相同                                    | 绿   |
| update null 清空可空字段                                | update round-trip：`projectId/parentId/owner` 置 null                   | 绿   |
| 未认证 401 `unauthenticated`                            | unauthenticated                                                         | 绿   |
| 坏 JSON / method 缺失或非字符串 400 `invalid_request`   | bad JSON 用例                                                           | 绿   |
| 未知 method 404 `unknown_method`                        | bad JSON 用例                                                           | 绿   |
| 只读 scope 调写方法 403 `insufficient_scope`            | read-scoped 403 用例                                                    | 绿   |
| 缺 path / 类型错 400                                    | malformed params 用例                                                   | 绿   |
| 未登记 get 404 `worktree_not_found`                     | get 404 用例                                                            | 绿   |
| >1 MiB 413（middleware 例外，无信封）                   | 413 用例                                                                | 绿   |
| 未预期异常 500 `internal_error` 统一信封                | 500 用例                                                                | 绿   |
| service 域校验映射：空 path/空 label 400、未登记 404    | update 空 label、protect 缺 path、get 404                               | 绿   |
| CLI 与 RPC 共享同一 stateDir；不同书写形式只落一条      | CLI add 后 RPC get/list 读到同记录；RPC 尾斜杠 create 不重复            | 绿   |

## 本轮新增存活分支断言（B3）

- `server.ts:217` 数组 body：断言具体错误消息 `request body must be a JSON object`（不只断言包络）。
- `server.ts:234` null / 数组 params：断言具体错误消息 `params must be a JSON object`。
- `cli.ts:64` `T3CODE_HOME`：显式临时目录跑 add，断言 ext 库真落在该临时目录派生的 `userdata/ext/ext.sqlite`，且另一个显式 base-dir 的 list 为空（隔离到 T3CODE_HOME，不写默认 `$HOME/.t3`）。
- `cli.ts:193` set：补 `set --json` 记录解析与文本 `id + path` 双分支断言。
- `cli.ts:221` protect：补 `protect --json` `protected=true` 与文本 `protected=true` 双分支断言。
- `cli.ts:246` rm：补 `rm --json` `{ removed: true }` 与文本 `removed` 双分支断言；未登记 protect/unprotect/rm 的 Notfound 分支保持非零退出 + `worktree not found`。

## L4 真进程（独立子进程）

- 真实入口：`node --experimental-transform-types apps/server/src/bin.ts ext worktree <subcommand> --base-dir <tmp>`，由 `tests/helpers/extCliHelper.ts` 经 `child_process.spawnSync` 拉起独立 Node 子进程；stderr 与 stdout 隔离，临时目录用例结束清理。
- 覆盖 8 个可由外部 CLI 驱动的功能点：登记 worktree · 重复登记同一路径幂等 · 列出 worktree · 设保护位并写入清单 · 取消保护位并移出清单 · 删除登记记录 · 扩展状态独立落库 · 路径规范化与非法输入。
- 进程内 `apps/server/src/ext/ext-rpc.e2e.test.ts` 仅为 L3 进程内 HTTP 装配（非 L4 真进程），覆盖 401 / 403 / 200 / 404；其相对导入已修正为 `../...`。

### 真进程 HTTP L4（`tests/e2e/ext-rpc-http.e2e.test.ts`，辅助件 `tests/helpers/extHttpServer.ts`）

- 打包：esbuild 把真实入口 `apps/server/src/bin.ts` bundle 到仓库内 `apps/server/dist/t3-e2e-bin.mjs`（`--bundle --platform=node --format=esm --packages=external --target=node22`；`--target=node22` 降级 `await using`，否则报 `SyntaxError: Unexpected identifier 'field2'`；dist 已被 gitignore）。
- 起服：从 `apps/server` cwd 拉起独立子进程 `node dist/t3-e2e-bin.mjs serve --host 127.0.0.1 --port <free> --base-dir <tmp> --no-browser`；冷启动迁移期回 503 `starting`，轮询到 HTTP 就绪（≤90s）。
- token：真实 CLI 子进程 `node --experimental-transform-types apps/server/src/bin.ts auth session issue --base-dir <tmp> --scope <scope> --token-only` 签发，与服务共享同一临时 base-dir 的会话库。
- 断言（同一真进程、一轮真实请求）：
  - 无认证 `POST /ext/rpc` `worktree.list` → HTTP 401，错误码 `unauthenticated`。
  - 只读 token（`orchestration:read`）调写方法 `worktree.create` → HTTP 403，错误码 `insufficient_scope`。
  - 读+操作 token（`orchestration:read` + `orchestration:operate`）调 `worktree.list` → HTTP 200，`ok:true`，`result.worktrees` 为数组（list 要求 read scope，故 200 会话同时带 read 与 operate）。
- 清理：结束 SIGTERM 杀掉自身拉起的子进程，删除临时 base-dir、worktree 临时目录与 `dist/t3-e2e-bin.mjs`；显式 `--base-dir` 未在 `$HOME/.t3` 留下新条目。
- 命令与结果：`node_modules/.bin/vp test run tests/e2e/ext-rpc-http.e2e.test.ts` → `Test Files 1 passed (1)`、`Tests 1 passed (1)`，退出码 `0`。

## 豁免五栏（未由外部入口驱动 / 不可无替身触发）

| 功能点 / 分支                                                    | 理由                                                                                                                                            | 影响面                                                        | 待批准者   | 日期       |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------- | ---------- |
| 受保护 worktree 不被自动清理                                     | 清理谓词在核心 `storageCleanup` 内由服务内部定时/触发调用，ext CLI 与 RPC 均不暴露「触发清理」入口；无法从外部子进程驱动该路径                  | 仅该功能点的 L4 端到端；现有 L3 服务/谓词证据保留             | 独立验收官 | 2026-12-20 |
| `server.ts:189` `isServerAuthInternalError` 500→`internal_error` | 真环境触发须让认证边界抛出内部错误；不替换 auth 边界实现无法构造，按「不 mock 自身代码」未替身                                                  | 该错误映射分支；service 侧未预期异常 500 信封已由既有用例覆盖 | 独立验收官 | 2026-12-20 |
| `server.ts:197` 兜底 `Effect.catch` 500→`internal_error`         | 同上，兜底分支只在认证链抛非预期错误时进入，无替身不可触发                                                                                      | 该兜底分支；其余 500 信封路径已覆盖                           | 独立验收官 | 2026-12-20 |
| `cli.ts:67` `baseDirIsExplicit` 恒 false 变异                    | 该标志仅在 `devUrl !== undefined` 时切换 `dev`/`userdata` 子目录（`config.ts:153-156`）；ext CLI 不传 devUrl，两种取值在 ext 路径下无可观测差异 | ext CLI 路径；带 devUrl 的服务端路径不在本批                  | 独立验收官 | 2026-12-20 |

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

## 环境限制与提交现状

- vm 无 TypeScript 原生 binary，effect-tsgo 类型诊断未跑；类型检查需在装齐依赖的环境补做。
- 基线 `FETCH_HEAD=834a842fab`（round6 已推 fork/main）。vm 工作区相对该基线的本轮增量补丁见
  `.anvil/changes/worktree-entity/evidence/worktree-entity-round7.patch`（仅含本批测试断言与证据同步，不含源码与规格回退）。
- 提交闸：vm 预提交闸（lint-staged → `effect-tsgo vp lint`）解析不到 linux tsgo 平台包与原生 TypeScript，未用 `--no-verify` 绕过；需在装齐依赖的环境复跑回归后提交，提交时保证测试文件与最后代码改动同提交或更晚（新鲜度闸 B2）。
- 本卡实现者自证绿，不等于独立验收通过；验收需独立子 Agent 复核。

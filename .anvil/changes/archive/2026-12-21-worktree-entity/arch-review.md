---
updated: 2026-12-20
---

# worktree-entity · 架构审查

- 审查者：独立架构审查子 Agent（只读，未参与本节点）
- 审查轮次：第 1 轮打回（blocking 7）→ 第 2 轮打回（R1/R2）→ 第 3 轮打回（R3）→ 第 4 轮复核 **PASS**
- 最终结论：**PASS**
- 最终 blocking：**0**

**架构级别:** 架构
**审查者:** 独立架构审查子 Agent（只读，未参与本节点）
**结论:** PASS
**blocking:** 0

> 更正记录：本文件最初提前写入 PASS 属误判（当时误把审查进行中的摘要当结论）；独立审查实际第 1 轮打回 7 项 blocking。已据此重写 proposal / delta 并完成 3 轮修订，最终独立复核确认全部清零。

## 发现与闭环

- 第 1 轮 7 项 blocking 均已闭环：B1 RPC scope 授权（`orchestration:read` / `orchestration:operate`、403 `insufficient_scope`）；B2 `stateDir` 归属 `core-config` 并去掉 CLI 硬编码；B3 业务规则唯一 owner 归 `worktree-service`，`ext-store` 删除业务导出仅留低层 CRUD；B4 路径规范化唯一 owner 归 `worktree-service`；B5 补全 `updateWorktree`、service API、RPC 参数 / 结果 / 错误码全集；B6 delta 补「改 · 做什么边界」「改 · 不变量核心改动范围」逐字引旧句；B7 核心 `server.ts` 改为 import + 注册两行，核心预算 4 文件 / ≥35 行（≤5 / ≤200）。
- 第 2 轮补强：明确 `ext-store` 旧业务函数全部删除并改低层名；新增 service 每操作 `openExtStore` / `try-finally close` 连接生命周期；`ext-host` `Layer.provide(ServerHttp.layerApiBodyLimit)` 复用 1 MiB 上限（超限 413）；delta 增「扩展 RPC 共享面守卫」。
- 第 3 轮补强：R1 `stateDir` 删除 `theme.ts` 复用与活动 server 探测，`core-config.deriveServerPaths` 为唯一规则（`theme.ts` / `config.ts` 不 import、不修改、不进写域）；R2 `ext-host` 负责信封 / `params` 结构与必填字段类型校验（400 不进 service），service 负责域校验。
- 第 4 轮补强：R3 固定 RPC 校验顺序——① `layerApiBodyLimit` 413（唯一不走统一信封的例外）→ ② 认证 401 → ③ 坏 JSON / body 非对象 / method 缺失或非字符串 400 `invalid_request` → ④ method 字符串但未知 404 `unknown_method` → ⑤ scope 403 `insufficient_scope` → ⑥ 已知方法 params 结构 / 必填 / 类型错 400（不进 service）→ ⑦ service 域校验 400 / `worktree_not_found` 404 / `internal_error` 500。
- live `design.md` 未改（规则 10）；本批临时真源优先级：`proposal.md` 契约段 + `specs/worktree.md` delta + 本声明表。i7-archive 回填 4 项：① `ext-store` 低层接口与新 `updateWorktree`；② `ext-cli` 依赖改 `worktree-service` + `core-config`；③ 新增 `worktree-service` / `ext-host` 模块行与写域；④ `/ext/rpc` 契约、scope、校验顺序与错误码全集；并登记 `fork/core-touches.md`。
- 共享面：`ext.sqlite` 与 `protected-worktrees.txt` 唯一写方 `ext-store`；核心清理只读清单（`storageCleanup.ts:1449-1457,1806`），回归测试 `storageCleanup.test.ts:3931`；`binCli.ts:275-277` 不变；`server.ts:991-1022` 只加 import 与注册两行；`API_MAX_BODY_BYTES`（`http.ts:466`）经 `layerApiBodyLimit` 复用。

## 声明表

### A 主轴与步骤

1. owner 执行 `t3 ext worktree add`：`ext-cli` 解析 `--base-dir` / 参数 → `worktree-service.createWorktree`（展开 `~`、resolve、存在时 realpath、normalize、幂等、默认 label）→ `ext-store.insertWorktreeRecord` → `ext_worktree` 行。
2. owner 执行 `show` / `set`：`ext-cli` → `worktree-service`（路径规范化、域校验、null 清空语义）→ `ext-store` 查询 / `updateWorktree`，返回 `WorktreeRecord`。
3. owner 执行 `protect / unprotect / rm`：`worktree-service` → `ext-store.updateWorktreeProtection` / `deleteWorktreeRecord` 并重写派生清单；清单派生公式归 store，业务决定归 service。
4. 核心清理轮询：`storageCleanup` 读清单为集合 → 候选路径命中则 `keep("protected")`，否则走上游既有清理规则。
5. 客户端调用 `POST /ext/rpc`：`layerApiBodyLimit` 413 → `ext-host` 认证 401 → JSON/信封 400 → method 未知 404 → scope 403 → params 结构 400 → `worktree-service` → 统一 `{ ok, result }` / `{ ok, error }` 信封（service 域错误映射 400 / 404，未预期 500）。
6. `stateDir`：server 侧 `ext-host` 读注入的 `ServerConfig.stateDir`；CLI 侧 `ext-cli` 调 `core-config.deriveServerPaths(baseDir, undefined, { baseDirIsExplicit })`，无第二推导 owner。

### B owner 固定标题与重叠检查记录

| owner                | Decides                                                                       | Holds or writes                         | Creates               | Starts   | Publishes to                         | Used by                                       | Does not own                                     |
| -------------------- | ----------------------------------------------------------------------------- | --------------------------------------- | --------------------- | -------- | ------------------------------------ | --------------------------------------------- | ------------------------------------------------ |
| `worktree`           | 实体字段、id 格式、纯 `normalizeWorktreePath`                                 | 无                                      | id / 纯归一结果       | 无       | 无                                   | `worktree-service` · `ext-store`              | IO、realpath、业务幂等                           |
| `worktree-service`   | 路径规范化、域校验、幂等、默认 label、not-found、typed error、连接生命周期    | 无长连接（每操作 open/close）           | 规范化路径 / 业务结果 | 无       | 无                                   | `ext-cli` · `ext-host`                        | SQL schema、清单派生格式、HTTP、CLI 输出         |
| `ext-store`          | 表结构与低层 CRUD、清单派生公式                                               | `ext.sqlite`、`protected-worktrees.txt` | 表行 / 派生清单       | 无       | `protected-worktrees.txt`            | `worktree-service`；核心清理只读文件          | 业务校验、幂等、默认 label、not-found 错误、HTTP |
| `ext-cli`            | CLI flag 解析、`--base-dir` / `T3CODE_HOME` 选择、文本 / JSON 输出            | 无                                      | 无                    | 无       | CLI stdout / exit                    | owner · 脚本                                  | 业务规则、SQL、stateDir 推导、realpath           |
| `ext-host`           | `/ext/rpc` 信封 / params 结构校验、认证与 scope 调用、method 分发、错误码映射 | 无                                      | `extRpcRouteLayer`    | 无       | 核心 `HttpRouter`                    | `server.ts` · 客户端                          | 域规则、持久化、stateDir 推导、认证实现          |
| `core-auth`          | 凭据校验与 scope 语义                                                         | session / scopes                        | session               | 无       | authenticated principal              | 全部 HTTP 路由含 `ext-host`                   | worktree 业务规则                                |
| `core-config`        | `deriveServerPaths` 的 stateDir 推导                                          | 派生路径                                | `ServerConfig`        | 无       | `ServerConfig` / `deriveServerPaths` | server、`ext-host`、`ext-cli`、storageCleanup | ext 子目录（`extPaths`）                         |
| `core-cleanup`       | 清理谓词与 `keep("protected")`                                                | 只读清单                                | 无                    | 清理轮询 | 清理结果条目                         | 核心清理服务                                  | 清单内容、保护位真源                             |
| `core-cli-registry`  | `ext` 懒加载注册项                                                            | `binCli.ts` 注册表                      | 无                    | 无       | `t3 ext` 入口                        | CLI 根命令                                    | ext 子命令树、业务规则                           |
| `core-http-registry` | HTTP 路由层组合与顺序                                                         | `server.ts` layer 列表                  | 路由组合              | 无       | `HttpRouter.serve`                   | server 启动                                   | 具体路由实现、业务规则                           |

**重叠检查记录**：业务规则（幂等 / 默认 label / not-found / 校验）仅 `worktree-service` 决定，`ext-store` 只留持久化与清单派生公式并对旧业务导出改名删除；路径规范化仅 service 做（CLI / RPC 都传原始路径，store 只按已规范化路径匹配）；stateDir 仅 `core-config` 推导（CLI 不硬编码、不探测活动 server，ext-host 只用注入 `ServerConfig.stateDir`）；认证 / scope 语义归 `core-auth`，`ext-host` 只调用并映射错误码；RPC 信封 / params 结构校验归 `ext-host`，域校验归 service；保护位业务决定归 service，清单格式 / 写文件归 store，核心 `core-cleanup` 只读；CLI 输出归 `ext-cli`；HTTP 层组合归 `core-http-registry`，路由实现归 `ext-host`。逐列核对无重叠，R1–R3 已清零。

### D 计划依赖图

```
worktree ──► ext-store ──► worktree-service ──► ext-cli ──► core-cli-registry
worktree ─────────────────────▲                    │
                                                    └──► core-config (deriveServerPaths)
worktree-service ──► ext-host ──► core-auth (authenticateHttpRequest + scope)
                         │       └► core-config (ServerConfig.stateDir 注入)
                         │       └► ServerHttp.layerApiBodyLimit（1 MiB）
                         └──────────► core-http-registry (server.ts import + 注册两行)
ext-store ──► protected-worktrees.txt ──► core-cleanup（只读，禁止反向 import 扩展）
```

### 删除项与替代

- 删除 `apps/server/src/ext/cli.ts:13-20` 直接导入 store 与 `withStore` 直调 → 替代为 `ext-cli` → `worktree-service`。
- 删除 `apps/server/src/ext/cli.ts:55-62` 的 `canonicalIfExists`（realpath 规则）与 `stateDirOf` 硬编码 → 移入 `worktree-service` / 改用 `core-config.deriveServerPaths`。
- 删除 `packages/ext/src/store/sqlite.ts` 旧业务导出 `addWorktree` / `setWorktreeProtected` / `removeWorktree` → 替代为低层 `insertWorktreeRecord` / `updateWorktreeProtection` / `deleteWorktreeRecord`，新增 `updateWorktree`。
- 删除零调用 `readProtectedManifest`（全仓仅定义处）→ 避免第二套清单读法；核心清理仍读清单文件。
- 不改 live `design.md`（规则 10），i7-archive 按上文 4 项回填；不改核心 `storageCleanup.ts`、`statev2.sqlite` schema / 迁移、`config.ts` / `auth/*` 实现与 `binCli.ts` 既有注册。

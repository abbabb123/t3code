---
updated: 2026-12-21
---

# worktree 域 · 设计

## 模块边界

**模块级写域 glob 的唯一出处。** 第 6 列写模块独有边界；域级不变量在 `spec.md`，两处不重复。

| 模块                 | 职责                                                                                                                                                             | 对外接口                                                                                                                                                                                                          | 写域 glob                                                                      | 依赖方向                                                                    | 不变量                                                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `worktree`           | worktree 实体类型、路径规范化与 id 生成                                                                                                                          | `WorktreeRecord` · `NewWorktreeInput` · `normalizeWorktreePath` · `newWorktreeId`                                                                                                                                 | `packages/ext/src/domain/worktree.ts`                                          | 无（纯类型 / 纯函数）                                                       | 不碰 IO、不引用核心；空路径抛错，尾斜杠归一                                                                                                      |
| `worktree-service`   | worktree 业务唯一入口：路径展开 / resolve / 存在时 realpath / normalize、幂等、默认 label、not-found typed error、可空字段校验；每次调用独立 open + close 独立库 | `listWorktrees` · `getWorktree` · `createWorktree` · `updateWorktree` · `setWorktreeProtected` · `removeWorktree` · `WorktreeNotFoundError` · `WorktreeValidationError` · `CreateWorktreeInput` · `WorktreePatch` | `packages/ext/src/service/worktree.ts`                                         | `worktree` + `ext-store`                                                    | 不把 `ExtStore` 句柄泄给调用方；幂等 / 默认 label / not-found / 可空字段校验只在此层；store 不导出同名业务函数                                   |
| `ext-store`          | 扩展独立库连接、schema、worktree 低层持久化与保护清单派生重写                                                                                                    | `extPaths` · `openExtStore` · `listWorktrees` · `getWorktree` · `insertWorktreeRecord` · `updateWorktree` · `updateWorktreeProtection` · `deleteWorktreeRecord`                                                   | `packages/ext/src/store/sqlite.ts`                                             | `worktree` + Node 内置模块                                                  | 只有它写 `ext.sqlite` 与 `protected-worktrees.txt`；清单由 `protected=1` 派生；不做幂等 / 默认 label / not-found / 可空字段校验（归 service）    |
| `ext-cli`            | `t3 ext worktree` 子命令树薄接线，解析参数与输出文本 / JSON；经 service 调业务，stateDir 经 `core-config.deriveServerPaths` 推导                                 | `extCommand`                                                                                                                                                                                                      | `apps/server/src/ext/cli.ts`                                                   | `worktree-service` + `effect/cli` + 核心 `config` / `os-jank`               | 不写 SQL、不承载业务规则；`--base-dir` 显式覆盖缺省，stateDir 由 `deriveServerPaths` 推导（`<baseDir>/userdata`）；复用 `os-jank.resolveBaseDir` |
| `ext-host`           | 扩展 RPC 单端点 `POST /ext/rpc`：认证、按方法 scope 授权、`params` 结构 / 类型校验、方法分发与错误映射                                                           | `extRpcRouteLayer`                                                                                                                                                                                                | `apps/server/src/ext/server.ts`                                                | `worktree-service` + 核心 `EnvironmentAuth` / `ServerHttp` / `ServerConfig` | 不直读写 store；只使用注入的 `ServerConfig.stateDir`；按固定顺序处理；请求体 1 MiB 上限走 `ServerHttp.layerApiBodyLimit`                         |
| `core-cleanup`       | 核心自动清理谓词的保护位判断与回归测试                                                                                                                           | 清理服务 `make` 内保护判断；测试 “keeps a worktree listed in the extension protection manifest”                                                                                                                   | `apps/server/src/storageCleanup.ts` · `apps/server/src/storageCleanup.test.ts` | 只读 `<stateDir>/ext/protected-worktrees.txt`                               | 仅插入 keep 判断；清单缺失当作空；判断放内层 `Effect.gen`                                                                                        |
| `core-cli-registry`  | 核心 CLI 注册 `ext` 懒加载入口                                                                                                                                   | `binCli` 子命令表新增 `ext` 项                                                                                                                                                                                    | `apps/server/src/binCli.ts`                                                    | 懒加载 `ext-cli`                                                            | 只增注册行，不改现有命令流程                                                                                                                     |
| `core-http-registry` | 核心 HTTP 路由挂载扩展 RPC 层                                                                                                                                    | `ExtRpc.extRpcRouteLayer` 挂载点                                                                                                                                                                                  | `apps/server/src/server.ts`                                                    | `ext-host`                                                                  | 仅 import 一行与 `layerMakeRoutes` 注册一行；核心 diff 不出现 worktree 业务规则                                                                  |

## 数据 / 接口契约

### `WorktreeRecord` / `NewWorktreeInput`

- `WorktreeRecord`：`id: string`（`wt_<8 位十六进制>`）· `path: string`（规范化唯一路径）· `label: string` · `projectId: string | null` · `parentId: string | null` · `owner: string | null` · `protected: boolean` · `createdAt: string`（ISO 时间）。
- `NewWorktreeInput`：`path: string` 必填；`label?` · `projectId?` · `parentId?` · `owner?` · `id?` · `now?` 可选。
- `normalizeWorktreePath(input)`：trim 后拒绝空串；去掉末尾连续 `/`，结果为空时取 `/`。

### `worktree-service` 函数契约

- `listWorktrees(stateDir)`：按 `createdAt, path` 顺序返回全部记录。
- `getWorktree(stateDir, rawPath)`：归一路径后等值匹配；未登记抛 `WorktreeNotFoundError`（message `worktree not found: <path>`）。
- `createWorktree(stateDir, input)`：归一路径；已存在直接返回既有记录（幂等）；新记录 `label` 缺省取路径末段，空串 label 抛 `WorktreeValidationError`；`projectId` / `parentId` / `owner` 缺省 null，`protected=false`。
- `updateWorktree(stateDir, rawPath, patch)`：归一路径；未登记抛 not-found；空串 label 拒绝；只写传入字段，可空字段传 null 清空。
- `setWorktreeProtected(stateDir, rawPath, protectedFlag)`：归一路径；未登记抛 not-found；更新后由 store 重写派生清单。
- `removeWorktree(stateDir, rawPath)`：归一路径；未登记抛 not-found；删记录后由 store 重写清单。
- 每次调用 `openExtStore` → use → `close`，不跨调用持有 store 句柄。

### `ext-store` 持久化与函数契约

- 数据库文件 `<stateDir>/ext/ext.sqlite`，WAL 模式；唯一表：

  | 列           | 类型 / 约束                  |
  | ------------ | ---------------------------- |
  | `id`         | `TEXT PRIMARY KEY`           |
  | `path`       | `TEXT NOT NULL UNIQUE`       |
  | `label`      | `TEXT NOT NULL`              |
  | `project_id` | `TEXT`                       |
  | `parent_id`  | `TEXT`                       |
  | `owner`      | `TEXT`                       |
  | `protected`  | `INTEGER NOT NULL DEFAULT 0` |
  | `created_at` | `TEXT NOT NULL`              |

- `insertWorktreeRecord(store, record)`：直接 INSERT 传入记录，不做幂等 / 默认值决策。
- `updateWorktree(store, path, patch)`：低层 UPDATE 只写传入字段；未命中返回 null；不做 label 校验 / 幂等 / 默认值（归 service）。
- `updateWorktreeProtection(store, path, protectedFlag)`：更新保护位并重写清单；返回是否命中记录。
- `deleteWorktreeRecord(store, path)`：删记录并重写清单；返回是否命中记录。

### 保护清单与核心清理契约

- 清单路径：`<stateDir>/ext/protected-worktrees.txt`；格式：每行一个受保护的规范化 worktree 路径，空清单写空文件。
- 核心清理：启动或每轮运行读清单为集合（读取失败按空集处理）；对候选 worktree 的规范化 key 命中时执行 `keep("protected")`，结果条目为 `outcome: "kept"`、`reason: "Protected"`，目录与记录都保留。
- 核心不写清单、不读 `ext.sqlite`；清单缺失或为空时清理行为与上游一致。

### CLI 命令面

- `t3 ext worktree add <path> [--base-dir <dir>] [--label <label>] [--project <id>] [--json]`
- `t3 ext worktree list [--base-dir <dir>] [--json]`
- `t3 ext worktree show <path> [--base-dir <dir>] [--json]`
- `t3 ext worktree set <path> [--base-dir <dir>] [--label <label>] [--project <id>] [--parent <id>] [--owner <id>] [--json]`
- `t3 ext worktree protect <path> [--base-dir <dir>] [--json]`
- `t3 ext worktree unprotect <path> [--base-dir <dir>] [--json]`
- `t3 ext worktree rm <path> [--base-dir <dir>] [--json]`
- `--base-dir` 缺省取 `~/.t3`（经 `os-jank.resolveBaseDir` 解析，`T3CODE_HOME` 可覆盖），状态目录固定 `<baseDir>/userdata`，由 `core-config.deriveServerPaths` 推导；CLI 不自行拼 stateDir。

### RPC 方法表（`POST /ext/rpc`）

| 方法               | scope                   | params                                                                              | service 调用 / 成功 result               |
| ------------------ | ----------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------- |
| `worktree.list`    | `orchestration:read`    | `{}`                                                                                | `listWorktrees` → `{ worktrees: [...] }` |
| `worktree.get`     | `orchestration:read`    | `path: string`                                                                      | `getWorktree` → 记录对象                 |
| `worktree.create`  | `orchestration:operate` | `path: string`；`label?: string`；`projectId?` / `parentId?` / `owner?: stringNull` | `createWorktree` → 新建记录              |
| `worktree.update`  | `orchestration:operate` | `path: string`；`label?: string`；`projectId?` / `parentId?` / `owner?: stringNull` | `updateWorktree` → 更新后记录            |
| `worktree.protect` | `orchestration:operate` | `path: string`；`protected: boolean`                                                | `setWorktreeProtected` → 更新后记录      |
| `worktree.remove`  | `orchestration:operate` | `path: string`                                                                      | `removeWorktree` → `{ removed: true }`   |

### 信封与错误码

- 成功：`200 { "ok": true, "result": <service 返回> }`。
- 错误：`{ "ok": false, "error": { "code": "...", "message": "..." } }`：

  | HTTP  | code                            | 触发                                                                                                            |
  | ----- | ------------------------------- | --------------------------------------------------------------------------------------------------------------- |
  | `401` | `unauthenticated`               | 认证凭证缺失或无效                                                                                              |
  | `403` | `insufficient_scope`            | 会话 scope 不含方法所需 scope                                                                                   |
  | `404` | `unknown_method`                | 方法不在方法表                                                                                                  |
  | `404` | `worktree_not_found`            | service 抛 `WorktreeNotFoundError`                                                                              |
  | `400` | `invalid_request`               | body 非对象 / method 缺失或非字符串 / params 非对象 / 字段类型或必填不符 / service 抛 `WorktreeValidationError` |
  | `413` | （middleware 例外，不要求信封） | 请求体超 1 MiB（`ServerHttp.layerApiBodyLimit`）                                                                |
  | `500` | `internal_error`                | 认证边界内部错误或未预期兜底                                                                                    |

### 固定处理顺序

`413` 请求体上限 middleware → `401` 认证 → `400` 信封 / method 缺失或非字符串 → `404` 未知 method → `403` scope → `400` params 结构 / 类型 → service 域校验（`404` not-found / `400` validation / `500` 兜底）。

### stateDir 唯一 owner 与保护清单数据流

- stateDir 推导规则只归核心 `core-config` 的 `deriveServerPaths`；`ext-host` 只用注入的 `ServerConfig.stateDir`；`ext-cli` 只解析 `--base-dir` / `T3CODE_HOME` 后调用 `deriveServerPaths`，不拼目录字面量、不探测活动 server。
- 保护位唯一真源是 `ext.sqlite` 的 `protected` 列；`protected-worktrees.txt` 是派生清单，只由 ext-store 在 `protect / unprotect / rm` 后重写；核心清理只读该清单、不回写。

## 关键流程

1. owner 执行 `t3 ext worktree add <path>`：`ext-cli` 解析 `--base-dir` 与路径，经 `worktree-service.createWorktree` 归一路径并写 `ext_worktree`（同路径幂等返回既有记录）；`ext-store` 落库。
2. owner 执行 `protect <path>`：service 调 `ext-store.updateWorktreeProtection` 置 `protected=1`，store 把所有 `protected=1` 的路径按行重写进 `protected-worktrees.txt`。
3. 核心清理轮询：`storageCleanup` 读取该清单为集合；对每个候选 worktree 在内层 `Effect.gen` 的 keep 链先比对，命中即返回 `keep("protected")`，跳过目录删除。
4. owner 执行 `unprotect` 或 `rm`：service 调 store 清保护位或删记录并重写清单；下一轮清理不再命中保护判断，按上游既有清理规则处理该目录。
5. 客户端经 `POST /ext/rpc` 调用方法：`ext-host` 按固定顺序完成认证 / scope / params 校验后分发到 `worktree-service`；成功回 `200 { ok: true, result }`，错误按上表映射信封。

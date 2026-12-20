---
updated: 2026-12-21
---

# worktree 域

## 做什么

把 worktree 做成扩展层的一等实体：独立登记 id、路径、显示名、所属项目、父子、归属与保护位；通过 `t3 ext worktree` 命令组增删改查；保护位经派生清单交给核心自动清理谓词，受保护的 worktree 不会被清理。**边界**：不替换核心 `thread.worktreePath`，thread 与 worktree 是引用关系；原型阶段只登记与标记，不执行 git worktree 建删（git 操作仍走核心/用户）；本批新增单端点扩展自有 RPC 入口 `POST /ext/rpc`，仅供已认证且有对应 scope 的本机客户端管理 worktree；其他 HTTP 入站口不做。

## 怎么验

| 功能点 | 验收标准 |
|---|---|
| 登记 worktree | 执行 `t3 ext worktree add <path> --base-dir <dir>` → 输出 `wt_* <path>`，`list --json` 的 `worktrees` 含该记录且 `label` 默认取路径末段 |
| 重复登记同一路径幂等 | 对同一路径再次 `add` → 返回同一 `id` 与记录，`list` 仍只有一条 |
| 列出 worktree | 空库执行 `list` → 输出 `no worktrees tracked`；有记录时按创建时间、路径排列 id、protected/normal、label、path；`--json` 返回 `{ worktrees: [...] }` |
| 设保护位并写入清单 | 对已登记路径执行 `protect <path>` → 记录 `protected: true`，`<stateDir>/ext/protected-worktrees.txt` 含该路径一行 |
| 取消保护位并移出清单 | 执行 `unprotect <path>` → 记录 `protected: false`，保护清单不再含该路径 |
| 删除登记记录 | 执行 `rm <path>` → 已登记输出 `removed`（`--json` 为 `{ removed: true }`），`list` 与保护清单均不再含它；未登记路径非零退出并输出 `worktree not found` |
| 受保护 worktree 不被自动清理 | 清单含某真实 worktree 路径时触发清理 → 该 worktree 条目 `outcome: kept`、`reason: Protected` 且目录仍存在；从清单移除后再清理 → 条目 `outcome: removed` |
| 扩展状态独立落库 | 用临时 `--base-dir` 执行任一 worktree 命令 → 生成 `<baseDir>/userdata/ext/ext.sqlite`，worktree 记录不写入核心 `statev2.sqlite` |
| 路径规范化与非法输入 | 带尾斜杠的现存路径执行 `add` / `protect` → 归一后命中同一记录；空路径报错 `worktree path must not be empty`；未登记路径执行 `protect` / `unprotect` 非零退出并输出 `worktree not found` |
| 查看 worktree 详情 | 按路径查看单个 worktree 的完整字段：执行 `t3 ext worktree show <path> --json` → 返回含 `id` / `path` / `label` / `projectId` / `parentId` / `owner` / `protected` / `createdAt` 的对象；未登记路径 → 非零退出并输出 `worktree not found` |
| 修改 worktree 归属与父子 | 更新已有 worktree 的 label / 项目 / 父子 / 归属；省略字段保持原值，可空字段传空串清空：执行 `t3 ext worktree set <path> --parent wt_x --owner bot_y` → `show --json` 的 `parentId` / `owner` 更新且其他字段不变；再执行 `set <path> --parent ""` → `parentId` 变为 null；`--label ""` 被拒绝且记录不变 |
| 扩展 RPC 管理 worktree | 客户端经扩展自有 RPC 路由调用 worktree 的 list / get / create / update / protect / remove；统一成功 / 错误信封与中文可读 message：已认证且带 `orchestration:operate` 的请求 `POST /ext/rpc` `{ "method": "worktree.create", "params": { "path": "<p>" } }` → `200 { "ok": true, "result": { "id": "wt_*", ... } }`，再以 `orchestration:read` 请求 `worktree.list` → `result` 含该记录；未认证 → `401` `unauthenticated`；已认证但缺 scope 调用 `worktree.create` → `403` `insufficient_scope`；未知方法 → `404` `unknown_method`；缺少 path 或坏 JSON → `400` `invalid_request`；未登记路径 `worktree.get` → `404` `worktree_not_found`；所有错误均为 `{ "ok": false, "error": { "code": "...", "message": "..." } }` |
| CLI 与 RPC 共享 stateDir 与路径规范化 | CLI 与运行中的 server 使用同一 stateDir 推导规则，并经同一 service 规范化路径：以显式 `--base-dir <tmp>` 启动 server（`ServerConfig.stateDir = <tmp>/userdata`）并执行 CLI `add <p>`，经 RPC `worktree.get` 读到同一记录且仅一条；带尾斜杠 / 相对形式的同一现存路径分别经 CLI 与 RPC 创建 → 只产生一条记录 |

## 写域

```
packages/ext/src/domain/worktree.ts
packages/ext/src/store/sqlite.ts
packages/ext/src/service/worktree.ts
apps/server/src/ext/cli.ts
apps/server/src/ext/server.ts
apps/server/src/server.ts
apps/server/src/storageCleanup.ts
apps/server/src/storageCleanup.test.ts
apps/server/src/binCli.ts
```

## 写域 · 测试

- `packages/ext/src/service/worktree.test.ts`
- `apps/server/src/ext/cli.test.ts`
- `apps/server/src/ext/server.test.ts`
- `apps/server/src/ext/ext-rpc.e2e.test.ts`
- `tests/e2e/*.e2e.test.ts` · `tests/helpers/*.ts`（fork 自建 L4 测试目录，上游 `v0.1.17` 无根 `tests/`，按决策 0006 豁免核心预算）

## 不变量

- worktree 元数据只存 `<stateDir>/ext/ext.sqlite`，不进核心 `statev2.sqlite` 与核心迁移链。
- 保护位唯一真源是 `ext.sqlite` 的 `protected` 列；`protected-worktrees.txt` 是派生清单，只由扩展在 `protect / unprotect / rm` 后重写，核心只读不回写。
- 保护清单缺失或为空时，核心清理行为与上游一致（等价于无保护）。
- 核心清理遇到清单内的 worktree 必须跳过并保留，不得删除其目录；保护判断必须位于内层 `Effect.gen` 的 keep 链。
- 同一规范化路径在 `ext_worktree` 中只有一条记录；`add` 对同一路径幂等。
- 核心改动只允许落在清理谓词、CLI 注册点与核心 HTTP 路由挂载点（`apps/server/src/server.ts` 仅新增 `extRpcRouteLayer` 的 import 一行和 `layerMakeRoutes` 注册一行）；核心 diff 不出现 worktree 业务规则与 bot / team 业务字样。机器判据在 `hooks/commit-msg` 提交闸、`fork/sync.sh` 核心改动预算检查（≤5 文件 / ≤200 行）与独立复核 / 批末复核。
- CLI 与 RPC 共用 service：CLI 与扩展 RPC 的所有 worktree 读写、路径规范化、业务校验、幂等与错误语义只在 `worktree-service` 一处决定；两入口不得绕过它直接调用 store，`ext-store` 只导出低层持久化（无同名业务函数、不决定幂等 / 默认 label / not-found / 可空字段校验）与保护清单派生。
- 扩展 RPC 共享面守卫：`POST /ext/rpc` 必须同时具备认证、按方法 scope 授权、`ext-host` 侧对已知方法的 `params` 结构与类型校验（失败 400，不进 service）以及请求体 1 MiB 上限（核心 `ServerHttp.layerApiBodyLimit`）；`ext-host` 只使用 `ServerConfig.stateDir`，不自行拼 stateDir。
- 核心路由单点注册：扩展 RPC 路由只在 `ext-host` 实现，核心 `server.ts` 只新增 `extRpcRouteLayer` 的 import 一行与 `layerMakeRoutes` 注册一行，核心 diff 不出现 worktree 业务规则。
- stateDir 唯一 owner：stateDir 推导规则只归核心 `core-config` 的 `deriveServerPaths`；`ext-host` 只用注入的 `ServerConfig.stateDir`，`ext-cli` 只解析 `--base-dir` / `T3CODE_HOME` 后调用 `deriveServerPaths`，不拼目录字面量、不探测活动 server。
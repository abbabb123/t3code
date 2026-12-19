---
updated: 2026-12-20
---

# worktree-entity · 架构审查

- 审查者：独立评审子 Agent（未参与本节点，只读）
- 结论: PASS
- blocking: 0

## 发现

- 未发现 blocking：漏的影响面、越界模块、未声明共享层 / 契约 / 依赖、红线落点与共享面调用方守卫均已核对。
- live `design.md` 写域与提案新增模块 / 契约存在偏差，但 proposal 第 4 段与 delta 已声明，按规则 10 留待 i7-archive 回填 `design.md`，不构成 blocking。
- 共享面：核心清理只读保护清单（`apps/server/src/storageCleanup.ts:1449-1456,1806`），写入方仅 `packages/ext/src/store/sqlite.ts`；`binCli` 注册表（`apps/server/src/binCli.ts:275-277`）不变；`server.ts:991` 的 `layerMakeRoutes` 只追加一行 `extRpcRouteLayer`；核心预算预计 4 文件 / ≈34 行，仍 ≤5 文件 / ≤200 行。
- 共享面调用方与守卫：核心保护位已有回归测试（`apps/server/src/storageCleanup.test.ts:3931`）；RPC 路由认证失败 401、未知方法 404、参数非法 400；CLI 与 RPC 同走 `worktree-service`，不直接读写 store。
- 依赖方向：`worktree` ← `ext-store` ← `worktree-service` ← `ext-cli` / `ext-host`；`core-cleanup` 只读派生清单，不依赖扩展代码。

## 声明表

### A 主轴与步骤

1. owner 执行 `t3 ext worktree add`：`ext-cli` 解析参数 → `worktree-service.createWorktree` → `ext-store.addWorktree` → `ext_worktree` 行。
2. owner 执行 `show` / `set`：`ext-cli` → `worktree-service` → `ext-store` 查询 / 局部更新，返回 `WorktreeRecord`。
3. owner 执行 `protect / unprotect / rm`：`worktree-service` → `ext-store` 更新保护位 / 删除记录并重写 `protected-worktrees.txt`。
4. 核心清理轮询：`storageCleanup` 读清单为集合 → 候选路径命中则 `keep("protected")`，否则走上游既有清理规则。
5. 客户端调用 `POST /ext/rpc`：`ext-host` 认证、解析 `method/params` → `worktree-service` → 统一 `{ ok, result }` / `{ ok, error }` 信封。

### B owner 固定标题与重叠检查记录

| owner | Decides | Holds or writes | Creates | Starts | Publishes to | Used by | Does not own |
|---|---|---|---|---|---|---|---|
| `worktree-service` | 业务校验、更新与幂等语义 | 不直接持有存储 | 无 | 无 | 无 | `ext-cli` · `ext-host` | SQL schema、清单格式、清理谓词 |
| `ext-store` | 表结构与清单派生格式 | `ext.sqlite` 与 `protected-worktrees.txt` | 表行与派生清单 | 无 | `protected-worktrees.txt` | `worktree-service` · 核心清理（只读） | 业务校验、HTTP 路由 |
| `ext-host` | RPC 方法表、认证与响应信封 | 无 | 无 | 路由注册 | `/ext/rpc` | `server.ts` · 客户端 | 业务规则、持久化 |
| `ext-cli` | CLI 参数解析与文本 / JSON 输出 | 无 | 无 | 无 | CLI 命令 | owner · 脚本 | 业务规则、SQL |
| `core-cleanup` | 受保护 worktree 是否跳过清理 | 无 | 无 | 清理轮询 | 清理结果条目 | 核心清理服务 | 清单内容、保护位真源 |
| `core-cli-registry` | `ext` 子命令注册项 | 无 | 无 | 无 | `t3 ext` 入口 | 全部 CLI 调用方 | CLI 子命令与业务规则 |

**重叠检查记录**：保护位真源归 `ext-store`（`protected` 列），核心 `core-cleanup` 只读派生清单做跳过判定，不存在第二决定者；清单格式由 `ext-store` 契约唯一决定，核心只读不写；RPC 信封归 `ext-host`，service 不感知 HTTP；CLI 输出归 `ext-cli`，service 不感知文本格式；表结构只归 `ext-store`。逐列核对无重叠。

### D 计划依赖图

```
worktree ──► ext-store ──► worktree-service ──► ext-cli ──► core-cli-registry
                                   │
                                   └──────────► ext-host ──► server.ts (/ext/rpc)
ext-store ──► protected-worktrees.txt ──► core-cleanup（只读）
```

### 删除项与替代

- 删除 `ext-cli` 直接导入 `ext-store` 的旧调用路径，替代为 `ext-cli` → `worktree-service`。
- 无删除表、无删除既有契约、无删除核心模块。
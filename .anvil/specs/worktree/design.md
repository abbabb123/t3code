---
updated: 2026-12-20
---

# worktree 域 · 设计

## 模块边界

**模块级写域 glob 的唯一出处。** 第 6 列写模块独有边界；域级不变量在 `spec.md`，两处不重复。

| 模块 | 职责 | 对外接口 | 写域 glob | 依赖方向 | 不变量 |
|---|---|---|---|---|---|
| `worktree` | worktree 实体类型、路径规范化与 id 生成 | `WorktreeRecord` · `NewWorktreeInput` · `normalizeWorktreePath` · `newWorktreeId` | `packages/ext/src/domain/worktree.ts` | 无（纯类型 / 纯函数） | 不碰 IO、不引用核心；空路径抛错，尾斜杠归一 |
| `ext-store` | 扩展独立库连接、schema、worktree 持久化与保护清单派生重写 | `extPaths` · `openExtStore` · `listWorktrees` · `getWorktree` · `addWorktree` · `setWorktreeProtected` · `removeWorktree` · `readProtectedManifest` | `packages/ext/src/store/sqlite.ts` | `worktree` + Node 内置模块 | 只有它写 `ext.sqlite` 与 `protected-worktrees.txt`；清单由 `protected=1` 派生 |
| `ext-cli` | `t3 ext worktree` 子命令树薄接线，解析参数与输出文本 / JSON | `extCommand` | `apps/server/src/ext/cli.ts` | `ext-store` + `effect/cli` | 不写 SQL、不承载业务规则；`--base-dir` 推导 `<baseDir>/userdata` |
| `core-cleanup` | 核心自动清理谓词的保护位判断与回归测试 | 清理服务 `make` 内保护判断；测试 “keeps a worktree listed in the extension protection manifest” | `apps/server/src/storageCleanup.ts` · `apps/server/src/storageCleanup.test.ts` | 只读 `<stateDir>/ext/protected-worktrees.txt` | 仅插入 keep 判断；清单缺失当作空；判断放内层 `Effect.gen` |
| `core-cli-registry` | 核心 CLI 注册 `ext` 懒加载入口 | `binCli` 子命令表新增 `ext` 项 | `apps/server/src/binCli.ts` | 懒加载 `ext-cli` | 只增注册行，不改现有命令流程 |

## 数据 / 接口契约

### `WorktreeRecord` / `NewWorktreeInput`

- `WorktreeRecord`：`id: string`（`wt_<8 位十六进制>`）· `path: string`（规范化唯一路径）· `label: string` · `projectId: string | null` · `parentId: string | null` · `owner: string | null` · `protected: boolean` · `createdAt: string`（ISO 时间）。
- `NewWorktreeInput`：`path: string` 必填；`label?` · `projectId?` · `parentId?` · `owner?` · `id?` · `now?` 可选。
- `normalizeWorktreePath(input)`：trim 后拒绝空串；去掉末尾连续 `/`，结果为空时取 `/`。

### `ext-store` 持久化与函数契约

- 数据库文件 `<stateDir>/ext/ext.sqlite`，WAL 模式；唯一表：

  | 列 | 类型 / 约束 |
  |---|---|
  | `id` | `TEXT PRIMARY KEY` |
  | `path` | `TEXT NOT NULL UNIQUE` |
  | `label` | `TEXT NOT NULL` |
  | `project_id` | `TEXT` |
  | `parent_id` | `TEXT` |
  | `owner` | `TEXT` |
  | `protected` | `INTEGER NOT NULL DEFAULT 0` |
  | `created_at` | `TEXT NOT NULL` |

- `addWorktree`：对已存在路径直接返回既有记录（幂等）；新记录的 `label` 默认取路径末段，缺失时取完整路径。
- `setWorktreeProtected`：路径未登记时抛 `worktree not found in ext.sqlite: <path>`；更新后重写派生清单。
- `removeWorktree`：删除记录后重写派生清单，返回是否删到行。
- `readProtectedManifest`：文件不存在或读失败返回空列表；否则逐行 trim 并过滤空行。

### 保护清单与核心清理契约

- 清单路径：`<stateDir>/ext/protected-worktrees.txt`；格式：每行一个受保护的规范化 worktree 路径，空清单写空文件。
- 核心清理：启动或每轮运行读清单为集合（读取失败按空集处理）；对候选 worktree 的规范化 key 命中时执行 `keep("protected")`，结果条目为 `outcome: "kept"`、`reason: "Protected"`，目录与记录都保留。
- 核心不写清单、不读 `ext.sqlite`；清单缺失或为空时清理行为与上游一致。

### CLI 命令面

- `t3 ext worktree add <path> [--base-dir <dir>] [--label <label>] [--project <id>] [--json]`
- `t3 ext worktree list [--base-dir <dir>] [--json]`
- `t3 ext worktree protect <path> [--base-dir <dir>] [--json]`
- `t3 ext worktree unprotect <path> [--base-dir <dir>] [--json]`
- `t3 ext worktree rm <path> [--base-dir <dir>] [--json]`
- `--base-dir` 缺省取 `~/.t3`，状态目录固定 `<baseDir>/userdata`；`add / protect / unprotect / rm` 对已存在的路径先做 `realpath`。

## 关键流程

1. owner 执行 `t3 ext worktree add <path>`：`ext-cli` 解析 `--base-dir` 与路径，调用 `ext-store.addWorktree`；`ext-store` 规范化路径后写入 `ext_worktree`（同路径幂等返回）。
2. owner 执行 `protect <path>`：`ext-store` 将 `protected` 置 1，并把所有 `protected=1` 的路径按行重写进 `protected-worktrees.txt`。
3. 核心清理轮询：`storageCleanup` 读取该清单为集合；对每个候选 worktree 在内层 `Effect.gen` 的 keep 链先比对，命中即返回 `keep("protected")`，跳过目录删除。
4. owner 执行 `unprotect` 或 `rm`：`ext-store` 清保护位或删记录并重写清单；下一轮清理不再命中保护判断，按上游既有清理规则处理该目录。
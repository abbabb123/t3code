---
updated: 2026-12-20
---

# worktree 域

## 做什么

把 worktree 做成扩展层的一等实体：独立登记 id、路径、显示名、所属项目、父子、归属与保护位；通过 `t3 ext worktree` 命令组增删改查；保护位经派生清单交给核心自动清理谓词，受保护的 worktree 不会被清理。**边界**：不替换核心 `thread.worktreePath`，thread 与 worktree 是引用关系；原型阶段只登记与标记，不执行 git worktree 建删（git 操作仍走核心/用户）；扩展自有 RPC 入口留给 P1 后续垂直切片。

## 怎么验

| 功能点 | 验收标准 |
|---|---|
| 登记 worktree | 执行 `t3 ext worktree add <path> --base-dir <dir>` → 输出 `wt_* <path>`，`list --json` 的 `worktrees` 含该记录且 `label` 默认取路径末段 |
| 重复登记同一路径幂等 | 对同一路径再次 `add` → 返回同一 `id` 与记录，`list` 仍只有一条 |
| 列出 worktree | 空库执行 `list` → 输出 `no worktrees tracked`；有记录时按创建时间、路径排列 id、protected/normal、label、path；`--json` 返回 `{ worktrees: [...] }` |
| 设保护位并写入清单 | 对已登记路径执行 `protect <path>` → 记录 `protected: true`，`<stateDir>/ext/protected-worktrees.txt` 含该路径一行 |
| 取消保护位并移出清单 | 执行 `unprotect <path>` → 记录 `protected: false`，保护清单不再含该路径 |
| 删除登记记录 | 执行 `rm <path>` → 输出 `removed`（`--json` 为 `{ removed: true }`），`list` 与保护清单均不再含它；未登记路径输出 `not found` |
| 受保护 worktree 不被自动清理 | 清单含某真实 worktree 路径时触发清理 → 该 worktree 条目 `outcome: kept`、`reason: Protected` 且目录仍存在；从清单移除后再清理 → 条目 `outcome: removed` |
| 扩展状态独立落库 | 用临时 `--base-dir` 执行任一 worktree 命令 → 生成 `<baseDir>/userdata/ext/ext.sqlite`，worktree 记录不写入核心 `statev2.sqlite` |
| 路径规范化与非法输入 | 带尾斜杠的现存路径执行 `add` / `protect` → 归一后命中同一记录；空路径报错 `worktree path must not be empty`；未登记路径执行 `protect` 报错 `worktree not found in ext.sqlite` |

## 写域

```
packages/ext/src/domain/worktree.ts
packages/ext/src/store/sqlite.ts
apps/server/src/ext/cli.ts
apps/server/src/storageCleanup.ts
apps/server/src/storageCleanup.test.ts
apps/server/src/binCli.ts
```

## 不变量

- worktree 元数据只存 `<stateDir>/ext/ext.sqlite`，不进核心 `statev2.sqlite` 与核心迁移链。
- 保护位唯一真源是 `ext.sqlite` 的 `protected` 列；`protected-worktrees.txt` 是派生清单，只由扩展在 `protect / unprotect / rm` 后重写，核心只读不回写。
- 保护清单缺失或为空时，核心清理行为与上游一致（等价于无保护）。
- 核心清理遇到清单内的 worktree 必须跳过并保留，不得删除其目录；保护判断必须位于内层 `Effect.gen` 的 keep 链。
- 同一规范化路径在 `ext_worktree` 中只有一条记录；`add` 对同一路径幂等。
- 核心改动只允许落在清理谓词与 CLI 注册点，核心 diff 不出现 bot / team 业务字样。
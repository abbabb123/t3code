# fork/ — 与上游无关的工程资料

| 文件 | 用途 |
|---|---|
| `core-touches.md` | 核心触点清单：动了上游文件必须先登记；预算由 `sync.sh` 自动查 |
| `sync.sh` | 跟随上游：拉标签 → 把 `fork/main` rebase 到最新 stable tag → `range-diff` 体检 → 预算检查（`--push` 推送） |

## 分支模型

- `main`：上游镜像，只 `merge --ff-only upstream/main`，永不提交
- `fork/main`：全部自家改动，始终 rebase 在官方 stable tag 上
- 功能分支：从 `fork/main` 切出，各自 rebase 回 `fork/main`

## 规矩速查

- cwd 永远是仓库根（或任务自己的 worktree 根），不进包内
- 上游规矩：根 `AGENTS.md` + `docs/internals/`（改哪块先读哪篇）
- 扩展包规矩：`packages/ext/AGENTS.md`
- 流程：anvil-six，资产在 `.anvil/`；计划不进 `docs/`，上游 PR 不带 `.anvil` 与 `[变更名]`
- 提交：Conventional Commits；改动 `packages/ext/**`、`apps/*/src/ext/**` 的提交带 `[变更名]`
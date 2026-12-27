# fork/ — 与上游无关的工程资料

| 文件              | 用途                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------- |
| `core-touches.md` | 核心触点清单：动了上游文件必须先登记；预算由 `sync.sh` 自动查                                              |
| `sync.sh`         | 跟随上游：拉标签 → 把 `fork/main` rebase 到最新 stable tag → `range-diff` 体检 → 预算检查（`--push` 推送） |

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

## 云主机纪律

- 云主机沙箱不长期保留：改完立即本地提交，不攒批
- 云主机没有 GitHub 凭据：在云主机提交后导出补丁（`git format-patch`），带回 mini `git am` 后由 mini 推送 `origin fork/main`
- 云主机 `.git/hooks` 未装提交闸：提交信息仍按标签与格式自守；lint / 类型检查跑不通时如实记入 `overview.md` 第 5 章「待验」
- 不同机器的仓库以 `origin/fork/main` 为准，改前先 `git fetch`

## 开发规范索引

- 扩展包规则、依赖方向、测试命令、提交标签与核心改动预算：`packages/ext/AGENTS.md`
- 上游代码规矩：根 `AGENTS.md` + `docs/internals/`（不修改上游根 `AGENTS.md`）
- 设计系统基线：根 `DESIGN.md`；硬决策：`.anvil/decisions/`
- 流程产物：`overview.md` 第 1–10 章（阶段一）、`.anvil/specs/` 与 `.anvil/changes/`（阶段二起）

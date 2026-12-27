# 02: CLI set 修改归属与父子

**Domain:** worktree

> 读 `.anvil/specs/worktree/spec.md`、本批 `proposal.md` 契约段与 `specs/worktree.md` delta。

**涉及界面:** 否

**改动模块:** `worktree-service`、`ext-store`、`ext-cli`

**共享层影响:** 只改扩展层 `worktree-service` / `ext-store` / `ext-cli` 的既有路径与契约，不新增核心共享面。负向验收：`set` 省略字段不改、空 label 不改库、未登记路径不写库；CLI 仍不直接调用 store。

**What to build:** 在 `worktree-service` 实现 `updateWorktree(stateDir, rawPath, patch)`（缺失抛 `WorktreeNotFoundError`、省略保持原值、可空字段 `null` 清空、`label` 空串抛 `WorktreeValidationError`），本卡负责在 `ext-store` 新增低层 `updateWorktree`（只做 UPDATE，不涉及卡 01 的 add/protect/remove 低层函数），新增 `t3 ext worktree set <path>` 支持 `--label` / `--project` / `--parent` / `--owner`（空串清空可空字段），跑通「修改 worktree 归属与父子」。复用既有 `WorktreeRecord` 与 `effect/cli` 命令树，不新建重复更新服务。

**验收证据承诺:** `packages/ext/src/service/worktree.test.ts`、`apps/server/src/ext/cli.test.ts`

**Blocked by:** 01

**Status:** done

- 已对齐：目标 User Story #1 · spec 功能点「修改 worktree 归属与父子」
- [x] 先写红 → 实现 → 转绿：`packages/ext/src/service/worktree.test.ts` 覆盖 set 后 `parentId` / `owner` 更新且其他字段不变、`--parent ""` 清空为 null、省略字段保持、`--label ""` 抛 `WorktreeValidationError` 且库中记录不变、未登记路径抛 `WorktreeNotFoundError`；贴命令、输出末段与退出码。
- [x] `apps/server/src/ext/cli.test.ts`：`t3 ext worktree set <p> --parent wt_x --owner bot_y --base-dir <tmp>` 后 `show --json` 反映新值；`set <p> --label "新名" --project proj_1` 成功更新 `label` / `projectId` 且其他字段不变；`--project ""` 后 `projectId` 为 null；`--parent ""` 后 `parentId` 为 null；`--owner ""` 后 `owner` 为 null；`--label ""` 非零退出且 `show` 记录不变。
- [x] 否定断言：`ext-store.updateWorktree` 不做空 label 校验/幂等/默认值决策，这些规则只由 `worktree-service` 抛出；CLI 无 store 直连。
- [x] 不变量/红线验收：`git diff` 核对 `packages/ext/src/domain/worktree.ts` 实体字段语义未改、`ext_worktree` schema 列与约束未改。

证据（串行真实临时 stateDir，未 mock 自身代码；命令在仓库根 `~/ai/t3code` 执行）：

- `node_modules/.bin/vp test run packages/ext/src/service/worktree.test.ts` → 退出码 `0`，末段 `Tests  21 passed (21)`（含 set 更新 / null 清空 / 省略保持 / 空 label 拒绝用例）。
- `node_modules/.bin/vp test run apps/server/src/ext/cli.test.ts` → 退出码 `0`，末段 `Tests  16 passed (16)`（含 `set` 父子 / 归属 / 空串清空与 `--label ""` 拒绝用例）。

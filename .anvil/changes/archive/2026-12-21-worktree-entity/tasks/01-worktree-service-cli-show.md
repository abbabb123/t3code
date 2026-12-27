# 01: worktree-service 与 CLI show

**Domain:** worktree

> 读 `.anvil/specs/worktree/spec.md`、本批 `proposal.md` 契约段与 `specs/worktree.md` delta。

**涉及界面:** 否

**改动模块:** `worktree-service`、`ext-store`、`ext-cli`

**共享层影响:** `ext-store` 导出面从业务函数改为低层持久化（旧调用方只有 `ext-cli`，本卡内迁移）；只读复用 `core-config.deriveServerPaths`，不修改 core-config。负向验收：`apps/server/src/ext/cli.ts` 不出现 `<baseDir>/userdata` 字面量、`canonicalIfExists` 或 store 直调；`packages/ext/src/store/sqlite.ts` 不再导出 `addWorktree` / `setWorktreeProtected` / `removeWorktree`。

**What to build:** 新增 `worktree-service` 作为 worktree 业务唯一入口（路径展开/resolve/存在时 realpath/normalize、幂等、默认 label、not-found typed error、每次操作 openExtStore + finally close），`ext-store` 收敛为低层 CRUD 与清单派生并删除零调用 `readProtectedManifest`（`updateWorktree` 留给卡 02，本卡不实现）；`ext-cli` 全部 worktree 命令改经 service，stateDir 改调 `core-config.deriveServerPaths`，并新增 `show <path> [--base-dir] [--json]` 跑通「查看 worktree 详情」。复用既有 `normalizeWorktreePath` / `newWorktreeId`、`openExtStore` / `extPaths`、`effect/cli`，不新建重复服务。

**验收证据承诺:** `packages/ext/src/service/worktree.test.ts`、`apps/server/src/ext/cli.test.ts`

**Blocked by:** None（可立即开始）

**Status:** done

- 已对齐：目标 User Story #1、#4 · spec 功能点「查看 worktree 详情」「删除登记记录」「路径规范化与非法输入」· 不变量「CLI 与 RPC 共用 service」「stateDir 唯一 owner」
- [x] 先写红 → 实现 → 转绿：`packages/ext/src/service/worktree.test.ts` 覆盖真实 temp stateDir 下 add 幂等、带尾斜杠/realpath 路径规范化、show 返回完整记录、未登记路径 typed error、保护清单与 `protected` 列同步；贴命令、输出末段与退出码。
- [x] `apps/server/src/ext/cli.test.ts`：`t3 ext worktree add <p> --base-dir <tmp>` 后 `show <p> --json --base-dir <tmp>` 输出完整对象；未登记路径非零退出并含 `worktree not found`；既有 list/add/protect/unprotect/rm 行为不回归。
- [x] 否定断言：同一现存路径分别用带尾斜杠、相对形式执行 CLI `add` / `show` 命中同一记录且只落一行；CLI 不直接 import `store/sqlite.ts` 的业务函数，stateDir 由 `deriveServerPaths` 推导。
- [x] 连接生命周期验收：`worktree-service` 每个公开函数按 `stateDir` 调 `openExtStore` 并在 `try / finally` 关闭，不返回或缓存 `ExtStore`；测试连续多次调用同一与不同 stateDir 均成功且无 `SQLITE_BUSY` / 句柄泄漏，CLI 命令结束后直接打开同一库可读写。
- [x] 删除零调用函数：`git grep -n "readProtectedManifest" -- packages/ext/src apps/server/src` 无命中，`packages/ext/src/store/sqlite.ts` 不再导出该函数；核心清理现有保护位测试仍通过。
- [x] 不变量/红线验收：`git diff` 核对 `packages/ext/src/domain/worktree.ts` 实体字段语义未改；`ext_worktree` 表列与约束不变且不新增核心迁移，`apps/server/src/storageCleanup.ts` 与 `statev2.sqlite` 未被写入或修改（测试断言建库后的表结构与当前 SCHEMA 逐列一致）。

证据（串行真实临时 stateDir，未 mock 自身代码；命令在仓库根 `~/ai/t3code` 执行）：

- `node_modules/.bin/vp test run packages/ext/src/service/worktree.test.ts` → 退出码 `0`，末段 `Tests  21 passed (21)`。
- `node_modules/.bin/vp test run apps/server/src/ext/cli.test.ts` → 退出码 `0`，末段 `Tests  16 passed (16)`。

# 02 · team service 业务入口

## 卡面

- 错误类型：`TeamNotFoundError`、`TeamValidationError`、`TeamRoleNotFoundError`、`TeamRoleValidationError`。
- 角色读取：`readRole`（缺文件 / 非法 frontmatter 分流）、`listRoles`（合法角色 + 坏文件 `errors` 收集）。
- 编队装配：`formTeam` 校验调用方标识 → 解析角色 → 校验 bot 成员 → 写 active 编队 / pending 成员 / todo 任务；执行器 seam 回填 `externalRef`。
- 回执：`submitReceipt` 按 success / failure 收口成员与任务；失败记 `member_failed` 升级并置 `escalated`。
- 升级：`escalateTeam` 支持 `member_failed | timeout | missing_receipt`。
- 收口：`finishTeam` 落 `finishedAt`，重复收口拒绝；`getTeam` / `listTeams` 只读查询。
- 执行器 seam：`TeamExecutor.dispatch`，默认不派发核心线程；测试注入真实本机脚本执行器落盘回执文件。

## 验收

- 每个状态机分支、每次升级路径、每个错误类型都有断言。
- 不把 ExtStore 句柄泄给接线层；CLI 与 RPC 共享本入口。

## 证据

- `packages/ext/src/service/team.ts`。
- 测试：`packages/ext/src/service/team.test.ts`（13 例）。

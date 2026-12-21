# 01 · team domain 与 store

## 卡面

- 类型 / 枚举：`CallerKind`、`MemberKind`、`TeamStatus`、`MemberStatus`、`TaskStatus`、`ReceiptOutcome`、`EscalationReason`。
- 实体：`RoleDefinition`、`TeamCall`、`TeamMember`、`MemberReceipt`、`TeamTask`、`TeamEscalation`、`TeamView`。
- 状态机守卫：`canTransitionMember`、`canTransitionTask`；ID 生成 `tm_ / mem_ / task_ / esc_`。
- 角色 md 纯解析 `parseRoleMarkdown`：frontmatter 切分、字段必填校验、tools 数组、model 可空、正文追加进 prompt；非法抛 `RoleParseError`。
- store：`ext_team / ext_team_member / ext_team_task / ext_team_escalation` 四表；低层 INSERT / 等值读 / 字段更新；artifacts 存 JSON 文本。
- `sqlite.ts` 仅加 `execTeamSchema(db)` 建表 hook。

## 验收

- 四表与 `ext_worktree` 同库创建；stateDir 隔离。
- 领域规则不进 store；store 不判状态机。

## 证据

- `packages/ext/src/domain/team.ts`、`packages/ext/src/store/team.ts`、`packages/ext/src/store/sqlite.ts`。
- 测试：`packages/ext/src/service/team.test.ts`（四表创建、stateDir 隔离、角色解析正反例）。

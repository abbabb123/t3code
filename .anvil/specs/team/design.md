# ext · team 域设计（P3）

## 模块边界表

| 模块 | 职责 | 不做 | 依赖方向 |
|---|---|---|---|
| `packages/ext/src/domain/team.ts` | 类型、枚举、状态机守卫、ID 生成、角色 md frontmatter 纯解析 | 不碰 IO、不引 store / service | 无仓库内依赖 |
| `packages/ext/src/store/team.ts` | 编队 / 成员 / 任务 / 升级四表低层 INSERT / 等值读 / 字段更新 | 不做业务校验、不判状态机、不开句柄 | 只拿 `ExtStore` |
| `packages/ext/src/service/team.ts` | 业务唯一入口：角色读取校验、编队装配、状态流转、回执与升级、终态收口、执行器 seam | 不直接对 HTTP / CLI 说话 | domain → store |
| `apps/server/src/ext/cli.ts` | `t3 ext team` 命令组薄接线：flag 解析 → 调 service → 渲染 / 错误映射 | 不写规则 | service |
| `apps/server/src/ext/server.ts` | `team.*` 方法登记、参数校验、scope、service 分支、RPC 错误信封 | 不写规则 | service |
| `packages/ext/src/store/sqlite.ts` | 仅加一行 `execTeamSchema(db)` 建表 hook | 不改 worktree 表 | store/team |

## 数据接口契约

### 角色定义 `RoleDefinition`

```ts
interface RoleDefinition {
  name: string;            // frontmatter name，非空
  description: string;     // frontmatter description，非空
  prompt: string;         // frontmatter prompt；正文非空时追加在末尾
  tools: readonly string[];// frontmatter tools，至少一项
  model: string | null;   // frontmatter model，缺省 null
  permissionMode: string; // frontmatter permissionMode，非空
  sourcePath: string;
}
```

### 编队 `TeamCall`

```ts
interface TeamCall {
  id: string;              // tm_<8hex>
  callerKind: "owner" | "bot" | "thread";
  callerId: string;
  projectDir: string;
  status: "active" | "completed" | "degraded" | "escalated";
  note: string | null;
  createdAt: string;
  finishedAt: string | null;
}
```

### 成员 `TeamMember`

```ts
interface TeamMember {
  id: string;              // mem_<8hex>
  teamId: string;
  roleName: string;
  kind: "thread" | "bot";
  botId: string | null;   // kind=bot 时必填
  externalRef: string | null; // 执行器回填的外部线程引用，seam 留空
  status: "pending" | "in_progress" | "done" | "failed";
  receipt: MemberReceipt | null;
  createdAt: string;
  updatedAt: string;
}

interface MemberReceipt {
  outcome: "success" | "failure";
  summary: string;
  artifacts: readonly string[];
  reportedAt: string;
}
```

### 任务 `TeamTask`

```ts
interface TeamTask {
  id: string;              // task_<8hex>
  teamId: string;
  title: string;
  description: string;
  roleName: string;
  assigneeMemberId: string | null;
  status: "todo" | "in_progress" | "done" | "failed";
  receiptSummary: string | null;
  receiptArtifacts: readonly string[];
  receiptAt: string | null;
  createdAt: string;
  updatedAt: string;
}
```

### 升级 `TeamEscalation`

```ts
interface TeamEscalation {
  id: string;              // esc_<8hex>
  teamId: string;
  memberId: string | null;
  reason: "member_failed" | "timeout" | "missing_receipt";
  detail: string;
  createdAt: string;
}
```

### 执行器 seam `TeamExecutor`

```ts
interface TeamDispatchInput {
  memberId: string;
  roleName: string;
  prompt: string;
  tools: readonly string[];
  model: string | null;
  permissionMode: string;
  kind: "thread" | "bot";
  botId: string | null;
  projectDir: string;
}
interface TeamExecutor {
  dispatch(input: TeamDispatchInput): { externalRef: string | null };
}
```

两种真实执行器：
- `createSubprocessWorkerExecutor`（`packages/ext/src/service/teamWorker.ts`）：真实子进程跑本地命令，回执落盘 `ext/team-receipts/<memberId>.json`。
- `createCoreTeamExecutor`（`apps/server/src/ext/teamCore.ts`，serve 进程内装配）：缺核心服务返回 `undefined`；同步分配 `threadId=thread:team:<memberId>` 返回 `externalRef`，后台用核心 Context 服务 `ProjectService` / `ProviderRegistry` / `ServerSettingsService` / `ThreadLaunchService` / `ThreadManagementService` / `OrchestratorV2` 起真实线程并等终态，成功写 assistant 文本、失败 / 超时 / 无默认模型写失败回执；由既有 `collectWorkerReceipts` 扫描收编。

### 持久化表（ext.sqlite，与 ext_worktree 同库）

- `ext_team`：编队主记录。
- `ext_team_member`：成员与回执（回执字段平铺，artifacts 存 JSON 数组文本）。
- `ext_team_task`：任务板与任务回执。
- `ext_team_escalation`：升级记录。

## 关键流程

### 编队装配 `formTeam`

1. 校验 `callerKind` / `callerId` / `projectDir` / 成员非空。
2. 逐个成员按 `roleName` 读角色 md：缺文件 → 角色不存在；frontmatter 非法 → 角色校验错；`kind=bot` 必须带 `botId`。
3. 写 `active` 编队；成员 `pending`；任务：显式任务按角色匹配成员，否则每成员一条默认任务。
4. 注入执行器时按成员回填 `externalRef`；无执行器则留空。
5. 返回 `TeamView { team, members, tasks, escalations }`。

### 回执 `submitReceipt`

1. 成员不存在 → 编队不存在；成员已终态 → 校验错。
2. `success` → 成员 `done`、指派任务 `done`；`failure` → 成员 / 任务 `failed`，记 `member_failed` 升级，编队 `escalated`。
3. 回执摘要 / 产物同步到指派任务；返回最新 `TeamView`。

### 升级与收口

- `escalateTeam(teamId, reason, detail)`：记升级记录，`active` 编队转 `escalated`；reason ∈ `member_failed | timeout | missing_receipt`。
- `finishTeam(teamId, status)`：终态 `completed | degraded | escalated`，落 `finishedAt`；已收口拒绝。

## RPC 方法表

| 方法 | scope | 参数 | 返回 |
|---|---|---|---|
| `team.roles` | read | `{ projectDir: string }` | `{ roles: RoleDefinition[], errors: RoleLoadError[] }` |
| `team.list` | read | `{}` | `{ teams: TeamCall[] }` |
| `team.get` | read | `{ teamId: string }` | `TeamView` |
| `team.form` | operate | `{ callerKind, callerId, projectDir, members: { roleName, kind?, botId? }[], tasks?: { title, description?, roleName? }[] }` | `TeamView` |
| `team.updateTask` | operate | `{ teamId, taskId, status }` | `TeamTask` |
| `team.receipt` | operate | `{ teamId, memberId, outcome, summary, artifacts?: string[] }` | `TeamView` |
| `team.escalate` | operate | `{ teamId, reason, detail }` | `TeamEscalation` |
| `team.finish` | operate | `{ teamId, status }` | `TeamCall` |

## CLI 命令面

| 命令 | 参数 | 说明 |
|---|---|---|
| `t3 ext team roles --project-dir <dir> [--json]` | 列项目角色定义与坏文件错误 |
| `t3 ext team list [--json]` | 列临时编队 |
| `t3 ext team show <teamId> [--json]` | 编队详情 |
| `t3 ext team form --project-dir <dir> --caller-kind <kind> --caller-id <id> [--role <name>,...] [--bot <name>:<botId>,...] [--task <title>,...] [--json]` | 起临时编队 |
| `t3 ext team task <teamId> <taskId> --status <status> [--json]` | 任务板状态流转 |
| `t3 ext team receipt <teamId> <memberId> --outcome <success\|failure> --summary <text> [--artifact <ref>,...] [--json]` | 成员回执 |
| `t3 ext team escalate <teamId> --reason <reason> --detail <text> [--json]` | 升级回调用方 |
| `t3 ext team finish <teamId> --status <completed\|degraded\|escalated> [--json]` | 收口编队 |

## 错误码

| 领域错误 | RPC 状态码 | code | CLI 行为 |
|---|---|---|---|
| `TeamValidationError` | 400 | `invalid_request` | 非零退出，stderr 带原因 |
| `TeamRoleValidationError` | 400 | `invalid_request` | 非零退出，stderr 带原因 |
| `TeamNotFoundError` | 404 | `team_not_found` | 非零退出，stderr `team not found` |
| `TeamRoleNotFoundError` | 404 | `team_role_not_found` | 非零退出，stderr `team role not found` |
| 无认证 | 401 | `unauthenticated` | 复用既有认证 |
| scope 不足 | 403 | `insufficient_scope` | 复用既有 scope |

## 切口与后继项

- 执行器已接核心线程（`apps/server/src/ext/teamCore.ts`）；`packages/ext` 仍不引用核心类型。
- 超时判定：`scanTeamTimeouts` + `startTeamScanLoop` 已挂入 `extRpcRouteLayer`；间隔由 `T3_TEAM_SCAN_INTERVAL_MS` 覆盖。
- Web 入口（P4）只经 RPC 读 `team.list / team.get`，不新增后端规则。

# ext · team 域设计（单轨 Workflows）

> T3 原生 Workflows 是唯一编排与状态源；ext 只做角色读取、启动前校验、`teamId ↔ runId` 薄索引与 Workflows 投影。旧手工编队（任务板 / 成员 / worker / 扫描 / teamCore）已下线。

## 模块边界表

| 模块                                   | 职责                                                                                                        | 不做                                        | 依赖方向                           |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------- |
| `packages/ext/src/domain/team.ts`      | 纯类型、角色 md 解析、角色快照、固定流程定义、状态投影                                                      | 不碰 IO、不引 store / service、不引核心     | 无仓库内依赖                       |
| `packages/ext/src/store/team.ts`       | `ext_team_flow` 单表低层 INSERT / 等值读 / 列表                                                             | 不做业务校验、不判状态、不存 Workflows 副本 | 只拿 `ExtStore`                    |
| `packages/ext/src/service/team.ts`     | 角色目录读取校验、固定流程入参校验、启动 payload 快照、薄索引记录 / 查询                                    | 不起线程、不跑流程、不直连 HTTP / CLI       | domain → store                     |
| `apps/server/src/ext/teamFlowHost.ts`  | 薄宿主：校验 Workflows 开关、调 `Workflows.start/get/list/questions`、读写薄索引并投影                      | 不复制流程状态、不建成员 / 任务 / 回执表    | ext service + 只读核心 `Workflows` |
| `apps/server/src/ext/cli.ts`           | `t3 ext team` 命令组接线：`roles` 本地读角色，`form / list / show` 经运行中服务器 `/ext/rpc`                | 不写规则                                    | ext service / RPC 客户端           |
| `apps/server/src/ext/server.ts`        | 4 个 `team.*` RPC 方法登记、参数校验、scope、错误映射                                                       | 不写规则                                    | ext service / `teamFlowHost`       |
| `apps/server/src/ext/server.ts` 装配点 | `createTeamFlowHost({ stateDir, context })`，缺核心 `Workflows` 服务时按不可用映射 400 `workflows_disabled` | 不在缺核心服务时落盘冒充启动                | `teamFlowHost`                     |
| `packages/ext/src/store/sqlite.ts`     | 调用 `execTeamSchema(db)` 建 `ext_team_flow` 单表                                                           | 不建旧团队表                                | store/team                         |

## 数据接口契约

### 角色定义 `RoleDefinition`

```ts
interface RoleModelSpec {
  instanceId: string;
  model: string;
  options?: ReadonlyArray<{ id: string; value: string }>;
}

interface RoleDefinition {
  name: string;
  description: string;
  prompt: string; // frontmatter prompt；正文非空时追加在末尾
  tools: ReadonlyArray<string>; // 提示词约束声明，不是硬权限
  model: RoleModelSpec | null; // modelInstance + model 成对；缺省为 null（项目默认模型）
  runtimeMode: "full-access" | "auto" | "auto-accept-edits" | "approval-required";
  interactionMode: "default" | "plan";
  sourcePath: string;
}

interface RoleLoadError {
  file: string;
  message: string;
}
```

- 角色文件位于 `<projectDir>/.t3/team/roles/<name>.md`；frontmatter 必填 `name / description / prompt / tools / runtimeMode`，可选 `interactionMode`（缺省 `default`）、`modelInstance + model`（必须成对）、`modelOptions`（要求已有模型，格式为 `[{ id, value }]` JSON 数组）。
- `runtimeMode` 缺失或非法直接报错并点名 `runtimeMode`；旧字段 `permissionMode` 忽略。
- `TeamRoleSnapshot` 是启动前固化进 Workflow payload 的快照（`name / prompt / tools / runtimeMode / interactionMode / model`），脚本不读角色文件。

### 固定流程定义 `TeamFlowDef`

```ts
interface TeamFlowDef {
  key: string; // "feature-dev"
  workflow: string; // "team-feature-dev"（version 1）
  title: string; // "功能开发"
  slots: ReadonlyArray<"planner" | "builder" | "reviewer">;
}

interface TeamFlowStartPayload {
  teamId: string;
  projectDir: string;
  task: string;
  roles: Readonly<Record<"planner" | "builder" | "reviewer", TeamRoleSnapshot>>;
}
```

固定流程脚本：`fork/workflows/team-feature-dev.ts`，流程为 `plan → implement(within "team-write", limit 1) → review → (blocking > 0 时 fix，同池 limit 1) → ask("release", kind "team-gate") → 暂停则 stop("人工闸门暂停")，否则返回 { ok: true }`。

### 薄索引 `TeamFlowIndex`（`ext_team_flow`）

| 列            | 类型                    | 说明                                                |
| ------------- | ----------------------- | --------------------------------------------------- |
| `team_id`     | TEXT PRIMARY KEY        | `tm_<8hex>`                                         |
| `run_id`      | TEXT NOT NULL，普通索引 | 原生 Workflow run id（service 层按 runId 幂等去重） |
| `flow`        | TEXT NOT NULL           | 固定流程 key（当前 `feature-dev`）                  |
| `project_dir` | TEXT NOT NULL           | 项目目录绝对路径                                    |
| `caller_kind` | TEXT NOT NULL           | `owner \| bot \| thread`                            |
| `caller_id`   | TEXT NOT NULL           | 不透明调用方标识                                    |
| `created_at`  | TEXT NOT NULL           | ISO 时间                                            |

- 不存步骤、状态、问题、结果或成员；这些全部回读核心 Workflows 后按投影表生成视图。

### 投影视图 `TeamFlowSummary` / `TeamFlowView`

```ts
type TeamFlowStatus =
  | "active"
  | "waiting_approval"
  | "escalated"
  | "completed"
  | "stopped"
  | "skipped"
  | "cancelled"
  | "unknown";

interface TeamFlowView extends TeamFlowIndex {
  status: TeamFlowStatus;
  title: string | null;
  detail: string | null;
  startedAt: string | null;
  endedAt: string | null;
  result: unknown;
  steps: ReadonlyArray<TeamFlowStep>;
  questions: ReadonlyArray<TeamFlowQuestion>;
}
```

状态投影：`running → active`；`waiting` 且 `questions.length > 0 → waiting_approval`；`waiting` 且无问题 → `active`；`paused → escalated`；`completed / stopped / skipped / cancelled` 原样；未知 → `unknown`。列表找不到对应 run 时显示 `unknown` 且不伪造步骤。

## 关键流程

### `listRoles(projectDir)`（RPC `team.roles` / CLI `roles`）

1. 空目录返回 `{ roles: [], errors: [] }`；目录不存在也返回空集。
2. 只读 `<projectDir>/.t3/team/roles/*.md` 文件，按文件名解析；坏文件进入 `errors`（文件名 + 原因），不阻断其他角色。
3. 合法角色按 `name` 排序返回。

### `prepareTeamFlowStart(input)`

1. 解析 `flow`（缺省 `feature-dev`），未知 key 报 `TeamValidationError`。
2. 校验 `callerKind ∈ owner|bot|thread`、`callerId` 非空、`projectDir` 非空、`task` 非空；未知角色槽位报错。
3. 对 `planner / builder / reviewer` 三个槽位要求角色名并读取对应角色 md：缺文件 → `TeamRoleNotFoundError`；解析失败 → `TeamRoleValidationError`；角色名做路径穿越过滤。
4. 生成 `teamId = tm_<8hex>`、`createdAt`，幂等键缺省 `team-flow:<teamId>`；返回含角色快照 payload 的 `PreparedTeamFlowStart`。
5. 生成固定流程 `feature-dev → team-feature-dev`；不访问核心、不落库。

### `teamFlowHost.form`（RPC `team.flow.form` / CLI `form`）

1. `ensureEnabled()`：以 `Workflows.questions` 行为探测开关状态（关闭态以 `WorkflowInputError(OFF)` 拒绝，映射 `TeamFlowDisabledError`；不使用 `service === Workflows.off` 引用恒等判定，兼容动态代理壳）。
2. `prepareTeamFlowStart(input)` 校验并生成角色快照 payload。
3. `Workflows.start(prepared.workflow, prepared.payload, { idempotencyKey: prepared.idempotencyKey })`：关闭 → 400 `workflows_disabled`；未注册脚本 → 404 `team_flow_not_registered`；其他启动失败 → 502 `team_flow_start_failed`。
4. `recordTeamFlowRun` 按 `runId` 去重落 `ext_team_flow` 薄索引；随后 `Workflows.get(runId)` 回读步骤 / 问题并投影返回 `TeamFlowView`。

### `teamFlowHost.get` / `teamFlowHost.list`

- `get(id)`：先过 `ensureEnabled()`；按 `teamId` 或 `runId` 查薄索引，未找到 → 404 `team_flow_not_found`；再 `Workflows.get(record.runId)` 回读详情投影返回；关闭态（含未知 id）一律优先 400 `workflows_disabled`。
- `list()`：先过 `ensureEnabled()`；列薄索引，调 `Workflows.list()` 与 `Workflows.questions()` 按 run 聚合未答问题数，逐条返回 `TeamFlowSummary`。

### 查看 / 回答 / 恢复 / 取消

全部走 T3 原生 Workflows：页面 `/workflows?run=<runId>` 或命令行 `t3 workflow show / questions / signal / resume / cancel`；ext 不复制这些状态或动作。

## RPC 方法表

| 方法             | scope   | 参数                                                                                                | 返回                                                   |
| ---------------- | ------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `team.roles`     | read    | `{ projectDir: string }`                                                                            | `{ roles: RoleDefinition[], errors: RoleLoadError[] }` |
| `team.flow.form` | operate | `{ callerKind, callerId, projectDir, task, roles: Record<slot, roleName>, flow?, idempotencyKey? }` | `TeamFlowView`                                         |
| `team.flow.list` | read    | `{}`                                                                                                | `{ teams: TeamFlowSummary[] }`                         |
| `team.flow.get`  | read    | `{ id: string }`（支持 `teamId` 或 `runId`）                                                        | `TeamFlowView`                                         |

> `team.list / team.get / team.form / team.updateTask / team.receipt / team.escalate / team.finish / team.scan` 均已删除，调用一律 404 `unknown_method`。

## CLI 命令面

| 命令                                                                                                                                                 | 参数                    | 说明                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------ |
| `t3 ext team roles --project-dir <dir> [--json]`                                                                                                     | 本地读取                | 列项目角色定义与坏文件错误，不经运行中服务器     |
| `t3 ext team list [--json]`                                                                                                                          | 运行中服务器 `/ext/rpc` | 列团队流程摘要（`runId / status / title`）       |
| `t3 ext team show <id> [--json]`                                                                                                                     | 运行中服务器 `/ext/rpc` | 按 `teamId` 或 `runId` 看流程投影                |
| `t3 ext team form --project-dir <dir> --task <text> --planner <name> --builder <name> --reviewer <name> [--flow feature-dev] [--key <key>] [--json]` | 运行中服务器 `/ext/rpc` | 以 `callerKind=owner, callerId=cli` 发起固定流程 |

## 错误码

| 领域错误                                             | RPC 状态码 | code                       | CLI 行为                                                |
| ---------------------------------------------------- | ---------- | -------------------------- | ------------------------------------------------------- |
| `TeamValidationError` / `TeamRoleValidationError`    | 400        | `invalid_request`          | 非零退出，stderr 带原因                                 |
| `TeamFlowDisabledError`（Workflows 服务缺失 / 关闭） | 400        | `workflows_disabled`       | 非零退出，stderr 带原因                                 |
| `TeamRoleNotFoundError`                              | 404        | `team_role_not_found`      | 非零退出，stderr `team role not found`                  |
| `TeamFlowNotFoundError`                              | 404        | `team_flow_not_found`      | 非零退出，stderr `team flow ... was not found`          |
| `TeamFlowNotRegisteredError`                         | 404        | `team_flow_not_registered` | 非零退出，提示安装 `fork/workflows/team-feature-dev.ts` |
| `TeamFlowStartError`                                 | 502        | `team_flow_start_failed`   | 非零退出，stderr 带底层原因                             |
| 无认证                                               | 401        | `unauthenticated`          | 复用既有认证                                            |
| scope 不足                                           | 403        | `insufficient_scope`       | 复用既有 scope                                          |

## 不变量与边界

- Workflows 是唯一编排与状态源；`ext_team_flow` 只做索引，删掉索引不影响原生 `t3 workflow` 仍可查 run。
- 关闭态下 `team.flow.form / list / get` 一律先过关闭闸门并返回 400 `workflows_disabled`，包括 `get` 传未知 id 的情形。
- 启动幂等：`idempotencyKey`（缺省 `team-flow:<teamId>`）交给 Workflows 去重，薄索引再按 `runId` 去重。
- `runtimeMode` 缺失必须在解析与启动两处点名拒绝，不静默默认。
- 旧手工编队面（旧 RPC 方法、`teamCore / teamScan / teamWorker*`、旧 `ext_team*` 表、旧 Web 任务板）不再存在。
- 核心 `apps/server/src/workflows/**` 0 改动；`packages/ext` 不引用核心类型、不依赖 bot 线代码，`callerKind=bot` 仅作调用方标识。
- Web 入口（`apps/web/src/ext/TeamSection.tsx`）只读角色、发起流程、看只读列表/详情，并跳转 `/workflows?run=<runId>`；不自建任务板或问题回答界面。

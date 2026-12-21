# ext · team 域规格（P3 · agent team 一等公民）

## 做什么

扩展层落一个「随叫随到」的临时编队域：项目内角色定义 md 可被解析、校验、列出；一次调用拉起一个临时编队，建任务板与成员列表；成员回执落库，失败 / 超时 / 缺回执升级回调用方；编队用毕即散，无家目录、无跨次记忆，终态可查询。

- 角色 md 落在 `<projectDir>/.t3/team/roles/<name>.md`，frontmatter 含 `name / description / prompt / tools / model / permissionMode`；正文非空时追加到 prompt 末尾。
- 调用方以 `callerKind`（`owner | bot | thread`）+ `callerId`（不透明字符串）标识。
- 成员默认普通 thread；可选 bot，bot 成员必须带 `botId`。
- 任务板任务项：标题 / 描述 / 负责角色 / 状态 / 回执（摘要 + 产物·证据引用）。
- 状态流转：任务 `todo → in_progress → done | failed`；成员 `pending → in_progress → done | failed`；终态任务 / 成员不可再转。
- 回执：`success | failure` + 摘要 + 产物引用；失败回执记一条 `member_failed` 升级，编队置 `escalated`。
- 编队终态：`completed | degraded | escalated`，`finishedAt` 落库；重复收口拒绝。
- 入口：CLI `t3 ext team <子命令>`；扩展自有 RPC `team.*`，复用既有信封 / 认证 / scope / 错误码约定。

## 怎么验（验收标准表）

| 编号 | 验收点 | 验法 | 通过条件 |
|---|---|---|---|
| T1 | 角色 md 解析合法定义 | service 测试读临时项目目录两份合法 md | 名称 / 描述 / prompt / tools / model / 权限模式落库正确，正文追加进 prompt |
| T2 | 角色 md 非法或缺字段有明确错误 | service 测试读缺 `prompt` 的 md；读不存在角色 | 抛 `TeamRoleValidationError` / `TeamRoleNotFoundError`，CLI 与 RPC 映射到 400 / 404 |
| T3 | 列出角色时收集坏文件错误 | service 测试混放合法 + 非法 md | 合法角色返回，非法文件进 `errors` 并带文件名与原因 |
| T4 | 一次调用起临时编队 | service / CLI / RPC 三入口 form | 编队 `active`，成员 `pending`，每成员一条 `todo` 任务，记录 callerKind / callerId / projectDir |
| T5 | 调用方标识校验 | service 测试非法 kind / 空 callerId / 空 projectDir | 抛 `TeamValidationError`，不落任何编队记录 |
| T6 | 任务板状态机 | service 测试 todo→in_progress→done；终态回退 | 合法流转落库，终态再转抛校验错误 |
| T7 | 成功回执收口成员与任务 | service / CLI / RPC 回执 success | 成员 `done`、任务 `done`，摘要与产物引用落库，编队仍 `active` |
| T8 | 失败回执升级 | service / CLI / RPC 回执 failure | 成员 / 任务 `failed`，记 `member_failed` 升级，编队 `escalated`，升级记录可查 |
| T9 | 主动升级（超时 / 缺回执） | service `escalateTeam` `timeout` / `missing_receipt` | 升级记录落库，编队 `escalated` |
| T10 | 临时性与隔离 | service 测试两个 stateDir；编队无家目录 | 编队只在 ext.sqlite 行内，不建目录、不跨次记忆；不同 stateDir 互不可见 |
| T11 | 终态可查询 | service `finishTeam` | `finishedAt` 落库，重复收口抛校验错误 |
| T12 | RPC 认证与 scope | 进程内 RPC 测试 | 无认证 401；只读 scope 调 `team.form` 403；读 + 操作 scope 200 |
| T13 | 错误码约定 | 进程内 RPC 测试 | 编队不存在 404 `team_not_found`；角色不存在 404 `team_role_not_found`；参数 / 校验错误 400 `invalid_request` |
| T14 | 既有 worktree 行为不回归 | 回归既有 ext service / cli / server / 进程内 / CLI e2e | 全绿 |

## 写域

| 类别 | 允许 | 禁止 |
|---|---|---|
| 领域 / 持久化 | `packages/ext/src/domain/team.ts`、`packages/ext/src/store/team.ts`、`packages/ext/src/service/team.ts` | 在 core 领域模型里挂 team 概念 |
| CLI 接线 | `apps/server/src/ext/cli.ts` 注册 `team` 子命令组 | 在 core `binCli.ts` / `server.ts` 写 team 分支 |
| RPC 接线 | `apps/server/src/ext/server.ts` 的 `METHOD_TABLE` / `callService` / 错误映射 | 改 core HTTP 路由、认证、scope 定义 |
| 持久化挂接 | `packages/ext/src/store/sqlite.ts` 仅加建表 hook 一行 | 改 worktree 表结构、迁移链 |
| 测试 | `packages/ext/src/service/team.test.ts`、`apps/server/src/ext/team-cli.test.ts`、`apps/server/src/ext/team-server.test.ts`、`tests/e2e/team-*.e2e.test.ts` | mock 存储 / 伪造外部服务 |

## 写域 · 测试

- 真实临时 `stateDir`、真实 `ext.sqlite`、真实 CLI 子进程 / 真实 server 子进程；执行器边界（对接核心 `OrchestratorV2.dispatch` / `EventSinkV2.stream`）留可注入 seam，测试用真实本机脚本 / 落盘回执文件驱动。
- 测试串行套锁 `flock /tmp/t3-test-run.lock`；不并发 vitest。
- 每个状态机分支、每个错误码、每次升级路径都要有对应断言。

## 不变量

1. 编队记录只存 ext.sqlite；不写家目录、不产生跨次记忆；删库即清零。
2. 成员与任务状态只能按领域状态机前进，终态不可回退。
3. 失败 / 超时 / 缺回执必须留一条可查询的升级记录，编队随之 `escalated`。
4. CLI 与 RPC 共享同一 `team-service` 业务入口，不在接线层复制规则。
5. 扩展层不依赖 bot 线代码；bot 成员只经 `kind=bot + botId` 接触点落库。
6. 核心代码（`apps/server/src/server.ts`、`binCli.ts`、`storageCleanup*`）不出现 team 字样。

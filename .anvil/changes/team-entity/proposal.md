# 变更 proposal · P3 agent team 一等公民（临时编队）

- 日期：2026-12-21
- 工作树：`/home/user/ai/t3code-wt-team`（分支 `change/team-entity`，基线 `3f5635e827`）
- 域规格：`.anvil/specs/team/spec.md`、`.anvil/specs/team/design.md`

## 背景

overview 第 3、6、8 章把 P3 定为「agent team 随叫随到」：项目内角色 md 可解析；一次调用起临时编队，收齐 worker 回执，失败升级回调用方。P1/P2 已分别落 worktree 实体与 bot 线（并行工作树），本切片在扩展层补齐 team 实体，不依赖 bot 线代码。

## 目标

1. 角色 md 解析 / 校验 / 列出；非法或缺字段给明确错误。
2. 一次调用 = 一个临时编队：callerKind + callerId 标识调用方；成员默认 thread，可选 bot（`kind=bot + botId` 接触点）。
3. 任务板：标题 / 描述 / 负责角色 / 状态 / 回执；状态机 `todo → in_progress → done | failed`。
4. 回执落库（成功 / 失败 + 摘要 + 产物·证据引用）；失败 / 超时 / 缺回执升级回调用方，留可查询升级记录。
5. 临时性：编队用毕即散，无家目录、无跨次记忆；终态（完成 / 降级完成 / 失败升级）可查询。
6. 双入口：CLI `t3 ext team <子命令>`；扩展 RPC `team.*`，复用既有信封 / 认证 / scope / 错误码。

## 范围（写域）

- 新增：`packages/ext/src/domain/team.ts`、`packages/ext/src/store/team.ts`、`packages/ext/src/service/team.ts`。
- 最小挂接：`packages/ext/src/store/sqlite.ts`（建表 hook）、`apps/server/src/ext/cli.ts`（命令组注册）、`apps/server/src/ext/server.ts`（方法表 + service 分支 + 错误映射）。
- 测试：service 单测、CLI 进程内、RPC 进程内、CLI 真子进程 e2e；HTTP 真子进程 e2e 同基线保留。
- 文档：`.anvil/specs/team/`、本变更夹、overview 第 8 章 P3 行与第 10 章变更记录。

## 不做（后继 / 切口）

- 对接核心 `OrchestratorV2.dispatch` / `EventSinkV2.stream` 的真实派发：留 `TeamExecutor` seam，后继落适配层。
- 超时定时扫描 / 缺回执探测调度器：本切片只提供 `timeout` / `missing_receipt` 升级入口与记录。
- Web 界面入口：P4。
- 不改核心 `apps/server/src/server.ts`、`binCli.ts`、`storageCleanup*`；核心不出现 team 字样。

## 风险与约束

- 执行器 seam 默认空实现：编队成员不真正起核心线程，只落库成员与任务；真实派发待后继。
- 本机 `effect-tsgo` 缺平台二进制，类型检查未跑通；以 vitest 真环境运行作为实测证据。
- 本机 serve 子进程启动挂起（基线 HEAD 同样复现），HTTP L4 e2e 未能在本机复测；进程内 RPC 测试已覆盖认证 / scope / 错误码 / 业务分支。

## 验证方式

- 串行套锁 `flock /tmp/t3-test-run.lock -c '... vp test run <files>'`。
- 真实临时 stateDir / 真实 ext.sqlite / 真实 CLI 子进程；不 mock 存储、不伪造外部服务。
- 回归既有 worktree 全部 ext 测试与 CLI e2e，保持全绿。

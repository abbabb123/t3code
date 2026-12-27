# 架构复核 · P3 team 实体

## 切口核对

| 核对项                | 结论                                                                                                                       | 证据                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| 核心文件零改动        | 通过：`apps/server/src/server.ts`、`binCli.ts`、`storageCleanup*` 无 diff                                                  | `git diff --name-only`        |
| 核心代码无 team 字样  | 通过：核心 `server.ts` / `binCli.ts` 仅含既有 “T3 team” 文案，无新增 team 逻辑                                             | grep 复核                     |
| 写域集中在 ext 白名单 | 通过：新增全在 `packages/ext/src/` 与 `apps/server/src/ext/`；共享底座只做最小挂接                                         | 变更清单                      |
| 共享底座改动行数      | `sqlite.ts` +2（import 与建表 hook）；`cli.ts` 注册 `teamCommand`；`server.ts` 方法表 / 参数类型 / service 分支 / 错误映射 | 见 CHANGES.md 行数统计        |
| 不依赖 bot 线代码     | 通过：bot 成员仅 `kind=bot + botId` 落库，无 import bot 包                                                                 | `service/team.ts` import 清单 |
| 规则不进接线层        | 通过：CLI / RPC 只做参数解析与错误翻译，状态机 / 校验 / 升级全在 service                                                   | `cli.ts`、`server.ts`         |

## 不变量核对

1. 编队记录只存 ext.sqlite：通过；不建家目录、不写跨次记忆。
2. 状态机只进不退：通过；`canTransitionMember / canTransitionTask` 守卫，终态回退抛校验错。
3. 失败 / 超时 / 缺回执留升级记录并置 escalated：通过；`member_failed` 回执自动升级，`timeout / missing_receipt` 经 `escalateTeam`。
4. CLI / RPC 共享 service：通过。
5. 扩展层不碰 bot 线：通过。
6. 核心无 team 字样：通过。

## 分层与依赖方向

`domain/team.ts`（纯）→ `store/team.ts`（低层持久化，拿 `ExtStore`）→ `service/team.ts`（业务入口）→ `cli.ts` / `server.ts`（接线）。无反向依赖、无环。

## 风险与后继

- 执行器 seam 待接核心调度；当前默认空实现，不伪造派发。
- 超时扫描 / 缺回执探测后继挂接；本切片只留升级入口。
- HTTP L4 受本机 serve 启动挂起阻塞，需在可用环境复测；进程内 RPC 已覆盖契约。
- 类型检查受本机 tsgo 平台二进制缺失限制，未跑通；上线前需在全量环境补定向 typecheck。

## 红队关注点

- 角色名做了路径穿越过滤（拒 `/`、`\`、`..`）；角色 md 只从 `<projectDir>/.t3/team/roles/` 读取。
- RPC 入参在接线层做浅类型校验（`stringArray / objectArray`），深校验归 service；非法输入 400，不穿透到 500。
- 升级记录不删改；编队终态 `finishedAt` 落库后拒绝二次收口。

## 合并后复核与独立交叉验收（2026-12-21）

- 合并树（worktree + bot + team）串行套锁复跑 23 文件 **135 passed / 0 failed**；`team-rpc-http.e2e` HTTP L4 真子进程复测真绿（81.86s，启动期约 30s 端口未监听后正常绑定）；`team.test.ts` 建表断言补 bot 三表后 13/13。
- 独立交叉验收：**PASS / blocking 0**；方法表 ↔ switch 31 ↔ 31 一致，核心零 diff，抽查 `team.test.ts` 13/13、`team-form.e2e` 2/2 绿。
- Nit：终态编队仍可收回执、显式任务角色无匹配成员时回执不同步该任务、`missing_receipt` 升级缺直接断言；均不阻断。

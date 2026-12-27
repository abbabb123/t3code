---
updated: 2026-12-21
---

# bot-entity · 架构审查

**架构级别:** 架构
**审查者:** 独立交叉验收子 Agent（只读，未参与实现）+ 实现期自审
**结论:** PASS
**blocking:** 0

- 审查者：实现过程中自审 + 独立子 Agent 交叉验收（`s_000Dl9vdGJ3`，对合并验证树只读红队复审）
- 最终结论：**PASS（独立交叉验收通过，0 阻断）**
- 最终 blocking：**0**

## 发现与闭环

- 闭环 1：`bot.approval.submit` 初版只挂了 `METHOD_TABLE`，`callService` switch 漏分支，导致未知 opType 提交被当成功返回 200；已补回 submit 分支，RPC 进程内测试覆盖「提交 → 批准」链路。
- 闭环 2：`server.ts` 导入 `updateBot` 与 service 导出名 `updateBotById` 不一致，esbuild 打包报 `No matching export`；已统一为 `updateBotById`，HTTP e2e 打包启动通过。
- 闭环 3：service 层 store 导入名与业务导出名撞名（`listBots` / `getBot` / `updateBot`）导致 hoisting 自递归；按 worktree service 别名写法改为 `storeListBots` / `storeGetBot` / `storeUpdateBot`。

## 声明表

### A 主轴与步骤

1. owner 执行 `t3 ext bot create`：`ext-cli` → `bot-service.createBot` → `bot-store.insertBotRecord`；service 建家目录与初始 `memory.json`。
2. 派发 / 唤醒 / 回复：`dispatchToBot` 写消息 + outbox；`markWaking` 置 waking；`replyToBot` 建回复记录、原消息置 replied 并写回执。
3. 审批闸门：`submitApproval` 落 pending；`approve / reject / withdraw` 仅 pending 生效并写 `decidedAt`；只改状态，不执行真实写操作。
4. RPC 调用：`layerApiBodyLimit` 413 → 认证 401 → 信封 400 → 未知 method 404 → scope 403 → params 结构 400 → `bot-service` → 统一信封。

### B owner 固定标题与重叠检查记录

| owner         | Decides                                                                                     | Holds or writes               | Used by                          | Does not own                               |
| ------------- | ------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------- | ------------------------------------------ |
| `bot`         | 实体字段、opType 白名单、id 格式、工具归一                                                  | 无                            | `bot-service` · `bot-store`      | IO、业务校验、状态机                       |
| `bot-service` | 身份校验、信箱 / 审批状态流转、记忆与 outbox 文件语义、not-found、typed error、连接生命周期 | 无长连接（每操作 open/close） | `ext-cli` · `ext-host`           | SQL schema、HTTP、CLI 输出、真实写操作执行 |
| `bot-store`   | 表行低层 CRUD、家目录路径推导                                                               | `ext.sqlite` bot 三表         | `bot-service`                    | 校验、状态机、not-found 文案、幂等         |
| `ext-cli`     | flag 解析、文本 / JSON 输出                                                                 | 无                            | owner · 脚本                     | 业务规则、SQL、stateDir 推导               |
| `ext-host`    | `/ext/rpc` 信封 / params 校验、认证与 scope 调用、method 分发、错误码映射                   | 无                            | 客户端                           | 域规则、持久化、stateDir 推导              |
| `ext-store`   | 共享库连接与 schema 追加                                                                    | `ext.sqlite`                  | `bot-store` · `worktree-service` | bot 业务语义、清单派生以外的文件格式       |

**重叠检查**：业务规则仅 `bot-service` 决定；store 只留持久化；stateDir 仅 `core-config` 推导；认证 / scope 语义归核心 auth，`ext-host` 只调用映射；CLI 输出归 `ext-cli`；HTTP 层组合归核心路由。逐列核对无重叠。

### D 计划依赖图

```
bot ──► bot-store ──► bot-service ──► ext-cli ──► core-cli-registry（既有 ext 懒加载）
bot ─────────────────────▲                    └──► core-config (deriveServerPaths)
bot-service ──► ext-host ──► core-auth (authenticateHttpRequest + scope)
                     │        └► core-config (ServerConfig.stateDir 注入)
                     │        └► ServerHttp.layerApiBodyLimit（1 MiB）
                     └──────────► core-http-registry（既有挂载，本批零改动）
```

### 删除项与边界

- 本批不删既有 worktree 业务函数；`sqlite.ts` 仅追加 `CREATE TABLE IF NOT EXISTS`，不改 `ext_worktree` 列与保护清单派生。
- 不改核心 `server.ts` / `binCli.ts` / `storageCleanup*`、`statev2.sqlite` 迁移链、`config.ts` / `auth/*` 实现。
- core-bridge 对接（`OrchestratorV2.dispatch` / `EventSinkV2.stream`）留后继切片，本批以 outbox 文件落地。

## 合并后复核与独立交叉验收（2026-12-21）

- 合并树（worktree + bot + team）串行套锁复跑 23 文件 **135 passed / 0 failed**，含 `bot-identity` 5、`bot-rpc-http` 1、`remove-worktree` 1、`team-rpc-http` 1 真子进程绿；核心文件零改动、核心预算仍 4 文件 / 35 行。
- 独立交叉验收：方法表 ↔ switch 31 ↔ 31 程序化核对无缺漏；核心零 diff；抽查复跑 `team.test.ts` 13/13、`bot.test.ts` 18/18、`team-form.e2e` 2/2 全绿；结论 **PASS / blocking 0**，Nit 见 `output/cross-review.md`。
- 未决：类型检查因缺 astro / `@effect/tsgo-linux-x64` 未权威跑通，不作绿证。

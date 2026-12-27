---
updated: 2026-12-19
---

# 扩展层独立成包、独立建库，核心只留一个清理保护位插入点

## 背景

三块新能力（worktree 实体、bot 身份、agent team）需要持久化。核心数据在单个 `statev2.sqlite` 里，迁移是手写编号清单，新迁移的编号高于 build 头号会拒绝启动；若把新表塞进核心迁移链，每跟一次上游都要抢编号、解冲突。同时核心已经具备事件订阅（EventSinkV2）、命令派发（OrchestratorV2）和 thread 启动能力，足够外部驱动。

## 选择

- 扩展代码放 `packages/ext`（domain ← store ← server ← web/cli 单向依赖），`apps/*/src/ext/` 只做薄接线（启动时注册扩展 host），CLI 子命令与扩展自有 RPC 路由各留一个注册点。
- 扩展数据独立建库 `stateDir/ext/ext.sqlite`，schema 自管，不进核心迁移链（状态目录下 `*.sqlite` 本就对客户端屏蔽）。
- 与核心只通过公开面交互：读走 `EventSinkV2.stream`，写走 `OrchestratorV2.dispatch`（原生消息派发、thread 命令、工具覆盖等）。
- 核心唯一改动：`apps/server/src/storageCleanup.ts` 的清理 keep 链里加「受保护 worktree 跳过」判断，单文件 ≤10 行。

## 为什么

- 独立库 + 自管 schema：彻底避开迁移编号与迁移链的持续冲突，扩展自己的演进不需要等上游。
- 只走既有公开服务与事件：Step 0 已核实 `message.dispatch`（带 `createdBy: agent`、`creationSource: server`）与 `EventSinkV2.stream` 足以完成唤醒、回执、起 thread；无需改核心契约。
- 清理保护位非改核心不可：清理谓词在核心 `storageCleanup` 内，同组多 thread 时按「共享」保留的语义无法表达「这块受保护、永不清理」，只能在 keep 链插入一个通用判断。

## 放弃了什么

- **改核心 schema 加 worktree / bot / team 表**：迁移编号与上游持续冲突，违背核心预算。
- **靠现有共享 worktree 规则绕开保护位**：保留条件只看 thread 组与唯一 owner，表达不出「受保护」语义，且会随上游清理策略改动而失效。
- **直接做 provider 插件**：provider 内自定义 agent 是进程内子代理，T3 侧只读不可控，跨 provider 不通，也拿不到 T3 的 worktree 隔离与审批。
- **扩展直接写核心数据库**：绕过迁移与锁，上游改表结构即碎。

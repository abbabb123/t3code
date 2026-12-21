---
domain: team
updated: 2026-12-21
---

# 规格 delta · team 实体（P3）

完整规格见 `.anvil/specs/team/spec.md` 与 `.anvil/specs/team/design.md`。本文件记录本变更相对基线新增 / 收紧的条款。

## 新增实体

- `TeamCall`：临时编队主记录，`callerKind`（owner / bot / thread）+ `callerId` + `projectDir` + `status`（active / completed / degraded / escalated）+ `finishedAt`。
- `TeamMember`：编队成员，`kind`（thread / bot）+ `botId` + 执行器回填 `externalRef` + 状态机 + 回执。
- `TeamTask`：任务板条目，负责角色 / 指派成员 / 状态机 / 任务回执。
- `TeamEscalation`：升级记录，`reason`（member_failed / timeout / missing_receipt）+ `detail`。

## 新增规则

- 角色 md 必须含 `name / description / prompt / tools / permissionMode`；`model` 可空；`tools` 至少一项；正文追加进 prompt。
- 成员默认 thread；bot 成员必须带 `botId`，且扩展层不依赖 bot 线代码。
- 状态机：成员 `pending → in_progress → done | failed`；任务 `todo → in_progress → done | failed`；终态不可回退。
- 失败回执必须留升级记录并置 `escalated`；主动升级支持 `timeout / missing_receipt`。
- 编队无家目录、无跨次记忆；终态可查询，重复收口拒绝。

## 收紧的不变量

1. CLI 与 RPC 共享同一 service 入口，接线层不复制规则。
2. 核心 `server.ts / binCli.ts / storageCleanup*` 零改动，核心代码无 team 字样。
3. 持久化只进 ext.sqlite；执行器对接核心调度留 seam，本切片不伪造外部派发。

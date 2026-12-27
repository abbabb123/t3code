---
updated: 2026-12-21
---

# team-exec · 架构审查

**架构级别:** 架构
**审查者:** 独立复核子 Agent（独立只读交叉验收，非实现者）
**结论:** 有条件 PASS（0 blocking；独立交叉验收已回执；边界见下）
**blocking:** 0

- 前轮独立复核：**PASS**（0 blocking，7 条 nit），报告 `/home/user/Doubao/chats/38461209954002434/output/batch2/review-team.md`。
- 本轮独立交叉验收：**有条件 PASS（0 blocking / 8 条非阻塞 nit）** —— 只读核对 22 个文件全部在白名单、核心源码零改动、`pnpm-lock.yaml` 不入 diff；`team-core-l4.log` 1/1 PASS，断言 `externalRef=thread:team:<memberId>`、成员/任务 `done`、回执摘要与任务摘要一致；`teamCore` 六类核心服务缺任一返回 `undefined`、仅 `completed` 写 success 回执、超时/无项目/无模型/非完成态/异常均写失败回执、回执由 `collectWorkerReceipts` 收编；`web-p4-fix.patch` 与树内 `SectionPanel.tsx` diff 逐字一致、mbpm2 `result.json` 10 步 OK、0 console/page error。
- 验收后收口（按复核意见）：① 归档原始日志 `r11-final-units.log`（55 passed）、`r11-final-team-server.log`（11 passed）、`r11-final-oxlint.log`（0 errors / 5 既有 warnings）、`r11-final-tsgo-teamcore.log`（`teamCore.ts` 0 errors，保留传递依赖的既有基线错误）；② 成功回执 assistant 文本为空时占位由 `"completed"` 改为 `thread run completed with no assistant text`；③ `team-core-l4` 在最终代码上复跑 1/1 PASS（`r11-final-team-core-l4.log`，111.74s）。
- 本轮收口：核心线程派发已接。`apps/server/src/ext/teamCore.ts` 在 serve 进程上下文中用核心 Context 服务装配 `TeamExecutor`：`ProjectService.getByWorkspaceRoot` → `ProviderRegistry.getProviders` 按角色 `model` slug 匹配或 `resolveNewThreadModelSelection` 回退项目默认模型 → `ThreadLaunchService.launch` 起真实核心线程 → `ThreadManagementService.waitForThread` 等终态 → `OrchestratorV2.getThreadProjection` 读 assistant 文本 → `writeWorkerReceipt` 落盘 → 既有 `collectWorkerReceipts` 扫描收编。同步 `dispatch` 只分配 `thread:team:<memberId>` 并在后台起 Effect；最终状态以回执文件为准，任何异常 / 超时 / 无项目 / 无默认模型都写失败回执。
- 核心文件零改动：本轮 diff（相对 `origin/fork/main 3db86a3c49`）只触及 `apps/server/src/ext/`、`packages/ext/`、`apps/web/src/ext/`、`tests/`、`.anvil/`。`apps/server/src/ext/server.ts` 只把 `createCoreTeamExecutor` 传给 `team.form`，`teamExecutor` 参数保持可选。
- 真 serve L4：`tests/e2e/team-core-l4.e2e.test.ts` 1/1 PASS；单元回归 team / bot / team-server 56 passed。
- 断言补齐：退订 / PubSub subscriber 计数 / 扫描 loop stop 均有直接断言（`apps/server/src/ext/bot-wake.test.ts`、`packages/ext/src/service/team.test.ts`）；`recordBridgeReply` archived 无 prior 抛错测试（`bot.test.ts`）。
- 边界说明：`packages/ext` 仍不引用核心类型；核心服务引用只在 `apps/server/src/ext/` 薄接线层。`TeamDispatchInput` 新增 `projectDir` 字段供执行器解析项目。

## 边界核对

- 核心源码零改动；写域全部在白名单（`packages/ext/`、`apps/*/src/ext/`、`tests/`、`.anvil/`）。
- `TeamExecutor` 保持同步接口，不阻塞 `formTeam`；派活失败以失败回执进入统一回执 / 升级链路。
- `team.form` 在无核心服务的进程内（ext-only 测试 / CLI）行为不变（`createCoreTeamExecutor` 返回 `undefined`）。

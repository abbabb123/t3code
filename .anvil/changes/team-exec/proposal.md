# 变更提案 · team-exec

- 目标：补齐 P3 收尾——team 成员真实 worker 执行边界、超时/缺回执扫描调度、终态回执守卫与直接断言。
- 范围：`packages/ext/src/service/{team,teamWorker,teamWorkerRunner,teamScan}.ts`、对应测试、`apps/server/src/ext/{server,cli}.ts` 接线；核心 0 改动。

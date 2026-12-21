---
domain: team
updated: 2026-12-21
---

# team · 变更增量（team-exec）

- 执行边界：`createSubprocessWorkerExecutor` 每成员起真实 Node 子进程跑 `teamWorkerRunner`，指令落 `<stateDir>/ext/team-work/`、回执落 `<stateDir>/ext/team-receipts/`；非零退出码记 failed 回执不编造成功。
- 回执收编：`collectWorkerReceipts` 把落盘回执送入同一条 `submitReceipt` 链路；终态编队收到回执拒绝并抛 `TeamValidationError`。
- 扫描：`scanTeamTimeouts(stateDir, now, {timeoutMs, graceMs})` 幂等升级超时/缺回执；`startTeamScanLoop` 真实 `setInterval` 周期挂接；RPC `team.scan`、CLI `t3 ext team scan` 暴露。
- 错误映射：`TeamExecutorError` → 500 `team_executor_error`。

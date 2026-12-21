---
updated: 2026-12-21
---

# 验收记录 · bot-bridge

- 环境：vm 合并验证树 `t3code-wt-merged`，串行锁 `/tmp/t3-test-run.lock`，真 sqlite / 真子进程，无 mock 存储。
- 测试：合并树进程内 + Web 批量 13 文件 **154 passed / 0 failed**（174s，串行套锁，真实 sqlite / 真组件 SSR）；本次未在合并树重跑 L4 子进程 e2e 与类型检查。
- 覆盖：唤醒状态守卫；`bot_message_not_found` 404；审批二次决定 400；缺入参 400；核心不可用 503；桥接回执写回真实 sqlite；`bot update` CLI。
- 独立交叉验收：未完成——独立子 Agent 因预算截断停在 FAIL-HOLD（证据不足，未坐实缺陷；正面证据：核心零改动、AppSidebarLayout +2 行、bot 接真实 dispatch/stream、team worker 真子进程、web 仅调既有 RPC）。
- 未决：无 provider 凭证，活的核心 run 终态闭环未实测；消息无原生 threadId 时需先起线程（当前报 400）。

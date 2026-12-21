---
domain: bot
updated: 2026-12-21
---

# bot · 变更增量（bot-bridge）

- 唤醒：`wakeViaBridge` 先校验消息归属与可唤醒态（仅 pending 可唤醒，replied/archived/waking 抛 `BotValidationError`），再经桥接派发并把消息置 waking。
- 派发：消息命令映射为 `message.dispatch`（`createdBy: agent`、`creationSource: server`、`dispatchMode: start_immediately`）。
- 回执：`EventSinkV2.stream` 订阅 run 终态与 `run.output-submitted`，经 `recordBridgeReply` 写回原 inbound 消息（replied + receiptAt）。
- 错误映射：核心服务缺失 503 `bridge_unavailable`；派发失败 502 `bridge_dispatch_failed`；缺 threadId 400。
- CLI：新增 `t3 ext bot update` 子命令。

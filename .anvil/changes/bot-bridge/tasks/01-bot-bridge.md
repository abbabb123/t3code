# 卡 · bot 唤醒桥接与守卫

**验收证据承诺:** `packages/ext/src/bridge/bridge.test.ts`、`packages/ext/src/service/bot.test.ts`、`apps/server/src/ext/bot-server.test.ts`、`apps/server/src/ext/bot-cli.test.ts`

- 桥接适配器、唤醒守卫、RPC 直接断言（404/400/503→503 已消除）、CLI update；本轮修 503 根因、CLI wake 改显式拒绝、回执幂等与订阅释放。
- **Status:** todo — 503 已修且真 serve 已调用核心（有条件 PASS），端到端派发成功闭环未证明，保留待复核

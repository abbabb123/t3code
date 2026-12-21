# 变更提案 · bot-bridge

- 目标：补齐 P2 bot 收尾缺口——唤醒/回执接真实核心公开面（`OrchestratorV2.dispatch` / `EventSinkV2.stream`），收紧唤醒守卫并补 RPC 直接断言。
- 范围：扩展写域 `packages/ext/src/bridge/`、`packages/ext/src/service/bot.ts`、`apps/server/src/ext/{server,cli}.ts` 与对应测试；核心文件 0 改动。
- 真实边界：无 provider 凭证环境下不做活的 run 终态端到端，桥接适配器经接口注入接缝测试，回执写回用真 sqlite；缺口记入风险。

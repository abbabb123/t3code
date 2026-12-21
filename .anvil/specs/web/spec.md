---
updated: 2026-12-21
---

# web 域规格（P4 最小切片）

- 入口：`apps/web/src/ext/ExtSidebar.tsx`（经 `AppSidebarLayout.tsx` 单点挂载），不改上游顶级路由。
- 分区：工作区 / Bot / 团队调用；每区七态中适用状态齐备，错误同屏提示。
- 数据：只经 `/ext/rpc` 既有方法，web 侧 `rpc.ts` 负责信封与错误码映射。
- 交互契约基线见根 `DESIGN.md` 第 5 节；组件白名单与登记见第 6、8 节。

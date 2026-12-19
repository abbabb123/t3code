---
domain: worktree
updated: 2026-12-20
---

# worktree · 变更增量

## 新增 · 功能点「查看 worktree 详情」

- 做什么：按路径查看单个 worktree 的完整字段
- 怎么验：执行 `t3 ext worktree show <path> --json` → 返回含 `id` / `path` / `label` / `projectId` / `parentId` / `owner` / `protected` / `createdAt` 的对象；未登记路径 → 非零退出并输出 `worktree not found`

## 新增 · 功能点「修改 worktree 归属与父子」

- 做什么：更新已有 worktree 的 label / 项目 / 父子 / 归属
- 怎么验：执行 `t3 ext worktree set <path> --parent wt_x --owner bot_y` → `show --json` 的 `parentId` / `owner` 更新且其他字段不变；`--label ""` 被拒绝且记录不变

## 新增 · 功能点「扩展 RPC 管理 worktree」

- 做什么：客户端经扩展自有 RPC 路由调用 worktree 的 list / get / create / update / protect / remove
- 怎么验：已认证本机请求 `POST /ext/rpc` `{ "method": "worktree.create", "params": { "path": "<p>" } }` → `200 { "ok": true, "result": { "id": "wt_*", ... } }`，再请求 `worktree.list` → `result` 含该记录；未认证请求 → `401`；未知方法 → `404` 且 `{ "ok": false, "error": { "code": "unknown_method", ... } }`

## 新增 · 不变量「CLI 与 RPC 共用 service」

- 一句话：CLI 与扩展 RPC 的所有 worktree 读写都只经 `worktree-service`，不得绕过它直接调用 store。
- 怎么判：代码复核检查 `apps/server/src/ext/cli.ts` 与 `apps/server/src/ext/server.ts` 的导入与调用链无直接 store 读写。

## 新增 · 不变量「核心路由单点注册」

- 一句话：扩展 RPC 路由只在 `ext-host` 实现，核心 `server.ts` 只增一行注册，核心 diff 不出现 worktree 业务规则。
- 怎么判：核心预算闸与复核核对 `apps/server/src/server.ts` 只新增一行 `extRpcRouteLayer`，核心文件总数 / 行数仍 ≤5 文件 / ≤200 行。

## 新增 · 写域「worktree-service 与 ext-host」

- `packages/ext/src/service/worktree.ts`
- `apps/server/src/ext/server.ts`
- `apps/server/src/server.ts`
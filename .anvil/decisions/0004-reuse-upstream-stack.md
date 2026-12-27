---
updated: 2026-12-19
---

# 技术栈一律复用上游，缺的用 Node 内置能力补齐

## 背景

fork 要低成本跟随上游。引入第二套运行时、ORM、Web 框架或外部数据库，都会带来额外的依赖与迁移体系，上游升级时要同时维护两套工具链。扩展层需要的持久化与进程内能力，上游现有栈是否够用需要在阶段一·4 定下来。

## 选择

- 原有的全部复用上游：Node `^22.16`、`Effect 4.2.0`（含 `@effect/platform-node`、`@effect/cli`）、`pnpm 12.26.0`、`Vite 8.4.0`（vite-plus）、React `19.3.0`、`Tailwind CSS 4.3.3`、`shadcn/ui`。
- 上游没有的，用 Node 内置能力按最佳实践补：扩展库用 Node 内置 `node:sqlite`（`DatabaseSync` + WAL + 自管建表），不引 ORM。
- 不接入第三方外部服务；所有能力跑在本机 T3 server 与本地文件。

## 为什么

- 与上游同栈：上游升级 Node / Effect / Vite 时，扩展层跟随即可，无第二套版本矩阵。
- 零新增依赖：`node:sqlite` 由 Node 内置，不增加安装体积，也不影响云主机最小依赖安装。
- 故障面小：本地文件 + SQLite，没有外部服务的连通性与凭证问题。

## 放弃了什么

- **引入 ORM（如 Drizzle / Prisma）**：多一层 schema 与迁移工具，与效果有限的原型需求不匹配，也增加跟版与安装成本；当前用参数化 SQL 足够。
- **引入第二套 Web 框架或状态库**：与上游 `apps/web` 栈重复，违背「沿用上游」。
- **独立数据库服务（Postgres / Redis 等）**：本机单用户场景不需要，且引入运维、端口与备份负担；`ext.sqlite` 与核心 SQLite 同处 `stateDir` 即可。

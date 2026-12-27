# packages/ext — 扩展包规则（嵌套 AGENTS.md，只对 packages/ext/** 生效）

## 依赖方向（单向，不许倒）

`domain` ← `store` ← `server` ← `web` / `cli`

- `domain`：纯 TS 状态机与 schema；不碰 IO、不引用核心
- `store`：只依赖 domain；扩展库是 T3 用户数据目录下的 `ext/ext.sqlite`；核心表不引用，只存核心 id 字符串
- `server`：domain + store + 核心公开服务；不直接调 git / 进程
- `web` / `cli`：只走 RPC，不绕过 RPC 直读库

## 硬约束

- 核心代码里不出现 bot / team 字样；核心改动先登记 `fork/core-touches.md`
- 不改上游根 `AGENTS.md`；不碰核心迁移链；新字段一律可选带默认值
- 不提交密钥；单卡单提交，提交信息 `type(ext-<域>): 摘要 [变更名]`
- 流程走 anvil-six：变更夹在 `.anvil/changes/<变更>/`，域规格在 `.anvil/specs/<域>/`
- 上游代码规矩（`docs/internals` 先读、`vp` 验证命令、Hit every surface）在核心文件上仍然有效

## 研发流程与产物

- 阶段一（讨论定方案）：产出 `.anvil/overview.md` 第 1–10 章、根 `DESIGN.md`、`.anvil/decisions/`，原型代码留在项目内；阶段一没有 `changes/` 夹，提交用 `[原型]` / `[对齐框架]` 标签
- 阶段二（设计拆解）：认域写 `.anvil/specs/<域>/spec.md` + `design.md`；需求建 `.anvil/changes/<变更>/`（proposal、delta、tasks）
- 阶段三（开发验收）：单卡单提交；复核与验收由未参与实现的实例执行；测试走真环境，禁 mock

## 运行与测试

- 环境：Node 22 + pnpm；云主机只装 server 子集：`pnpm install --filter t3... --frozen-lockfile`
- 安装依赖会改 `pnpm-lock.yaml`（如 `@pnpm/exe`），属环境噪声，还原不提交
- 单测/集成：`vp test run <file> [-t "<name>"]`；原型期 CLI 冒烟：`node --experimental-strip-types apps/server/src/bin.ts <args>`
- 已知阻塞：`vp run check` 因 marketing 未装 astro 会失败；`effect-tsgo` 缺 linux 平台二进制。类型检查不可用时要如实写进 `overview.md` 第 5 章「待验」，禁止伪造绿或静音绕过

## 提交与预算

- 改动白名单：`packages/ext/`、`apps/*/src/ext/`、`fork/`、`.anvil/`、`tools/`、`hooks/`、`DESIGN.md`、`tests/`（fork 自建 L4 测试，决策 0006）
- 核心改动预算 ≤5 文件 / ≤200 行；新增核心触点先登记 `fork/core-touches.md`
- 提交标签：`[变更名]`（阶段二起）、`[原型]`（阶段一原型/脚手架）、`[对齐框架]`（流程资产）、`[小修]`（≤20 行且无语义改动）；禁止 `--no-verify`，受阻先记录原因与替代验证

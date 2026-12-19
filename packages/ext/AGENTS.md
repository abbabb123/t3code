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
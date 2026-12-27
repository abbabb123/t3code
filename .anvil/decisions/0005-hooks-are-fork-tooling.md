---
updated: 2026-12-20
---

# fork 自带仓库内工具（hooks/）计入自家白名单，不计核心改动预算

## 背景

决策 0001 的白名单只列了 `packages/ext/`、`apps/*/src/ext/`、`fork/`、`.anvil/`、`tools/`、`DESIGN.md`，遗漏了 `hooks/`。而 `hooks/commit-msg`（672 行）是本 fork 自带的提交闸，上游 `v0.1.17` 并没有这个目录。`fork/sync.sh` 按白名单算核心 diff 时把它算进核心，得出 4 文件 / 705 行的假超支，预算闸被自家工具卡死，与第 5 章「核心预算守住」的实测声明矛盾。

## 选择

- 白名单补 `hooks/`：`hooks/` 下文件是 fork 自带工具，不计核心改动预算，也不得承载业务逻辑。
- 核心预算只统计上游原有文件上的改动（当前实测 3 文件 / 33 行：`storageCleanup.ts` +10、`storageCleanup.test.ts` +18、`binCli.ts` +5）。
- 白名单在 `fork/sync.sh`、`fork/core-touches.md`、`packages/ext/AGENTS.md`、`overview.md` 四处保持同一份列表。

## 为什么

- 核心预算要量的是「跟上游 rebase 时可能冲突的自家改动」；自家仓库新增的工具文件上游根本没有，不可能冲突，计进去只会让闸恒红。
- `hooks/commit-msg` 是提交闸本身，放在仓库里随分支走、无需每人本机安装；把它移出仓库反而失去统一入口。

## 放弃了什么

- **把 hooks 算核心**：预算闸每次同步误报超支，等于预算保护失效。
- **把提交闸移出仓库放到各自本机**：失去仓库内统一入口与版本自包含。
- **为了压预算删短 commit-msg**：削弱提交闸校验，本末倒置。

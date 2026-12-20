#!/usr/bin/env bash
# fork/sync.sh — 把 fork/main rebase 到官方 stable tag，并做体检
# 用法：bash fork/sync.sh [tag] [--push]
#   不带 tag：取最新的非 nightly 标签（形如 v0.1.17）
#   --push：体检通过后 git push --force-with-lease origin fork/main
set -euo pipefail
cd "$(dirname "$0")/.."

TARGET=""
PUSH=0
for arg in "$@"; do
  case "$arg" in
    --push) PUSH=1 ;;
    -*) echo "unknown option: $arg" >&2; exit 2 ;;
    *) TARGET="$arg" ;;
  esac
done

MAX_FILES="${FORK_MAX_CORE_FILES:-5}"
MAX_LINES="${FORK_MAX_CORE_LINES:-200}"

if [ -n "$(git status --porcelain)" ]; then
  echo "工作区不干净，先提交或暂存再同步" >&2
  exit 1
fi

echo "== fetch upstream tags"
git fetch upstream --tags --prune

if [ -z "$TARGET" ]; then
  TARGET="$(git tag -l 'v[0-9]*' | grep -Ev -- '-' | sort -V | tail -1)"
fi
git rev-parse -q --verify "refs/tags/$TARGET" >/dev/null || { echo "找不到标签 $TARGET" >&2; exit 1; }

OLD_TIP="$(git rev-parse fork/main)"
OLD_BASE="$(git merge-base fork/main "$TARGET" || true)"

echo "== rebase fork/main -> $TARGET"
git switch fork/main
git rebase "$TARGET"

echo "== range-diff（补丁是否变形）"
if [ -n "$OLD_BASE" ] && [ "$OLD_TIP" != "$OLD_BASE" ]; then
  git range-diff "$OLD_BASE".."$OLD_TIP" "$TARGET"..fork/main
else
  echo "（fork/main 在旧基座上没有自家提交，跳过）"
fi

echo "== 核心改动预算"
CORE_FILES="$(git diff --name-only "$TARGET"..fork/main | grep -Ev '^(packages/ext/|apps/[^/]+/src/ext/|fork/|\.anvil/|tools/|hooks/|DESIGN\.md|tests/)' || true)"
if [ -z "$CORE_FILES" ]; then
  echo "核心改动：0 个文件"
else
  FILE_COUNT="$(printf '%s\n' "$CORE_FILES" | wc -l | tr -d ' ')"
  LINE_COUNT="$(git diff --numstat "$TARGET"..fork/main -- $(printf '%s\n' "$CORE_FILES" | tr '\n' ' ') | awk '{a+=$1+$2} END{print a+0}')"
  echo "核心改动：$FILE_COUNT 个文件，$LINE_COUNT 行（预算 ≤ $MAX_FILES 文件 / ≤ $MAX_LINES 行）"
  printf '%s\n' "$CORE_FILES" | sed 's/^/  - /'
  if [ "$FILE_COUNT" -gt "$MAX_FILES" ] || [ "$LINE_COUNT" -gt "$MAX_LINES" ]; then
    echo "超出预算：先跟 fork/core-touches.md 对账，别硬推" >&2
    exit 1
  fi
fi

if [ "$PUSH" -eq 1 ]; then
  echo "== push --force-with-lease origin fork/main"
  git push --force-with-lease origin fork/main
fi

echo "完成：fork/main -> $TARGET ($(git rev-parse --short fork/main))"
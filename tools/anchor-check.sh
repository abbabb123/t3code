#!/bin/sh
# L4 锚核对 —— 只做两件事：数覆盖（只报，不判红）· 抓失联（判红）
#
# 用法：放在项目 tools/anchor-check.sh，package.json 里
#     "gate:anchor": "sh tools/anchor-check.sh"
# 并把它串进 `check` 的最前面。**必须在本仓库根运行**（路径都相对仓库根）。
#
# 下面这行按项目实际的 L4 目录改（目录由项目 AGENTS.md「项目地图」声明）：
L4=tests/e2e
#
# ★ 改这个文件时别动这三处，动了会**静默**出错，不报错：
#   1. `export LC_ALL=C` —— 中文 locale 下 sort/comm 会把不同名字当重复吞掉、差集整体错位
#   2. `s/.*「\(.*\)」.*/\1/p` 里的 `\(` `\)` —— 那是捕获组。BSD sed 中段的 `$` 是字面量，
#      抄成 `「$.*$」` 会一个也匹配不到 → 13 个文件全「无名」，而它不报错
#   3. `s/\*\*//g` —— 那是去掉表格里的加粗记号。别当成乱码删掉或替换，
#      功能点名一旦加了 `**`，比对就会全部落空
# 判据：改完在**真实项目**上跑，覆盖表里的「有 E2E」必须和改之前一样。数变小了就是改坏了。
export LC_ALL=C
[ -d "$L4" ] || { echo "L4 目录不存在：$L4"; exit 1; }
T=$(mktemp -d); : > "$T/have"; : > "$T/bad"; : > "$T/spec.all"

for f in "$L4"/*; do
  n=$(head -5 "$f" | grep -m1 '功能点' | sed -n 's/.*「\(.*\)」.*/\1/p')
  if [ -z "$n" ]; then echo "无名  $f" >> "$T/bad"; else echo "$n" >> "$T/have"; fi
done
sort "$T/have" | uniq > "$T/have.s"

echo "域 / 功能点 / 有 E2E / 无 E2E"
total=0; covered=0
for SPEC in .anvil/specs/*/spec.md; do
  case "$SPEC" in */_template/*) continue;; esac
  d=$(basename "$(dirname "$SPEC")")
  sed -n '/^## 怎么验/,/^## 写域/p' "$SPEC" | awk -F'|' '/^\|/{print $2}' \
    | sed 's/\*\*//g;s/^ *//;s/ *$//' | grep -vE '^$|^-+$|^功能点$' | sort | uniq > "$T/spec"
  [ -s "$T/spec" ] || echo "空段  [$d]「怎么验」里一条功能点都没有" >> "$T/bad"
  cat "$T/spec" >> "$T/spec.all"
  n=$(wc -l < "$T/spec" | tr -d ' ')
  y=$(comm -12 "$T/spec" "$T/have.s" | wc -l | tr -d ' ')
  total=$((total + n)); covered=$((covered + y))
  printf '  %-12s %2s / %2s / %2s' "$d" "$n" "$y" "$((n - y))"
  if [ "$n" -gt "$y" ]; then
    printf '   %s' "$(comm -23 "$T/spec" "$T/have.s" | awk '{printf "%s%s", (NR>1?" · ":""), $0}')"
  fi
  echo
done
echo "  合计         $total / $covered / $((total - covered))"

sort "$T/spec.all" | uniq > "$T/spec.s"
comm -13 "$T/spec.s" "$T/have.s" | sed 's/^/孤儿  /' >> "$T/bad"

if [ -s "$T/bad" ]; then echo; cat "$T/bad"; rm -rf "$T"; exit 1; fi
rm -rf "$T"

// 功能点「列出 worktree」
// L4 真进程：独立 Node 子进程跑真实 CLI 入口 `bin.ts ext worktree list`，断言空库文本与有记录时的文本/JSON。
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { extDb, makeBaseDir, removeBaseDir, runExtWorktree } from "../helpers/extCliHelper.ts";

describe("ext worktree list (real subprocess)", () => {
  it("empty base dir prints no worktrees tracked; after add the record appears in text and JSON", () => {
    const baseDir = makeBaseDir();
    const wtDir = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-wt-")),
    );
    try {
      const empty = runExtWorktree(["list"], baseDir);
      expect(empty.exit).toBe(0);
      expect(empty.stdout).toBe("no worktrees tracked");

      const added = runExtWorktree(["add", wtDir], baseDir);
      expect(added.exit).toBe(0);
      expect(added.stdout).toContain(NodePath.basename(wtDir));

      const text = runExtWorktree(["list"], baseDir);
      expect(text.exit).toBe(0);
      expect(text.stdout).toContain(wtDir);

      const json = runExtWorktree(["list", "--json"], baseDir);
      expect(json.exit).toBe(0);
      const parsed = JSON.parse(json.stdout) as { worktrees: Array<{ path: string }> };
      expect(parsed.worktrees).toHaveLength(1);
      expect(parsed.worktrees[0]?.path).toBe(wtDir);
      expect(NodeFS.existsSync(extDb(baseDir))).toBe(true);
    } finally {
      removeBaseDir(baseDir);
      NodeFS.rmSync(wtDir, { recursive: true, force: true });
    }
  });
});

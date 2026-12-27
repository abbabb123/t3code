// 功能点「登记 worktree」
// L4 真进程：独立 Node 子进程跑真实 CLI `add`，断言输出 `wt_* <path>`，JSON 记录落库且 label 取路径末段。
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { makeBaseDir, removeBaseDir, runExtWorktree } from "../helpers/extCliHelper.ts";

describe("ext worktree add (real subprocess)", () => {
  it("add prints wt_<id> <path> and persists a record whose label defaults to the path tail", () => {
    const baseDir = makeBaseDir();
    const wtDir = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-wt-")),
    );
    try {
      const added = runExtWorktree(["add", wtDir], baseDir);
      expect(added.exit).toBe(0);
      expect(added.stdout).toMatch(/^wt_[a-z0-9]+ .*/);
      expect(added.stdout).toContain(wtDir);

      const json = runExtWorktree(["list", "--json"], baseDir);
      expect(json.exit).toBe(0);
      const parsed = JSON.parse(json.stdout) as {
        worktrees: Array<{ path: string; label: string }>;
      };
      expect(parsed.worktrees).toHaveLength(1);
      expect(parsed.worktrees[0]?.path).toBe(wtDir);
      expect(parsed.worktrees[0]?.label).toBe(NodePath.basename(wtDir));
    } finally {
      removeBaseDir(baseDir);
      NodeFS.rmSync(wtDir, { recursive: true, force: true });
    }
  });
});

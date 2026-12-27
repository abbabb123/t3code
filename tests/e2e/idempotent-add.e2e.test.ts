// 功能点「重复登记同一路径幂等」
// L4 真进程：独立 Node 子进程对同一路径 add 两次，断言返回同一 id、list 仍只有一条记录。
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { makeBaseDir, removeBaseDir, runExtWorktree } from "../helpers/extCliHelper.ts";

describe("ext worktree add idempotency (real subprocess)", () => {
  it("adding the same path twice returns the same id and keeps one record", () => {
    const baseDir = makeBaseDir();
    const wtDir = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-wt-")),
    );
    try {
      const first = runExtWorktree(["add", wtDir], baseDir);
      const second = runExtWorktree(["add", wtDir], baseDir);
      expect(first.exit).toBe(0);
      expect(second.exit).toBe(0);
      const firstId = first.stdout.split(" ")[0];
      const secondId = second.stdout.split(" ")[0];
      expect(secondId).toBe(firstId);

      const json = runExtWorktree(["list", "--json"], baseDir);
      expect(json.exit).toBe(0);
      const parsed = JSON.parse(json.stdout) as { worktrees: Array<{ id: string }> };
      expect(parsed.worktrees).toHaveLength(1);
      expect(parsed.worktrees[0]?.id).toBe(firstId);
    } finally {
      removeBaseDir(baseDir);
      NodeFS.rmSync(wtDir, { recursive: true, force: true });
    }
  });
});

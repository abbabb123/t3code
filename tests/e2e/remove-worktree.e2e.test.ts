// 功能点「删除登记记录」
// L4 真进程：独立 Node 子进程 `rm`，断言文本 `removed` / JSON `{ removed: true }`，list 不再含；未登记路径非零退出且 not found。
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { makeBaseDir, removeBaseDir, runExtWorktree } from "../helpers/extCliHelper.ts";

describe("ext worktree rm (real subprocess)", () => {
  it("rm removes the record; json reports removed:true; missing path exits non-zero with not found", () => {
    const baseDir = makeBaseDir();
    const textDir = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-wt-")),
    );
    const jsonDir = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-wt-")),
    );
    try {
      expect(runExtWorktree(["add", textDir], baseDir).exit).toBe(0);
      expect(runExtWorktree(["add", jsonDir], baseDir).exit).toBe(0);

      const removed = runExtWorktree(["rm", textDir], baseDir);
      expect(removed.exit).toBe(0);
      expect(removed.stdout).toBe("removed");

      const json = runExtWorktree(["rm", jsonDir, "--json"], baseDir);
      expect(json.exit).toBe(0);
      expect(JSON.parse(json.stdout)).toEqual({ removed: true });

      const list = runExtWorktree(["list"], baseDir);
      expect(list.exit).toBe(0);
      expect(list.stdout).toBe("no worktrees tracked");

      const missing = runExtWorktree(["rm", NodePath.join(baseDir, "missing-path")], baseDir);
      expect(missing.exit).not.toBe(0);
      expect(missing.stderr).toContain("worktree not found");
    } finally {
      removeBaseDir(baseDir);
      NodeFS.rmSync(textDir, { recursive: true, force: true });
      NodeFS.rmSync(jsonDir, { recursive: true, force: true });
    }
  }, 180_000);
});

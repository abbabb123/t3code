// 功能点「路径规范化与非法输入」
// L4 真进程：独立 Node 子进程驱动尾斜杠归一命中同一记录；空路径拒绝；未登记路径 protect 报 not found。
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { makeBaseDir, removeBaseDir, runExtWorktree } from "../helpers/extCliHelper.ts";

describe("ext path normalization and invalid input (real subprocess)", () => {
  it("trailing slash resolves to the same record; empty path and unknown protect reject", () => {
    const baseDir = makeBaseDir();
    const wtDir = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-wt-")),
    );
    try {
      const added = runExtWorktree(["add", `${wtDir}/`], baseDir);
      expect(added.exit).toBe(0);

      const normalized = runExtWorktree(["show", wtDir, "--json"], baseDir);
      expect(normalized.exit).toBe(0);
      const record = JSON.parse(normalized.stdout) as { path: string };
      expect(record.path).toBe(wtDir);

      const empty = runExtWorktree(["add", ""], baseDir);
      expect(empty.exit).not.toBe(0);

      const unknown = runExtWorktree(
        ["protect", NodePath.join(baseDir, "missing-protect")],
        baseDir,
      );
      expect(unknown.exit).not.toBe(0);
      expect(unknown.stderr).toContain("worktree not found");
    } finally {
      removeBaseDir(baseDir);
      NodeFS.rmSync(wtDir, { recursive: true, force: true });
    }
  });
});

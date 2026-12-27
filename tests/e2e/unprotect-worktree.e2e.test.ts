// 功能点「取消保护位并移出清单」
// L4 真进程：独立 Node 子进程 `unprotect`，断言记录 protected=false 且保护清单移除该路径。
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  makeBaseDir,
  protectionManifest,
  removeBaseDir,
  runExtWorktree,
} from "../helpers/extCliHelper.ts";

describe("ext worktree unprotect (real subprocess)", () => {
  it("unprotect clears the protected flag and removes the path from the manifest", () => {
    const baseDir = makeBaseDir();
    const wtDir = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-wt-")),
    );
    try {
      expect(runExtWorktree(["add", wtDir], baseDir).exit).toBe(0);
      expect(runExtWorktree(["protect", wtDir], baseDir).exit).toBe(0);

      const unprotected = runExtWorktree(["unprotect", wtDir], baseDir);
      expect(unprotected.exit).toBe(0);
      expect(unprotected.stdout).toContain("protected=false");

      const json = runExtWorktree(["show", wtDir, "--json"], baseDir);
      expect(json.exit).toBe(0);
      const record = JSON.parse(json.stdout) as { protected: boolean };
      expect(record.protected).toBe(false);

      const manifest = NodeFS.readFileSync(protectionManifest(baseDir), "utf8");
      expect(manifest.split("\n").includes(wtDir)).toBe(false);
    } finally {
      removeBaseDir(baseDir);
      NodeFS.rmSync(wtDir, { recursive: true, force: true });
    }
  });
});

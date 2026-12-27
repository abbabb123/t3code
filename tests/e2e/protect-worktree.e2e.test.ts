// 功能点「设保护位并写入清单」
// L4 真进程：独立 Node 子进程 `protect`，断言记录 protected=true 且保护清单落盘含该路径。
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

describe("ext worktree protect (real subprocess)", () => {
  it("protect marks the record protected and writes the path into the protection manifest", () => {
    const baseDir = makeBaseDir();
    const wtDir = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-wt-")),
    );
    try {
      const added = runExtWorktree(["add", wtDir], baseDir);
      expect(added.exit).toBe(0);

      const protected_ = runExtWorktree(["protect", wtDir], baseDir);
      expect(protected_.exit).toBe(0);
      expect(protected_.stdout).toContain("protected=true");

      const json = runExtWorktree(["show", wtDir, "--json"], baseDir);
      expect(json.exit).toBe(0);
      const record = JSON.parse(json.stdout) as { protected: boolean };
      expect(record.protected).toBe(true);

      const manifest = NodeFS.readFileSync(protectionManifest(baseDir), "utf8");
      expect(manifest.split("\n").includes(wtDir)).toBe(true);
    } finally {
      removeBaseDir(baseDir);
      NodeFS.rmSync(wtDir, { recursive: true, force: true });
    }
  });
});

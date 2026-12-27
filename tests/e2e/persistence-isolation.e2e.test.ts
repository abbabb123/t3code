// 功能点「扩展状态独立落库」
// L4 真进程：独立 Node 子进程在临时 --base-dir 跑 worktree 命令，断言记录写进 ext/ext.sqlite，核心 statev2.sqlite 不被 ext 触碰。
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { extDb, makeBaseDir, removeBaseDir, runExtWorktree } from "../helpers/extCliHelper.ts";

describe("ext state isolation (real subprocess)", () => {
  it("worktree records persist to ext.sqlite and do not create the core statev2.sqlite", () => {
    const baseDir = makeBaseDir();
    const wtDir = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-wt-")),
    );
    try {
      expect(runExtWorktree(["add", wtDir], baseDir).exit).toBe(0);

      expect(NodeFS.existsSync(extDb(baseDir))).toBe(true);
      const coreDb = NodePath.join(baseDir, "userdata", "statev2.sqlite");
      expect(NodeFS.existsSync(coreDb)).toBe(false);
    } finally {
      removeBaseDir(baseDir);
      NodeFS.rmSync(wtDir, { recursive: true, force: true });
    }
  });
});

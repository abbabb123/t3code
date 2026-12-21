// 功能点「一次调用 = 一个临时编队」
// L4 真进程：独立 Node 子进程跑真实 CLI `t3 ext team`，角色 md 落临时项目目录，
// 编队 / 回执 / 终态经真实子进程读写同一临时 base-dir 的 ext.sqlite。
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { makeBaseDir, removeBaseDir, runExtTeam } from "../helpers/extCliHelper.ts";

interface TeamView {
  readonly team: {
    readonly id: string;
    readonly status: string;
    readonly callerKind: string;
    readonly callerId: string;
  };
  readonly members: Array<{ readonly id: string; readonly status: string }>;
  readonly tasks: Array<{ readonly id: string; readonly status: string }>;
  readonly escalations: unknown[];
}

const BUILDER_MD = `---
name: builder
description: 实现改动
prompt: 你是实现工程师。
tools: [read, write]
permissionMode: write
---
`;

describe("ext team form (real subprocess)", () => {
  it("forms a team from project roles, records a success receipt and finishes completed", () => {
    const baseDir = makeBaseDir();
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-team-proj-"));
    const rolesDir = NodePath.join(projectDir, ".t3", "team", "roles");
    NodeFS.mkdirSync(rolesDir, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(rolesDir, "builder.md"), BUILDER_MD, "utf8");
    try {
      const roles = runExtTeam(["roles", "--project-dir", projectDir, "--json"], baseDir);
      expect(roles.exit).toBe(0);
      const rolesBody = JSON.parse(roles.stdout) as { roles: Array<{ name: string }> };
      expect(rolesBody.roles.map((role) => role.name)).toEqual(["builder"]);

      const formed = runExtTeam(
        [
          "form",
          "--project-dir",
          projectDir,
          "--caller-kind",
          "owner",
          "--caller-id",
          "owner-1",
          "--role",
          "builder",
          "--json",
        ],
        baseDir,
      );
      expect(formed.exit).toBe(0);
      const view = JSON.parse(formed.stdout) as TeamView;
      expect(view.team.id).toMatch(/^tm_[a-z0-9]+/);
      expect(view.team.status).toBe("active");
      expect(view.members).toHaveLength(1);
      expect(view.tasks).toHaveLength(1);

      const listed = runExtTeam(["list", "--json"], baseDir);
      expect(listed.exit).toBe(0);
      const listedBody = JSON.parse(listed.stdout) as { teams: Array<{ id: string }> };
      expect(listedBody.teams).toHaveLength(1);

      const member = view.members[0];
      const receipt = runExtTeam(
        [
          "receipt",
          view.team.id,
          member?.id ?? "",
          "--outcome",
          "success",
          "--summary",
          "改动完成",
          "--artifact",
          "build/a.txt",
          "--json",
        ],
        baseDir,
      );
      expect(receipt.exit).toBe(0);
      const receiptView = JSON.parse(receipt.stdout) as TeamView;
      expect(receiptView.members[0]?.status).toBe("done");
      expect(receiptView.tasks[0]?.status).toBe("done");

      const finished = runExtTeam(["finish", view.team.id, "--status", "completed", "--json"], baseDir);
      expect(finished.exit).toBe(0);
      const finishedBody = JSON.parse(finished.stdout) as { status: string };
      expect(finishedBody.status).toBe("completed");
    } finally {
      removeBaseDir(baseDir);
      NodeFS.rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it("a failing receipt escalates the team back to the caller", () => {
    const baseDir = makeBaseDir();
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-team-proj-"));
    const rolesDir = NodePath.join(projectDir, ".t3", "team", "roles");
    NodeFS.mkdirSync(rolesDir, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(rolesDir, "builder.md"), BUILDER_MD, "utf8");
    try {
      const formed = runExtTeam(
        [
          "form",
          "--project-dir",
          projectDir,
          "--caller-kind",
          "bot",
          "--caller-id",
          "bot-1",
          "--role",
          "builder",
          "--json",
        ],
        baseDir,
      );
      expect(formed.exit).toBe(0);
      const view = JSON.parse(formed.stdout) as TeamView;
      const member = view.members[0];

      const receipt = runExtTeam(
        [
          "receipt",
          view.team.id,
          member?.id ?? "",
          "--outcome",
          "failure",
          "--summary",
          "构建失败",
          "--json",
        ],
        baseDir,
      );
      expect(receipt.exit).toBe(0);
      const receiptView = JSON.parse(receipt.stdout) as TeamView;
      expect(receiptView.team.status).toBe("escalated");
      expect(receiptView.escalations).toHaveLength(1);
    } finally {
      removeBaseDir(baseDir);
      NodeFS.rmSync(projectDir, { recursive: true, force: true });
    }
  });
});

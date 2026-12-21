import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vite-plus/test";

import {
  escalateTeam,
  finishTeam,
  formTeam,
  getTeam,
  listRoles,
  listTeams,
  readRole,
  submitReceipt,
  updateTaskStatus,
  TeamNotFoundError,
  TeamRoleNotFoundError,
  TeamRoleValidationError,
  TeamValidationError,
  collectWorkerReceipts,
  type TeamExecutor,
} from "./team.ts";
import { createSubprocessWorkerExecutor, TeamExecutorError } from "./teamWorker.ts";
import { scanTeamTimeouts, startTeamScanLoop } from "./teamScan.ts";
import { openExtStore } from "../store/sqlite.ts";

function makeStateDir(): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-team-service-"));
}

function makeProjectDir(): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-team-project-"));
}

function writeRole(projectDir: string, name: string, raw: string): void {
  const dir = NodePath.join(projectDir, ".t3", "team", "roles");
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(dir, `${name}.md`), raw, "utf8");
}

const REVIEWER_MD = `---
name: reviewer
description: 审查代码改动
prompt: 你是代码审查员，只给意见。
tools: [read, grep, search]
model: claude-haiku
permissionMode: read
---
补充：关注错误处理边界。
`;

const BUILDER_MD = `---
name: builder
description: 实现改动
prompt: 你是实现工程师。
tools: [read, write, edit]
permissionMode: write
---
`;

const BAD_MD = `---
name: bad
description: 缺 prompt
tools: [read]
permissionMode: read
---
`;

describe("team-service", () => {
  it("listRoles parses valid definitions and collects invalid files", () => {
    const projectDir = makeProjectDir();
    writeRole(projectDir, "reviewer", REVIEWER_MD);
    writeRole(projectDir, "builder", BUILDER_MD);
    writeRole(projectDir, "bad", BAD_MD);

    const { roles, errors } = listRoles(projectDir);
    expect(roles.map((role) => role.name).sort()).toEqual(["builder", "reviewer"]);
    const reviewer = roles.find((role) => role.name === "reviewer");
    expect(reviewer?.tools).toEqual(["read", "grep", "search"]);
    expect(reviewer?.model).toEqual("claude-haiku");
    expect(reviewer?.permissionMode).toEqual("read");
    expect(reviewer?.prompt).toContain("补充：关注错误处理边界");
    const builder = roles.find((role) => role.name === "builder");
    expect(builder?.model).toBeNull();
    expect(errors).toHaveLength(1);
    expect(errors[0]?.file).toEqual("bad.md");
  });

  it("readRole resolves a role, throws not-found for missing file and validation for invalid frontmatter", () => {
    const projectDir = makeProjectDir();
    writeRole(projectDir, "reviewer", REVIEWER_MD);
    writeRole(projectDir, "bad", BAD_MD);

    const role = readRole(projectDir, "reviewer");
    expect(role.description).toEqual("审查代码改动");
    expect(() => readRole(projectDir, "missing")).toThrow(TeamRoleNotFoundError);
    expect(() => readRole(projectDir, "bad")).toThrow(TeamRoleValidationError);
  });

  it("formTeam creates an active team with pending members and one todo task per member", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "reviewer", REVIEWER_MD);
    writeRole(projectDir, "builder", BUILDER_MD);

    const view = formTeam(stateDir, {
      callerKind: "owner",
      callerId: "owner-1",
      projectDir,
      members: [{ roleName: "reviewer" }, { roleName: "builder" }],
    });

    expect(view.team.status).toEqual("active");
    expect(view.team.callerKind).toEqual("owner");
    expect(view.team.callerId).toEqual("owner-1");
    expect(view.members).toHaveLength(2);
    expect(view.members.every((member) => member.status === "pending")).toBe(true);
    expect(view.tasks).toHaveLength(2);
    expect(view.tasks.every((task) => task.status === "todo")).toBe(true);
    expect(view.escalations).toHaveLength(0);
    expect(listTeams(stateDir)).toHaveLength(1);
  });

  it("formTeam rejects bad caller kind, empty caller id, unknown role, and bot member without botId", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);

    expect(() =>
      formTeam(stateDir, {
        callerKind: "nobody",
        callerId: "x",
        projectDir,
        members: [{ roleName: "builder" }],
      }),
    ).toThrow(TeamValidationError);
    expect(() =>
      formTeam(stateDir, {
        callerKind: "owner",
        callerId: "   ",
        projectDir,
        members: [{ roleName: "builder" }],
      }),
    ).toThrow(TeamValidationError);
    expect(() =>
      formTeam(stateDir, {
        callerKind: "owner",
        callerId: "x",
        projectDir,
        members: [{ roleName: "ghost" }],
      }),
    ).toThrow(TeamRoleNotFoundError);
    expect(() =>
      formTeam(stateDir, {
        callerKind: "bot",
        callerId: "bot-1",
        projectDir,
        members: [{ roleName: "builder", kind: "bot" }],
      }),
    ).toThrow(TeamValidationError);
    expect(listTeams(stateDir)).toHaveLength(0);
  });

  it("a success receipt closes the member and its task, team stays active", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const view = formTeam(stateDir, {
      callerKind: "thread",
      callerId: "thread-9",
      projectDir,
      members: [{ roleName: "builder" }],
    });
    const member = view.members[0] as NonNullable<typeof view.members[number]>;
    const task = view.tasks[0] as NonNullable<typeof view.tasks[number]>;

    const receiptView = submitReceipt(stateDir, view.team.id, member.id, {
      outcome: "success",
      summary: "改动已完成",
      artifacts: ["build/artifact.txt"],
    });

    const doneMember = receiptView.members[0];
    expect(doneMember?.status).toEqual("done");
    expect(doneMember?.receipt?.outcome).toEqual("success");
    expect(doneMember?.receipt?.artifacts).toEqual(["build/artifact.txt"]);
    const doneTask = receiptView.tasks.find((entry) => entry.id === task.id);
    expect(doneTask?.status).toEqual("done");
    expect(doneTask?.receiptSummary).toEqual("改动已完成");
    expect(receiptView.team.status).toEqual("active");
    expect(receiptView.escalations).toHaveLength(0);
  });

  it("a failure receipt fails the member and task, records an escalation and escalates the team", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const view = formTeam(stateDir, {
      callerKind: "owner",
      callerId: "owner-1",
      projectDir,
      members: [{ roleName: "builder" }],
    });
    const member = view.members[0] as NonNullable<typeof view.members[number]>;

    const receiptView = submitReceipt(stateDir, view.team.id, member.id, {
      outcome: "failure",
      summary: "构建失败",
    });

    expect(receiptView.members[0]?.status).toEqual("failed");
    expect(receiptView.tasks[0]?.status).toEqual("failed");
    expect(receiptView.team.status).toEqual("escalated");
    expect(receiptView.escalations).toHaveLength(1);
    expect(receiptView.escalations[0]?.reason).toEqual("member_failed");
    expect(receiptView.escalations[0]?.memberId).toEqual(member.id);
  });

  it("updateTaskStatus follows the todo → in_progress → done machine and rejects terminal transitions", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const view = formTeam(stateDir, {
      callerKind: "owner",
      callerId: "owner-1",
      projectDir,
      members: [{ roleName: "builder" }],
    });
    const task = view.tasks[0] as NonNullable<typeof view.tasks[number]>;

    const started = updateTaskStatus(stateDir, view.team.id, task.id, "in_progress");
    expect(started.status).toEqual("in_progress");
    const done = updateTaskStatus(stateDir, view.team.id, task.id, "done");
    expect(done.status).toEqual("done");
    expect(() => updateTaskStatus(stateDir, view.team.id, task.id, "todo")).toThrow(
      TeamValidationError,
    );
  });

  it("escalateTeam records a timeout escalation and marks the team escalated", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const view = formTeam(stateDir, {
      callerKind: "owner",
      callerId: "owner-1",
      projectDir,
      members: [{ roleName: "builder" }],
    });

    const escalation = escalateTeam(stateDir, view.team.id, "timeout", "成员超过时限未回执");
    expect(escalation.reason).toEqual("timeout");
    const after = getTeam(stateDir, view.team.id);
    expect(after.team.status).toEqual("escalated");
    expect(after.escalations).toHaveLength(1);
  });

  it("finishTeam stamps a terminal status and rejects a second finish", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const view = formTeam(stateDir, {
      callerKind: "owner",
      callerId: "owner-1",
      projectDir,
      members: [{ roleName: "builder" }],
    });

    const finished = finishTeam(stateDir, view.team.id, "degraded");
    expect(finished.status).toEqual("degraded");
    expect(finished.finishedAt).not.toBeNull();
    expect(() => finishTeam(stateDir, view.team.id, "completed")).toThrow(TeamValidationError);
  });

  it("getTeam throws TeamNotFoundError for an unknown team id", () => {
    const stateDir = makeStateDir();
    expect(() => getTeam(stateDir, "tm_unknown")).toThrow(TeamNotFoundError);
  });

  it("an injected executor runs a real local script and stores its external ref", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const artifactDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-team-art-"));
    const executor: TeamExecutor = {
      dispatch(input) {
        const artifactPath = NodePath.join(artifactDir, `${input.memberId}.json`);
        const run = spawnSync(
          process.execPath,
          ["-e", `require('node:fs').writeFileSync(process.argv[1], JSON.stringify({memberId: process.argv[2]}))`, artifactPath, input.memberId],
          { encoding: "utf8" },
        );
        if ((run.status ?? 1) !== 0) throw new Error(run.stderr ?? "executor failed");
        return { externalRef: artifactPath };
      },
    };

    const view = formTeam(
      stateDir,
      {
        callerKind: "owner",
        callerId: "owner-1",
        projectDir,
        members: [{ roleName: "builder" }],
      },
      executor,
    );

    const member = view.members[0];
    expect(member?.externalRef).toContain(".json");
    expect(NodeFS.existsSync(member?.externalRef ?? "")).toBe(true);
  });

  it("creates the four team tables alongside the shared ext tables", () => {
    const stateDir = makeStateDir();
    const store = openExtStore(stateDir);
    try {
      const tables = store.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as unknown as ReadonlyArray<{ readonly name: string }>;
      expect(tables.map((table) => table.name)).toEqual([
        "ext_bot",
        "ext_bot_approval",
        "ext_bot_message",
        "ext_team",
        "ext_team_escalation",
        "ext_team_member",
        "ext_team_task",
        "ext_worktree",
      ]);
    } finally {
      store.close();
    }
  });

  it("keeps team state isolated per stateDir", () => {
    const firstDir = makeStateDir();
    const secondDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);

    formTeam(firstDir, {
      callerKind: "owner",
      callerId: "owner-1",
      projectDir,
      members: [{ roleName: "builder" }],
    });
    expect(listTeams(firstDir)).toHaveLength(1);
    expect(listTeams(secondDir)).toHaveLength(0);
  });

  it("a finished team rejects any further receipt and keeps the member untouched", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const view = formTeam(stateDir, {
      callerKind: "owner",
      callerId: "owner-1",
      projectDir,
      members: [{ roleName: "builder" }],
    });
    finishTeam(stateDir, view.team.id, "completed");
    const member = view.members[0] as NonNullable<typeof view.members[number]>;

    expect(() =>
      submitReceipt(stateDir, view.team.id, member.id, { outcome: "success", summary: "改动完成" }),
    ).toThrow(TeamValidationError);
    const after = getTeam(stateDir, view.team.id);
    expect(after.members[0]?.status).toEqual("pending");
    expect(after.members[0]?.receipt).toBeNull();
  });

  it("an escalated team rejects a second receipt", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const view = formTeam(stateDir, {
      callerKind: "owner",
      callerId: "owner-1",
      projectDir,
      members: [{ roleName: "builder" }],
    });
    const member = view.members[0] as NonNullable<typeof view.members[number]>;

    submitReceipt(stateDir, view.team.id, member.id, { outcome: "failure", summary: "构建失败" });
    expect(() =>
      submitReceipt(stateDir, view.team.id, member.id, { outcome: "success", summary: "又好了" }),
    ).toThrow(TeamValidationError);
    const after = getTeam(stateDir, view.team.id);
    expect(after.team.status).toEqual("escalated");
    expect(after.members[0]?.status).toEqual("failed");
  });

  it("an explicit task with no matching member stays unassigned and is not closed by a member receipt", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    writeRole(projectDir, "reviewer", REVIEWER_MD);
    const view = formTeam(stateDir, {
      callerKind: "owner",
      callerId: "owner-1",
      projectDir,
      members: [{ roleName: "builder" }],
      tasks: [{ title: "review the diff", roleName: "reviewer" }],
    });
    const task = view.tasks[0] as NonNullable<typeof view.tasks[number]>;
    expect(task.assigneeMemberId).toBeNull();
    const member = view.members[0] as NonNullable<typeof view.members[number]>;

    submitReceipt(stateDir, view.team.id, member.id, { outcome: "success", summary: "实现完成" });
    const after = getTeam(stateDir, view.team.id);
    const openTask = after.tasks[0] as NonNullable<typeof after.tasks[number]>;
    expect(openTask.assigneeMemberId).toBeNull();
    expect(openTask.status).toEqual("todo");
  });

  it("scan fails an undispatched timed-out member with a timeout escalation, idempotent on the second pass", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const view = formTeam(stateDir, {
      callerKind: "owner",
      callerId: "owner-1",
      projectDir,
      members: [{ roleName: "builder" }],
    });

    const report = scanTeamTimeouts(stateDir, new Date().toISOString(), { timeoutMs: 0, graceMs: 0 });
    expect(report.membersFailed).toEqual(1);
    expect(report.escalations).toHaveLength(1);
    expect(report.escalations[0]?.reason).toEqual("timeout");
    const after = getTeam(stateDir, view.team.id);
    expect(after.team.status).toEqual("escalated");
    expect(after.members[0]?.status).toEqual("failed");

    const second = scanTeamTimeouts(stateDir, new Date().toISOString(), { timeoutMs: 0, graceMs: 0 });
    expect(second.escalations).toHaveLength(0);
    expect(second.membersFailed).toEqual(0);
  });

  it("scan records missing_receipt for a dispatched member without an on-disk receipt", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const executor: TeamExecutor = {
      dispatch: () => ({ externalRef: "thread://member-1" }),
    };
    const view = formTeam(
      stateDir,
      {
        callerKind: "owner",
        callerId: "owner-1",
        projectDir,
        members: [{ roleName: "builder" }],
      },
      executor,
    );
    expect(view.members[0]?.externalRef).toEqual("thread://member-1");

    const report = scanTeamTimeouts(stateDir, new Date().toISOString(), { timeoutMs: 0, graceMs: 0 });
    expect(report.escalations).toHaveLength(1);
    expect(report.escalations[0]?.reason).toEqual("missing_receipt");
    const after = getTeam(stateDir, view.team.id);
    expect(after.team.status).toEqual("escalated");
    expect(after.members[0]?.status).toEqual("failed");
  });

  it("rejects invalid receipt outcome, empty summary, invalid escalation reason and finish status", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const view = formTeam(stateDir, {
      callerKind: "owner",
      callerId: "owner-1",
      projectDir,
      members: [{ roleName: "builder" }],
    });
    const member = view.members[0] as NonNullable<typeof view.members[number]>;

    expect(() =>
      submitReceipt(stateDir, view.team.id, member.id, { outcome: "maybe", summary: "x" }),
    ).toThrow(TeamValidationError);
    expect(() =>
      submitReceipt(stateDir, view.team.id, member.id, { outcome: "success", summary: "   " }),
    ).toThrow(TeamValidationError);
    expect(() => escalateTeam(stateDir, view.team.id, "nope", "x")).toThrow(TeamValidationError);
    expect(() => finishTeam(stateDir, view.team.id, "pending")).toThrow(TeamValidationError);
  });

  it("the subprocess executor runs a real local command and ingests its on-disk receipt", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const artifactDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-team-art-"));
    const marker = NodePath.join(artifactDir, "marker.txt");
    const executor = createSubprocessWorkerExecutor({
      stateDir,
      argv: [
        process.execPath,
        "-e",
        `const fs=require('node:fs'); fs.writeFileSync(process.argv[1], 'ok'); console.log('ok')`,
        marker,
      ],
    });

    const view = formTeam(
      stateDir,
      {
        callerKind: "owner",
        callerId: "owner-1",
        projectDir,
        members: [{ roleName: "builder" }],
      },
      executor,
    );
    const member = view.members[0] as NonNullable<typeof view.members[number]>;
    expect(member.externalRef).toContain(".json");
    expect(NodeFS.existsSync(marker)).toBe(true);

    const collected = collectWorkerReceipts(stateDir);
    expect(collected.ingested).toEqual(1);
    const after = getTeam(stateDir, view.team.id);
    expect(after.members[0]?.status).toEqual("done");
    expect(after.members[0]?.receipt?.summary).toEqual("ok");
  });

  it("an executor dispatch failure propagates as TeamExecutorError without persisting a team", () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const executor: TeamExecutor = {
      dispatch() {
        throw new TeamExecutorError("worker spawn failed: boom");
      },
    };

    expect(() =>
      formTeam(
        stateDir,
        {
          callerKind: "owner",
          callerId: "owner-1",
          projectDir,
          members: [{ roleName: "builder" }],
        },
        executor,
      ),
    ).toThrow(TeamExecutorError);
    expect(listTeams(stateDir)).toHaveLength(0);
  });

  it("the scan loop fires a real timed scan and escalates a timed-out team", async () => {
    const stateDir = makeStateDir();
    const projectDir = makeProjectDir();
    writeRole(projectDir, "builder", BUILDER_MD);
    const view = formTeam(stateDir, {
      callerKind: "owner",
      callerId: "owner-1",
      projectDir,
      members: [{ roleName: "builder" }],
    });

    const errors: unknown[] = [];
    const handle = startTeamScanLoop({
      stateDir,
      intervalMs: 40,
      timeoutMs: 0,
      graceMs: 0,
      onError: (error) => errors.push(error),
    });
    await new Promise((resolve) => setTimeout(resolve, 160));

    const after = getTeam(stateDir, view.team.id);
    expect(after.team.status).toEqual("escalated");
    expect(after.escalations.length).toBeGreaterThan(0);
    handle.stop();
    expect(handle.isStopped()).toBe(true);
    const second = formTeam(stateDir, {
      callerKind: "owner",
      callerId: "owner-2",
      projectDir,
      members: [{ roleName: "builder" }],
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    const afterStop = getTeam(stateDir, second.team.id);
    expect(afterStop.team.status).toEqual("active");
    expect(afterStop.escalations).toHaveLength(0);
    expect(errors).toEqual([]);
  });
});

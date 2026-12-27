import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  parseRoleMarkdown,
  snapshotRole,
  deriveTeamFlowStatus,
  projectTeamFlowView,
  summarizeTeamFlow,
  type TeamFlowIndex,
  type TeamFlowRunDetail,
} from "../domain/team.ts";
import { openExtStore } from "../store/sqlite.ts";
import {
  getTeamFlowRecord,
  listRoles,
  listTeamFlowRecords,
  prepareTeamFlowStart,
  recordTeamFlowRun,
  type PreparedTeamFlowStart,
  TeamRoleNotFoundError,
  TeamRoleValidationError,
  TeamValidationError,
} from "./team.ts";

function makeStateDir(): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-team-flow-state-"));
}

function makeProjectDir(): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-team-flow-project-"));
}

function writeRole(projectDir: string, name: string, raw: string): void {
  const dir = NodePath.join(projectDir, ".t3", "team", "roles");
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(dir, `${name}.md`), raw, "utf8");
}

const PLANNER_MD = `---
name: planner
description: 规划方案
prompt: 你是规划师。
tools: [read, grep]
runtimeMode: approval-required
interactionMode: plan
modelInstance: local
model: deepseek-chat
modelOptions: [{"id":"reasoningEffort","value":"high"}]
---
补充：先出规格再动手。
`;

const BUILDER_MD = `---
name: builder
description: 实现改动
prompt: 你是工程师。
tools: [read, write]
runtimeMode: auto
---
`;

const REVIEWER_MD = `---
name: reviewer
description: 审查改动
prompt: 你是审查员。
tools: [read, grep]
runtimeMode: auto-accept-edits
---
`;

const LEGACY_MD = `---
name: legacy
description: 旧角色
prompt: 旧提示。
tools: [read]
permissionMode: read
---
`;

const BAD_PROMPT_MD = `---
name: bad
description: 缺 prompt
tools: [read]
runtimeMode: auto
---
`;

describe("parseRoleMarkdown", () => {
  it("parses new fields and appends body to prompt", () => {
    const role = parseRoleMarkdown("roles/planner.md", PLANNER_MD);
    expect(role.name).toEqual("planner");
    expect(role.description).toEqual("规划方案");
    expect(role.prompt).toEqual("你是规划师。\n\n补充：先出规格再动手。");
    expect(role.tools).toEqual(["read", "grep"]);
    expect(role.runtimeMode).toEqual("approval-required");
    expect(role.interactionMode).toEqual("plan");
    expect(role.model).toEqual({
      instanceId: "local",
      model: "deepseek-chat",
      options: [{ id: "reasoningEffort", value: "high" }],
    });
    expect(role.sourcePath).toEqual("roles/planner.md");
  });

  it("defaults interactionMode and null model when absent", () => {
    const role = parseRoleMarkdown("roles/builder.md", BUILDER_MD);
    expect(role.interactionMode).toEqual("default");
    expect(role.model).toBeNull();
    expect(role.runtimeMode).toEqual("auto");
  });

  it("errors when runtimeMode is missing or invalid, naming the field and allowed values", () => {
    expect(() => parseRoleMarkdown("roles/legacy.md", LEGACY_MD)).toThrow(/runtimeMode/);
    expect(() => parseRoleMarkdown("roles/legacy.md", LEGACY_MD)).toThrow(
      /full-access, auto, auto-accept-edits, approval-required/,
    );
    expect(() =>
      parseRoleMarkdown(
        "roles/weird.md",
        "---\nname: weird\ndescription: x\nprompt: x\ntools: [read]\nruntimeMode: maybe\n---\n",
      ),
    ).toThrow(/runtimeMode/);
  });

  it("requires name, description, prompt and a non-empty tools list", () => {
    expect(() => parseRoleMarkdown("roles/bad.md", BAD_PROMPT_MD)).toThrow("prompt");
    expect(() =>
      parseRoleMarkdown(
        "roles/no-tools.md",
        "---\nname: no-tools\ndescription: x\nprompt: x\nruntimeMode: auto\n---\n",
      ),
    ).toThrow("tools");
    expect(() =>
      parseRoleMarkdown(
        "roles/empty-tools.md",
        "---\nname: empty-tools\ndescription: x\nprompt: x\ntools: []\nruntimeMode: auto\n---\n",
      ),
    ).toThrow("tools");
  });

  it("requires modelInstance and model to be given together", () => {
    expect(() =>
      parseRoleMarkdown(
        "roles/one-model.md",
        "---\nname: one-model\ndescription: x\nprompt: x\ntools: [read]\nruntimeMode: auto\nmodelInstance: local\n---\n",
      ),
    ).toThrow(/modelInstance/);
    expect(() =>
      parseRoleMarkdown(
        "roles/one-model.md",
        "---\nname: one-model\ndescription: x\nprompt: x\ntools: [read]\nruntimeMode: auto\nmodel: deepseek-chat\n---\n",
      ),
    ).toThrow(/model/);
  });

  it("rejects modelOptions without model, bad JSON, and malformed items", () => {
    expect(() =>
      parseRoleMarkdown(
        "roles/opts-no-model.md",
        '---\nname: opts-no-model\ndescription: x\nprompt: x\ntools: [read]\nruntimeMode: auto\nmodelOptions: [{"id":"a","value":"b"}]\n---\n',
      ),
    ).toThrow("modelOptions");
    expect(() =>
      parseRoleMarkdown(
        "roles/opts-bad-json.md",
        "---\nname: opts-bad-json\ndescription: x\nprompt: x\ntools: [read]\nruntimeMode: auto\nmodelInstance: local\nmodel: m\nmodelOptions: not-json\n---\n",
      ),
    ).toThrow("modelOptions");
    expect(() =>
      parseRoleMarkdown(
        "roles/opts-bad-item.md",
        '---\nname: opts-bad-item\ndescription: x\nprompt: x\ntools: [read]\nruntimeMode: auto\nmodelInstance: local\nmodel: m\nmodelOptions: [{"id":"a"}]\n---\n',
      ),
    ).toThrow("modelOptions");
  });

  it("rejects an invalid interactionMode", () => {
    expect(() =>
      parseRoleMarkdown(
        "roles/im.md",
        "---\nname: im\ndescription: x\nprompt: x\ntools: [read]\nruntimeMode: auto\ninteractionMode: edit\n---\n",
      ),
    ).toThrow("interactionMode");
  });

  it("snapshotRole keeps only snapshot fields", () => {
    const role = parseRoleMarkdown("roles/planner.md", PLANNER_MD);
    const snapshot = snapshotRole(role);
    expect(snapshot).toEqual({
      name: "planner",
      prompt: role.prompt,
      tools: ["read", "grep"],
      runtimeMode: "approval-required",
      interactionMode: "plan",
      model: role.model,
    });
  });
});

describe("deriveTeamFlowStatus", () => {
  const cases: ReadonlyArray<readonly [string, number, string]> = [
    ["running", 0, "active"],
    ["running", 4, "active"],
    ["waiting", 1, "waiting_approval"],
    ["waiting", 3, "waiting_approval"],
    ["waiting", 0, "active"],
    ["paused", 2, "escalated"],
    ["completed", 0, "completed"],
    ["stopped", 0, "stopped"],
    ["skipped", 0, "skipped"],
    ["cancelled", 0, "cancelled"],
    ["unknown-status", 0, "unknown"],
    ["", 0, "unknown"],
  ];

  for (const [runStatus, openQuestions, expected] of cases) {
    it(`maps ${runStatus} (openQuestions=${openQuestions}) → ${expected}`, () => {
      expect(deriveTeamFlowStatus(runStatus, openQuestions)).toEqual(expected);
    });
  }
});

describe("projections", () => {
  const index: TeamFlowIndex = {
    teamId: "tm_abc12345",
    runId: "run-1",
    flow: "feature-dev",
    projectDir: "/repo",
    callerKind: "owner",
    callerId: "web",
    createdAt: "2026-01-01T00:00:00.000Z",
  };

  const detail: TeamFlowRunDetail = {
    status: "waiting",
    title: "实现登录",
    detail: null,
    result: null,
    startedAt: "2026-01-01T00:01:00.000Z",
    endedAt: null,
    steps: [
      {
        name: "plan",
        kind: "agent",
        status: "done",
        attempts: 1,
        detail: null,
        threadId: "thread-1",
        startedAt: "2026-01-01T00:01:00.000Z",
        endedAt: "2026-01-01T00:02:00.000Z",
      },
    ],
    questions: [
      {
        name: "release",
        title: "审查已完成，是否继续？",
        kind: "team-gate",
        choices: ["继续", "暂停"],
        askedAt: "2026-01-01T00:03:00.000Z",
      },
    ],
  };

  it("projectTeamFlowView derives status from questions and passes through detail", () => {
    const view = projectTeamFlowView(index, detail);
    expect(view.status).toEqual("waiting_approval");
    expect(view.title).toEqual("实现登录");
    expect(view.detail).toBeNull();
    expect(view.startedAt).toEqual("2026-01-01T00:01:00.000Z");
    expect(view.endedAt).toBeNull();
    expect(view.result).toBeNull();
    expect(view.steps).toHaveLength(1);
    expect(view.questions).toHaveLength(1);
    expect(view.runId).toEqual("run-1");
  });

  it("summarizeTeamFlow returns unknown/nulls when run is missing", () => {
    const summary = summarizeTeamFlow(index, undefined, 0);
    expect(summary.status).toEqual("unknown");
    expect(summary.title).toBeNull();
    expect(summary.detail).toBeNull();
    expect(summary.startedAt).toBeNull();
    expect(summary.endedAt).toBeNull();
  });

  it("summarizeTeamFlow maps waiting with zero open questions to active", () => {
    const summary = summarizeTeamFlow(index, { ...detail, questions: [] }, 0);
    expect(summary.status).toEqual("active");
    expect(summary.title).toEqual("实现登录");
  });
});

describe("prepareTeamFlowStart", () => {
  function makeRoles(projectDir: string): {
    readonly planner: string;
    readonly builder: string;
    readonly reviewer: string;
  } {
    writeRole(projectDir, "planner", PLANNER_MD);
    writeRole(projectDir, "builder", BUILDER_MD);
    writeRole(projectDir, "reviewer", REVIEWER_MD);
    return { planner: "planner", builder: "builder", reviewer: "reviewer" };
  }

  it("prepares payload with three snapshots and default idempotency key", () => {
    const projectDir = makeProjectDir();
    const roles = makeRoles(projectDir);

    const prepared = prepareTeamFlowStart({
      callerKind: "owner",
      callerId: "web",
      projectDir,
      task: "实现登录",
      roles,
    });

    expect(prepared.flow).toEqual("feature-dev");
    expect(prepared.workflow).toEqual("team-feature-dev");
    expect(prepared.teamId).toMatch(/^tm_[0-9a-f]{8}$/);
    expect(prepared.payload.teamId).toEqual(prepared.teamId);
    expect(prepared.payload.projectDir).toEqual(NodePath.resolve(projectDir));
    expect(prepared.payload.task).toEqual("实现登录");
    expect(prepared.payload.roles.planner.name).toEqual("planner");
    expect(prepared.payload.roles.planner.runtimeMode).toEqual("approval-required");
    expect(prepared.payload.roles.planner.interactionMode).toEqual("plan");
    expect(prepared.payload.roles.builder.model).toBeNull();
    expect(prepared.payload.roles.reviewer.runtimeMode).toEqual("auto-accept-edits");
    expect(prepared.idempotencyKey).toEqual(`team-flow:${prepared.teamId}`);
    expect(() => new Date(prepared.createdAt).toISOString()).not.toThrow();
  });

  it("uses a trimmed provided idempotency key", () => {
    const projectDir = makeProjectDir();
    const roles = makeRoles(projectDir);
    const prepared = prepareTeamFlowStart({
      callerKind: "bot",
      callerId: "bot-1",
      projectDir,
      task: "改文案",
      roles,
      idempotencyKey: "  custom-key ",
    });
    expect(prepared.idempotencyKey).toEqual("custom-key");
  });

  it("rejects an unknown flow", () => {
    const projectDir = makeProjectDir();
    const roles = makeRoles(projectDir);
    expect(() =>
      prepareTeamFlowStart({
        flow: "nope",
        callerKind: "owner",
        callerId: "x",
        projectDir,
        task: "t",
        roles,
      }),
    ).toThrow(/unknown team flow "nope" \(available: feature-dev\)/);
  });

  it("rejects bad callerKind, empty callerId, empty projectDir and empty task", () => {
    const projectDir = makeProjectDir();
    const roles = makeRoles(projectDir);
    expect(() =>
      prepareTeamFlowStart({ callerKind: "nobody", callerId: "x", projectDir, task: "t", roles }),
    ).toThrow(TeamValidationError);
    expect(() =>
      prepareTeamFlowStart({ callerKind: "owner", callerId: "  ", projectDir, task: "t", roles }),
    ).toThrow(TeamValidationError);
    expect(() =>
      prepareTeamFlowStart({
        callerKind: "owner",
        callerId: "x",
        projectDir: "   ",
        task: "t",
        roles,
      }),
    ).toThrow(TeamValidationError);
    expect(() =>
      prepareTeamFlowStart({ callerKind: "owner", callerId: "x", projectDir, task: "   ", roles }),
    ).toThrow(TeamValidationError);
  });

  it("rejects missing, empty and extra role slots", () => {
    const projectDir = makeProjectDir();
    makeRoles(projectDir);
    expect(() =>
      prepareTeamFlowStart({
        callerKind: "owner",
        callerId: "x",
        projectDir,
        task: "t",
        roles: { planner: "planner", builder: "builder" },
      }),
    ).toThrow("roles.reviewer is required");
    expect(() =>
      prepareTeamFlowStart({
        callerKind: "owner",
        callerId: "x",
        projectDir,
        task: "t",
        roles: { planner: "planner", builder: "builder", reviewer: "  " },
      }),
    ).toThrow("roles.reviewer is required");
    expect(() =>
      prepareTeamFlowStart({
        callerKind: "owner",
        callerId: "x",
        projectDir,
        task: "t",
        roles: { planner: "planner", builder: "builder", reviewer: "reviewer", ghost: "x" },
      }),
    ).toThrow(TeamValidationError);
  });

  it("rejects a role name that looks like a path", () => {
    const projectDir = makeProjectDir();
    makeRoles(projectDir);
    expect(() =>
      prepareTeamFlowStart({
        callerKind: "owner",
        callerId: "x",
        projectDir,
        task: "t",
        roles: { planner: "../evil", builder: "builder", reviewer: "reviewer" },
      }),
    ).toThrow(TeamValidationError);
    expect(() =>
      prepareTeamFlowStart({
        callerKind: "owner",
        callerId: "x",
        projectDir,
        task: "t",
        roles: { planner: "a/b", builder: "builder", reviewer: "reviewer" },
      }),
    ).toThrow(TeamValidationError);
  });

  it("throws TeamRoleNotFoundError when the role file is missing", () => {
    const projectDir = makeProjectDir();
    makeRoles(projectDir);
    expect(() =>
      prepareTeamFlowStart({
        callerKind: "owner",
        callerId: "x",
        projectDir,
        task: "t",
        roles: { planner: "ghost", builder: "builder", reviewer: "reviewer" },
      }),
    ).toThrow(TeamRoleNotFoundError);
  });

  it("wraps a parse failure as TeamRoleValidationError with the role name prefixed", () => {
    const projectDir = makeProjectDir();
    makeRoles(projectDir);
    writeRole(projectDir, "bad", BAD_PROMPT_MD);
    expect(() =>
      prepareTeamFlowStart({
        callerKind: "owner",
        callerId: "x",
        projectDir,
        task: "t",
        roles: { planner: "bad", builder: "builder", reviewer: "reviewer" },
      }),
    ).toThrow(/role "bad":/);
    expect(() =>
      prepareTeamFlowStart({
        callerKind: "owner",
        callerId: "x",
        projectDir,
        task: "t",
        roles: { planner: "bad", builder: "builder", reviewer: "reviewer" },
      }),
    ).toThrow(TeamRoleValidationError);
  });
});

describe("record / list / get", () => {
  function preparedLike(overrides: Partial<PreparedTeamFlowStart>): PreparedTeamFlowStart {
    return {
      teamId: "tm_test0001",
      flow: "feature-dev",
      workflow: "team-feature-dev",
      projectDir: "/repo",
      callerKind: "owner",
      callerId: "web",
      createdAt: "2026-01-01T00:00:00.000Z",
      idempotencyKey: "team-flow:tm_test0001",
      payload: {
        teamId: "tm_test0001",
        projectDir: "/repo",
        task: "t",
        roles: {
          planner: {
            name: "planner",
            prompt: "p",
            tools: [],
            runtimeMode: "auto",
            interactionMode: "default",
            model: null,
          },
          builder: {
            name: "builder",
            prompt: "b",
            tools: [],
            runtimeMode: "auto",
            interactionMode: "default",
            model: null,
          },
          reviewer: {
            name: "reviewer",
            prompt: "r",
            tools: [],
            runtimeMode: "auto",
            interactionMode: "default",
            model: null,
          },
        },
      },
      ...overrides,
    };
  }

  it("reuses the existing row on the same runId and does not duplicate it", () => {
    const stateDir = makeStateDir();
    const prepared = preparedLike({});
    const first = recordTeamFlowRun(stateDir, prepared, "run-1");
    const second = recordTeamFlowRun(stateDir, prepared, "run-1");
    expect(second.teamId).toEqual(first.teamId);
    expect(listTeamFlowRecords(stateDir)).toHaveLength(1);
  });

  it("lists records by createdAt DESC and resolves by teamId or runId", () => {
    const stateDir = makeStateDir();
    recordTeamFlowRun(
      stateDir,
      preparedLike({
        teamId: "tm_old0001",
        createdAt: "2026-01-01T00:00:00.000Z",
        payload: { ...preparedLike({}).payload, teamId: "tm_old0001" },
      }),
      "run-old",
    );
    recordTeamFlowRun(
      stateDir,
      preparedLike({
        teamId: "tm_new0002",
        createdAt: "2026-01-02T00:00:00.000Z",
        payload: { ...preparedLike({}).payload, teamId: "tm_new0002" },
      }),
      "run-new",
    );

    const list = listTeamFlowRecords(stateDir);
    expect(list.map((entry) => entry.teamId)).toEqual(["tm_new0002", "tm_old0001"]);

    expect(getTeamFlowRecord(stateDir, "tm_new0002")?.runId).toEqual("run-new");
    expect(getTeamFlowRecord(stateDir, "run-old")?.teamId).toEqual("tm_old0001");
    expect(getTeamFlowRecord(stateDir, "tm_missing")).toBeUndefined();
  });
});

describe("listRoles", () => {
  it("returns empty when projectDir is blank or the roles directory does not exist", () => {
    expect(listRoles("   ")).toEqual({ roles: [], errors: [] });
    expect(listRoles(makeProjectDir())).toEqual({ roles: [], errors: [] });
  });

  it("sorts valid roles by name and collects broken files into errors", () => {
    const projectDir = makeProjectDir();
    writeRole(projectDir, "reviewer", REVIEWER_MD);
    writeRole(projectDir, "builder", BUILDER_MD);
    writeRole(projectDir, "legacy", LEGACY_MD);

    const { roles, errors } = listRoles(projectDir);
    expect(roles.map((role) => role.name)).toEqual(["builder", "reviewer"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.file).toEqual("legacy.md");
    expect(errors[0]?.message).toContain("runtimeMode");
  });
});

describe("schema", () => {
  it("creates only ext_team_flow and no old team tables", () => {
    const stateDir = makeStateDir();
    const store = openExtStore(stateDir);
    try {
      const tables = store.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as unknown as ReadonlyArray<{ readonly name: string }>;
      const names = tables.map((table) => table.name);
      expect(names).toContain("ext_team_flow");
      expect(names).not.toContain("ext_team");
      expect(names).not.toContain("ext_team_member");
      expect(names).not.toContain("ext_team_task");
      expect(names).not.toContain("ext_team_escalation");
    } finally {
      store.close();
    }
  });
});

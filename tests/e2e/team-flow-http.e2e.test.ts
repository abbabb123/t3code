// 功能点「单轨 Workflows 团队 · 固定流程 plan→implement→review→闸门」
// L4 真进程 HTTP：esbuild 打包真实入口 → 独立 Node 子进程 `serve` 监听真实端口，
// 经 POST /ext/rpc 走真实 sqlite 与真 Workflows 引擎；CLI 子进程复用同一运行中服务器。
// 覆盖：认证/scope、Workflows 关闭、已开启但未注册流程、完整 L4（dev-replay provider +
// 真 workflow 脚本，失败暂停投影 escalated、幂等、CLI 一致、重启耐久）、旧编队方法下线。
// 不 mock 自身业务代码；仅 dev-replay 是既有 dev provider。子进程与临时目录在 finally 回收。
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vite-plus/test";

import {
  REPO_ROOT,
  SERVER_CWD,
  bundleEntry,
  issueToken,
  makeBaseDir,
  removeBaseDir,
  removeBundle,
  runCli,
  startServe,
  type LiveServer,
} from "../helpers/extHttpServer.ts";

const READ_SCOPE = "orchestration:read";
const OPERATE_SCOPE = "orchestration:operate";
const SCOPES = [READ_SCOPE, OPERATE_SCOPE];

interface RpcFailure {
  readonly ok: false;
  readonly error: { readonly code: string; readonly message: string };
}

interface TeamFlowStepView {
  readonly name: string;
  readonly kind: string;
  readonly status: string;
  readonly detail: string | null;
}

interface TeamFlowView {
  readonly teamId: string;
  readonly runId: string;
  readonly flow: string;
  readonly status: string;
  readonly title: string | null;
  readonly detail: string | null;
  readonly steps: ReadonlyArray<TeamFlowStepView>;
  readonly questions: ReadonlyArray<{ readonly name: string }>;
  readonly result: unknown;
}

interface RolesResult {
  readonly roles: ReadonlyArray<{ readonly name: string }>;
  readonly errors: ReadonlyArray<{ readonly file: string; readonly message: string }>;
}

async function rpcCall(
  baseUrl: string,
  token: string | undefined,
  body: unknown,
): Promise<{ readonly status: number; readonly body: unknown }> {
  const res = await fetch(`${baseUrl}/ext/rpc`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed };
}

function writeSettings(baseDir: string, settings: Record<string, unknown>): void {
  NodeFS.mkdirSync(NodePath.join(baseDir, "userdata"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(baseDir, "userdata", "settings.json"),
    JSON.stringify(settings, null, 2),
    "utf8",
  );
}

function replayProviderSettings(): Record<string, unknown> {
  const replayAgent = NodePath.resolve(SERVER_CWD, "scripts", "dev-replay-agent.ts");
  return {
    defaultModelSelection: { instanceId: "devReplay", model: "multi-turn" },
    providerInstances: {
      devReplay: {
        displayName: "Replay (dev)",
        driver: "acpRegistry",
        enabled: true,
        config: {
          source: "local",
          commandPath: process.execPath,
          commandArgs: [replayAgent],
        },
      },
    },
    workflowsEnabled: true,
  };
}

function writeRoleFile(rolesDir: string, fileName: string, markdown: string): void {
  NodeFS.mkdirSync(rolesDir, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(rolesDir, fileName), markdown, "utf8");
}

const ROLE_MARKDOWN: Readonly<Record<string, string>> = {
  "planner.md": `---
name: planner
description: 拆解任务给出计划规格
prompt: 先把任务拆成可执行的计划规格。
tools: [read, grep]
runtimeMode: auto
interactionMode: plan
---
`,
  "builder.md": `---
name: builder
description: 按计划实现改动
prompt: 按计划规格修改代码，完成后给实现总结。
tools: [read, edit, grep]
runtimeMode: auto-accept-edits
---
`,
  "reviewer.md": `---
name: reviewer
description: 评审实现并挑阻塞问题
prompt: 只挑阻塞性问题，给出 blocking 数量与意见。
tools: [read, grep]
runtimeMode: approval-required
interactionMode: plan
---
`,
  // 旧字段 permissionMode 已忽略；缺 runtimeMode 必须在解析错误里点名 runtimeMode。
  "legacy.md": `---
name: legacy
description: 遗留权限模式角色
prompt: 遗留角色。
tools: [read]
permissionMode: write
---
`,
};

function makeProjectDir(): string {
  const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-team-proj-"));
  const git = (args: ReadonlyArray<string>) =>
    spawnSync("git", args, { cwd: projectDir, encoding: "utf8" });
  git(["init", "--quiet", "--initial-branch=main"]);
  NodeFS.writeFileSync(NodePath.join(projectDir, "README.md"), "team fixture\n", "utf8");
  git(["add", "--all"]);
  git([
    "-c",
    "user.name=E2E",
    "-c",
    "user.email=e2e@example.invalid",
    "commit",
    "--quiet",
    "-m",
    "init",
  ]);
  return projectDir;
}

/** CLI --json 的 JSON 之外可能夹带信息日志；从首个 `{` 按花括号配平截取首个 JSON 对象。 */
function parseCliJson<T>(stdout: string): T {
  const start = stdout.indexOf("{");
  if (start < 0) throw new Error(`CLI stdout has no JSON object: ${stdout.slice(-300)}`);
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < stdout.length; i += 1) {
    const char = stdout[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return JSON.parse(stdout.slice(start, i + 1)) as T;
    }
  }
  throw new Error(`CLI stdout JSON is unbalanced: ${stdout.slice(-300)}`);
}

async function waitFor<T>(
  label: string,
  probe: () => Promise<T | undefined>,
  timeoutMs = 180_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

describe("team flows over a real served subprocess", () => {
  it("unauthenticated 401, read-only operate 403, read-only reads 200", async () => {
    const baseDir = makeBaseDir();
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-team-proj-"));
    writeRoleFile(
      NodePath.join(projectDir, ".t3", "team", "roles"),
      "planner.md",
      ROLE_MARKDOWN["planner.md"]!,
    );
    writeSettings(baseDir, { workflowsEnabled: true });
    bundleEntry();
    let server: LiveServer | undefined;
    try {
      server = await startServe(baseDir);

      const unauthed = await rpcCall(server.baseUrl, undefined, {
        method: "team.flow.list",
        params: {},
      });
      expect(unauthed.status).toBe(401);
      expect((unauthed.body as RpcFailure).error.code).toBe("unauthenticated");

      const readToken = issueToken(baseDir, [READ_SCOPE]);
      const forbidden = await rpcCall(server.baseUrl, readToken, {
        method: "team.flow.form",
        params: {
          callerKind: "owner",
          callerId: "scope-read",
          projectDir,
          task: "scope probe",
          roles: { planner: "planner", builder: "builder", reviewer: "reviewer" },
        },
      });
      expect(forbidden.status).toBe(403);
      expect((forbidden.body as RpcFailure).error.code).toBe("insufficient_scope");

      const roles = await rpcCall(server.baseUrl, readToken, {
        method: "team.roles",
        params: { projectDir },
      });
      expect(roles.status).toBe(200);

      const listed = await rpcCall(server.baseUrl, readToken, {
        method: "team.flow.list",
        params: {},
      });
      expect(listed.status).toBe(200);
    } finally {
      await server?.kill();
      removeBaseDir(baseDir);
      NodeFS.rmSync(projectDir, { recursive: true, force: true });
      removeBundle();
    }
  }, 180_000);

  it("workflows disabled: flow calls 400 workflows_disabled, roles still 200", async () => {
    const baseDir = makeBaseDir();
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-team-proj-"));
    // 角色校验先于服务开关判断：先放齐合法角色，才能走到 disabled 闸门。
    const disabledRolesDir = NodePath.join(projectDir, ".t3", "team", "roles");
    for (const [fileName, markdown] of Object.entries(ROLE_MARKDOWN)) {
      if (fileName === "legacy.md") continue;
      writeRoleFile(disabledRolesDir, fileName, markdown);
    }
    // 不写 workflowsEnabled：默认关闭。
    bundleEntry();
    let server: LiveServer | undefined;
    try {
      server = await startServe(baseDir);
      const token = issueToken(baseDir, SCOPES);

      const form = await rpcCall(server.baseUrl, token, {
        method: "team.flow.form",
        params: {
          callerKind: "owner",
          callerId: "disabled-probe",
          projectDir,
          task: "should not start",
          roles: { planner: "planner", builder: "builder", reviewer: "reviewer" },
        },
      });
      expect(form.status).toBe(400);
      expect((form.body as RpcFailure).error.code).toBe("workflows_disabled");

      const listed = await rpcCall(server.baseUrl, token, { method: "team.flow.list", params: {} });
      expect(listed.status).toBe(400);
      expect((listed.body as RpcFailure).error.code).toBe("workflows_disabled");

      const got = await rpcCall(server.baseUrl, token, {
        method: "team.flow.get",
        params: { id: "tm_x" },
      });
      // 关闭态 get 同样先过 disabled 闸门：不得先落到 404 team_flow_not_found。
      expect(got.status).toBe(400);
      expect((got.body as RpcFailure).error.code).toBe("workflows_disabled");

      const roles = await rpcCall(server.baseUrl, token, {
        method: "team.roles",
        params: { projectDir },
      });
      expect(roles.status).toBe(200);
    } finally {
      await server?.kill();
      removeBaseDir(baseDir);
      NodeFS.rmSync(projectDir, { recursive: true, force: true });
      removeBundle();
    }
  }, 180_000);

  it("workflows enabled but no registered flow: form 404 team_flow_not_registered", async () => {
    const baseDir = makeBaseDir();
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-team-proj-"));
    const rolesDir = NodePath.join(projectDir, ".t3", "team", "roles");
    for (const [fileName, markdown] of Object.entries(ROLE_MARKDOWN)) {
      if (fileName === "legacy.md") continue;
      writeRoleFile(rolesDir, fileName, markdown);
    }
    writeSettings(baseDir, { workflowsEnabled: true });
    const emptyWorkflows = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-wf-empty-"));
    bundleEntry();
    let server: LiveServer | undefined;
    try {
      server = await startServe(baseDir, { env: { T3CODE_WORKFLOWS: emptyWorkflows } });
      const token = issueToken(baseDir, SCOPES);

      const form = await rpcCall(server.baseUrl, token, {
        method: "team.flow.form",
        params: {
          callerKind: "owner",
          callerId: "unregistered-probe",
          projectDir,
          task: "should not start",
          roles: { planner: "planner", builder: "builder", reviewer: "reviewer" },
        },
      });
      expect(form.status).toBe(404);
      expect((form.body as RpcFailure).error.code).toBe("team_flow_not_registered");
    } finally {
      await server?.kill();
      removeBaseDir(baseDir);
      NodeFS.rmSync(projectDir, { recursive: true, force: true });
      NodeFS.rmSync(emptyWorkflows, { recursive: true, force: true });
      removeBundle();
    }
  }, 180_000);

  it("full L4: real serve + dev-replay + real workflow script, escalated, idempotent, CLI-consistent, durable", async () => {
    const baseDir = makeBaseDir();
    const projectDir = makeProjectDir();
    const rolesDir = NodePath.join(projectDir, ".t3", "team", "roles");
    for (const [fileName, markdown] of Object.entries(ROLE_MARKDOWN)) {
      writeRoleFile(rolesDir, fileName, markdown);
    }
    const workflowsDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-wf-"));
    NodeFS.copyFileSync(
      NodePath.join(REPO_ROOT, "fork", "workflows", "team-feature-dev.ts"),
      NodePath.join(workflowsDir, "team-feature-dev.ts"),
    );
    writeSettings(baseDir, replayProviderSettings());
    bundleEntry();
    let server: LiveServer | undefined;
    try {
      server = await startServe(baseDir, {
        devUrl: "http://127.0.0.1:5199",
        env: { T3_DEV_REPLAY_MAX_DELAY_MS: "0", T3CODE_WORKFLOWS: workflowsDir },
      });
      const token = issueToken(baseDir, SCOPES);

      const added = runCli(baseDir, ["project", "add", projectDir, "--title", "team-project"]);
      const projectId = /Added project (\S+)/.exec(added.stdout)?.[1];
      expect(projectId).toBeTruthy();

      // devReplay 首次探针完成前只广告占位模型；重试到 multi-turn 可用。
      let warmThreadId: string | undefined;
      const startDeadline = Date.now() + 90_000;
      let lastErr = "";
      while (Date.now() < startDeadline && warmThreadId === undefined) {
        const started = runCli(
          baseDir,
          [
            "thread",
            "start",
            projectId!,
            "warmup",
            "--title",
            "warmup",
            "--provider",
            "devReplay",
            "--model",
            "multi-turn",
            "--wait",
            "--json",
          ],
          { allowExit: [0, 1, 2], env: { T3_DEV_REPLAY_MAX_DELAY_MS: "0" } },
        );
        if (started.status === 0) {
          warmThreadId = parseCliJson<{ threadId?: string }>(started.stdout).threadId;
        } else {
          lastErr = started.stderr.slice(-500);
          await new Promise((resolve) => setTimeout(resolve, 1_500));
        }
      }
      expect(warmThreadId, `thread start failed: ${lastErr}`).toBeTruthy();

      // 角色解析：三个合法角色 + legacy 缺 runtimeMode 报错。
      const roles = await rpcCall(server.baseUrl, token, {
        method: "team.roles",
        params: { projectDir },
      });
      expect(roles.status).toBe(200);
      const rolesBody = roles.body as { result: RolesResult };
      expect(rolesBody.result.roles.map((role) => role.name).sort()).toEqual([
        "builder",
        "planner",
        "reviewer",
      ]);
      const legacyError = rolesBody.result.errors.find((entry) => entry.file === "legacy.md");
      expect(legacyError).toBeTruthy();
      expect(legacyError!.message).toContain("runtimeMode");

      // 非法入参：legacy 作 planner、缺 reviewer、角色名不存在。
      const legacyForm = await rpcCall(server.baseUrl, token, {
        method: "team.flow.form",
        params: {
          callerKind: "owner",
          callerId: "e2e",
          projectDir,
          task: "legacy planner",
          roles: { planner: "legacy", builder: "builder", reviewer: "reviewer" },
        },
      });
      expect(legacyForm.status).toBe(400);
      expect((legacyForm.body as RpcFailure).error.message).toContain("runtimeMode");

      const missingSlot = await rpcCall(server.baseUrl, token, {
        method: "team.flow.form",
        params: {
          callerKind: "owner",
          callerId: "e2e",
          projectDir,
          task: "missing reviewer",
          roles: { planner: "planner", builder: "builder" },
        },
      });
      expect(missingSlot.status).toBe(400);
      expect((missingSlot.body as RpcFailure).error.code).toBe("invalid_request");

      const unknownRole = await rpcCall(server.baseUrl, token, {
        method: "team.flow.form",
        params: {
          callerKind: "owner",
          callerId: "e2e",
          projectDir,
          task: "ghost role",
          roles: { planner: "ghost", builder: "builder", reviewer: "reviewer" },
        },
      });
      expect(unknownRole.status).toBe(404);
      expect((unknownRole.body as RpcFailure).error.code).toBe("team_role_not_found");

      // 合法三角色起流程。
      const formed = await rpcCall(server.baseUrl, token, {
        method: "team.flow.form",
        params: {
          callerKind: "owner",
          callerId: "e2e",
          projectDir,
          task: "给列表加一个导出按钮",
          roles: { planner: "planner", builder: "builder", reviewer: "reviewer" },
          idempotencyKey: "e2e-idem-1",
        },
      });
      expect(formed.status).toBe(200);
      const view = (formed.body as { result: TeamFlowView }).result;
      expect(view.teamId).toMatch(/^tm_[0-9a-f]{8}$/);
      expect(view.runId.length).toBeGreaterThan(0);
      expect(view.flow).toBe("feature-dev");

      // dev-replay 不提交 t3_submit_output：plan 初始 + 两次纠偏后失败，run paused → escalated。
      const escalated = await waitFor("team flow escalated", async () => {
        const fetched = await rpcCall(server.baseUrl, token, {
          method: "team.flow.get",
          params: { id: view.teamId },
        });
        if (fetched.status !== 200) return undefined;
        const current = (fetched.body as { result: TeamFlowView }).result;
        if (current.status !== "escalated") return undefined;
        return current;
      });
      const planStep = escalated.steps.find((step) => step.name === "plan");
      expect(planStep).toBeTruthy();
      expect(planStep!.status).toBe("failed");
      expect((planStep!.detail ?? "").trim().length).toBeGreaterThan(0);
      expect((escalated.detail ?? "").trim().length).toBeGreaterThan(0);

      // list 含该流程；按 runId 也能取到同一条。
      const listed = await rpcCall(server.baseUrl, token, { method: "team.flow.list", params: {} });
      expect(listed.status).toBe(200);
      const teams = (listed.body as { result: { teams: ReadonlyArray<{ teamId: string }> } }).result
        .teams;
      expect(teams.map((team) => team.teamId)).toContain(view.teamId);

      const byRunId = await rpcCall(server.baseUrl, token, {
        method: "team.flow.get",
        params: { id: view.runId },
      });
      expect(byRunId.status).toBe(200);
      const byRunIdView = (byRunId.body as { result: TeamFlowView }).result;
      expect(byRunIdView.teamId).toBe(view.teamId);
      expect(byRunIdView.runId).toBe(view.runId);

      // 原生 Workflows 视图可见。
      const nativeShow = runCli(baseDir, ["workflow", "show", view.runId, "--json"]);
      expect(nativeShow.stdout).toContain(view.runId);
      expect(nativeShow.stdout).toContain("team-feature-dev");
      const nativeList = runCli(baseDir, ["workflow", "list", "--json"]);
      expect(nativeList.stdout).toContain(view.runId);

      // 幂等：同一 key 再发一次，返回同一 teamId / runId，list 不新增第二条。
      const beforeCount = teams.length;
      const idempotent = await rpcCall(server.baseUrl, token, {
        method: "team.flow.form",
        params: {
          callerKind: "owner",
          callerId: "e2e",
          projectDir,
          task: "给列表加一个导出按钮",
          roles: { planner: "planner", builder: "builder", reviewer: "reviewer" },
          idempotencyKey: "e2e-idem-1",
        },
      });
      expect(idempotent.status).toBe(200);
      const idempotentView = (idempotent.body as { result: TeamFlowView }).result;
      expect(idempotentView.teamId).toBe(view.teamId);
      expect(idempotentView.runId).toBe(view.runId);
      const listedAgain = await rpcCall(server.baseUrl, token, {
        method: "team.flow.list",
        params: {},
      });
      const teamsAgain = (
        listedAgain.body as { result: { teams: ReadonlyArray<{ teamId: string }> } }
      ).result.teams;
      expect(teamsAgain.length).toBe(beforeCount);
      expect(teamsAgain.map((team) => team.teamId)).toContain(view.teamId);

      // CLI 与 RPC 一致。
      const cliList = runCli(baseDir, ["ext", "team", "list", "--json"]);
      const cliTeams = parseCliJson<{ teams: ReadonlyArray<{ teamId: string }> }>(cliList.stdout);
      expect(cliTeams.teams.map((team) => team.teamId)).toContain(view.teamId);
      const cliShow = runCli(baseDir, ["ext", "team", "show", view.teamId, "--json"]);
      const cliShowView = parseCliJson<TeamFlowView>(cliShow.stdout);
      expect(cliShowView.teamId).toBe(view.teamId);
      expect(cliShowView.runId).toBe(view.runId);
      expect(cliShowView.status).toBe("escalated");
      const cliRoles = runCli(baseDir, [
        "ext",
        "team",
        "roles",
        "--project-dir",
        projectDir,
        "--json",
      ]);
      const cliRolesBody = parseCliJson<RolesResult>(cliRoles.stdout);
      expect(cliRolesBody.roles.map((role) => role.name).sort()).toEqual([
        "builder",
        "planner",
        "reviewer",
      ]);
      expect(cliRolesBody.errors.some((entry) => entry.file === "legacy.md")).toBe(true);

      // 没有运行中服务器时，ext team 命令明确报错。
      const coldBaseDir = makeBaseDir();
      try {
        const cold = runCli(coldBaseDir, ["ext", "team", "list", "--json"], { allowExit: [1] });
        expect(cold.status).toBe(1);
        expect(cold.stderr).toContain("No running T3 Code server");
      } finally {
        removeBaseDir(coldBaseDir);
      }

      // 重启耐久：同一 baseDir 重新拉起，仍读到同一条 escalated 投影。
      await server.kill();
      server = await startServe(baseDir, {
        devUrl: "http://127.0.0.1:5199",
        env: { T3_DEV_REPLAY_MAX_DELAY_MS: "0", T3CODE_WORKFLOWS: workflowsDir },
      });
      const afterRestart = await rpcCall(server.baseUrl, token, {
        method: "team.flow.get",
        params: { id: view.teamId },
      });
      expect(afterRestart.status).toBe(200);
      const afterRestartView = (afterRestart.body as { result: TeamFlowView }).result;
      expect(afterRestartView.teamId).toBe(view.teamId);
      expect(afterRestartView.runId).toBe(view.runId);
      expect(afterRestartView.status).toBe("escalated");
    } finally {
      await server?.kill();
      removeBaseDir(baseDir);
      NodeFS.rmSync(projectDir, { recursive: true, force: true });
      NodeFS.rmSync(workflowsDir, { recursive: true, force: true });
      removeBundle();
    }
  }, 420_000);

  it("legacy hand-formed methods are gone: unknown_method 404", async () => {
    const baseDir = makeBaseDir();
    writeSettings(baseDir, { workflowsEnabled: true });
    bundleEntry();
    let server: LiveServer | undefined;
    try {
      server = await startServe(baseDir);
      const token = issueToken(baseDir, SCOPES);
      for (const method of [
        "team.form",
        "team.list",
        "team.get",
        "team.updateTask",
        "team.receipt",
        "team.escalate",
        "team.finish",
        "team.scan",
      ]) {
        const res = await rpcCall(server.baseUrl, token, { method, params: {} });
        expect(res.status).toBe(404);
        expect((res.body as RpcFailure).error.code).toBe("unknown_method");
      }
    } finally {
      await server?.kill();
      removeBaseDir(baseDir);
      removeBundle();
    }
  }, 180_000);
});

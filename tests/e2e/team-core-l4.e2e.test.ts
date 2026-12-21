// 功能点「team 成员接核心线程派发」
// L4 真进程 HTTP：真实 serve（dev-replay provider）中建真实项目与团队角色文件，
// 经 POST /ext/rpc team.form 编队：成员被派发到核心真实线程（externalRef = thread:team:*），
// 核心 run 跑完后写成员回执，扫描循环收编为成员 done / 任务 done，回执摘要为核心 assistant 文本。
// 不使用任何 mock 存储或注入桥接；无付费模型依赖（Replay dev provider）。
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vite-plus/test";

import {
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

interface RpcSuccess {
  readonly ok: true;
  readonly result: unknown;
}

interface TeamMemberView {
  readonly id: string;
  readonly roleName: string;
  readonly kind: string;
  readonly externalRef: string | null;
  readonly status: string;
  readonly receipt: { readonly outcome: string; readonly summary: string } | null;
}

interface TeamView {
  readonly team: { readonly id: string; readonly status: string };
  readonly members: ReadonlyArray<TeamMemberView>;
  readonly tasks: ReadonlyArray<{ readonly status: string; readonly receiptSummary: string | null }>;
}

const SCOPES = ["orchestration:read", "orchestration:operate"];

function rpc(baseUrl: string, token: string, body: unknown) {
  return fetch(`${baseUrl}/ext/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

async function waitFor<T>(
  label: string,
  probe: () => Promise<T | undefined>,
  timeoutMs = 120_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

describe("team member core thread dispatch over a real served subprocess", () => {
  it("dispatches a member into a real core thread and collects its terminal receipt through the scan loop", async () => {
    const baseDir = makeBaseDir();
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-team-proj-"));
    const git = (args: ReadonlyArray<string>) =>
      spawnSync("git", args, { cwd: projectDir, encoding: "utf8" });
    git(["init", "--quiet", "--initial-branch=main"]);
    NodeFS.writeFileSync(NodePath.join(projectDir, "README.md"), "team fixture\n", "utf8");
    const rolesDir = NodePath.join(projectDir, ".t3", "team", "roles");
    NodeFS.mkdirSync(rolesDir, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(rolesDir, "builder.md"),
      `---
name: builder
description: 实现改动
prompt: 请完成编队派发的最小任务并回复结果。
tools: [read, write]
permissionMode: write
model: multi-turn
---
`,
      "utf8",
    );
    git(["add", "--all"]);
    git(["-c", "user.name=E2E", "-c", "user.email=e2e@example.invalid", "commit", "--quiet", "-m", "init"]);

    const replayAgent = NodePath.resolve(SERVER_CWD, "scripts", "dev-replay-agent.ts");
    NodeFS.mkdirSync(NodePath.join(baseDir, "userdata"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(baseDir, "userdata", "settings.json"),
      JSON.stringify({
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
      }),
      "utf8",
    );
    bundleEntry();
    let server: LiveServer | undefined;
    try {
      server = await startServe(baseDir, {
        devUrl: "http://127.0.0.1:5199",
        env: { T3_DEV_REPLAY_MAX_DELAY_MS: "0", T3_TEAM_SCAN_INTERVAL_MS: "1000" },
      });
      const token = issueToken(baseDir, SCOPES);

      const added = runCli(baseDir, ["project", "add", projectDir, "--title", "team-project"]);
      const projectId = /Added project (\S+)/.exec(added.stdout)?.[1];
      expect(projectId).toBeTruthy();

      // devReplay 首次探针完成前只广告占位模型；用真实 CLI 起一轮作为就绪探针。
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
          warmThreadId = (JSON.parse(started.stdout.trim()) as { threadId?: string }).threadId;
        } else {
          lastErr = started.stderr.slice(-500);
          await new Promise((resolve) => setTimeout(resolve, 1_500));
        }
      }
      expect(warmThreadId, `thread start failed: ${lastErr}`).toBeTruthy();

      const baseUrl = server!.baseUrl;
      const formed = await rpc(baseUrl, token, {
        method: "team.form",
        params: {
          callerKind: "owner",
          callerId: "l4-owner",
          projectDir,
          members: [{ roleName: "builder" }],
          tasks: [{ title: "核心线程派发" }],
        },
      });
      const formedBody = await formed.text();
      expect(formed.status, formedBody).toBe(200);
      const view = (JSON.parse(formedBody) as RpcSuccess).result as TeamView;
      const memberId = view.members[0]!.id;
      expect(view.members[0]!.externalRef).toBe(`thread:team:${memberId}`);

      const settled = await waitFor("team member receipt", async () => {
        const fetched = await rpc(baseUrl, token, {
          method: "team.get",
          params: { teamId: view.team.id },
        });
        const current = ((await fetched.json()) as RpcSuccess).result as TeamView;
        const member = current.members.find((candidate) => candidate.id === memberId);
        if (member?.status !== "done" || member.receipt === null) return undefined;
        return { current, member };
      });

      expect(settled.member.receipt?.outcome).toBe("success");
      expect(settled.member.receipt?.summary.trim().length).toBeGreaterThan(0);
      expect(settled.member.receipt?.summary.trim()).not.toBe("completed");
      expect(settled.current.tasks[0]?.status).toBe("done");
      expect(settled.current.tasks[0]?.receiptSummary).toBe(settled.member.receipt?.summary);
    } finally {
      server?.kill();
      removeBaseDir(baseDir);
      NodeFS.rmSync(projectDir, { recursive: true, force: true });
      removeBundle();
    }
  }, 420_000);
});
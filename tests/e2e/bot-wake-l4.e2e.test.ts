// 功能点「P2 · 真 serve 唤醒完整链路」
// L4 真进程 HTTP：真实 serve（带 dev-replay provider）中由真实 CLI 建项目、起真实线程并跑完首轮，
// 再经 POST /ext/rpc 走 bot.create → bot.message.dispatch → bot.message.wake，断言核心真实执行第二轮、
// 终态回执把 assistant 文本写回 bot 信箱（原消息 replied + outbound reply 落库）。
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

interface BotMessage {
  readonly id: string;
  readonly status: string;
  readonly wakeupState: string | null;
  readonly direction: string;
  readonly kind: string;
  readonly replyToId: string | null;
  readonly threadId: string | null;
  readonly text: string;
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
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }
}

describe("bot wake end-to-end over a real served subprocess", () => {
  it("wakes into a real thread, runs the provider turn, and writes the assistant reply back to the bot mailbox", async () => {
    const baseDir = makeBaseDir();
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-wake-proj-"));
    const git = (args: ReadonlyArray<string>) =>
      spawnSync("git", args, { cwd: projectDir, encoding: "utf8" });
    git(["init", "--quiet", "--initial-branch=main"]);
    NodeFS.writeFileSync(NodePath.join(projectDir, "README.md"), "wake fixture\n", "utf8");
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
    // 打包入口下 devReplay 自动种子路径会失效，直接写入等价的机器配置启用 Replay provider。
    const replayAgent = NodePath.resolve(SERVER_CWD, "scripts", "dev-replay-agent.ts");
    NodeFS.mkdirSync(NodePath.join(baseDir, "userdata"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(baseDir, "userdata", "settings.json"),
      JSON.stringify({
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
        env: { T3_DEV_REPLAY_MAX_DELAY_MS: "0" },
      });
      const token = issueToken(baseDir, SCOPES);

      const added = runCli(baseDir, ["project", "add", projectDir, "--title", "wake-project"]);
      const projectId = /Added project (\S+)/.exec(added.stdout)?.[1];
      expect(projectId).toBeTruthy();

      // devReplay 首次探针完成前只广告占位模型；重试到 multi-turn 可用。
      let threadId: string | undefined;
      const startDeadline = Date.now() + 90_000;
      let lastErr = "";
      while (Date.now() < startDeadline && threadId === undefined) {
        const started = runCli(
          baseDir,
          [
            "thread",
            "start",
            projectId!,
            "first turn",
            "--title",
            "wake-thread",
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
          const parsed = JSON.parse(started.stdout.trim()) as { threadId?: string };
          threadId = parsed.threadId;
        } else {
          lastErr = started.stderr.slice(-500);
          await new Promise((resolve) => setTimeout(resolve, 1_500));
        }
      }
      expect(threadId, `thread start failed: ${lastErr}`).toBeTruthy();

      const created = await rpc(server.baseUrl, token, {
        method: "bot.create",
        params: { name: "wake-e2e" },
      });
      expect(created.status).toBe(200);
      const bot = ((await created.json()) as RpcSuccess).result as { id: string };

      const dispatched = await rpc(server.baseUrl, token, {
        method: "bot.message.dispatch",
        params: { botId: bot.id, text: "second turn", threadId },
      });
      expect(dispatched.status).toBe(200);
      const message = ((await dispatched.json()) as RpcSuccess).result as { id: string };

      const woken = await rpc(server.baseUrl, token, {
        method: "bot.message.wake",
        params: { botId: bot.id, messageId: message.id },
      });
      expect(woken.status).toBe(200);
      const wokenBody = (await woken.json()) as RpcSuccess;
      const wokenMessage = wokenBody.result as BotMessage;
      expect(wokenMessage.wakeupState).toBe("waking");
      expect(wokenMessage.id).toBe(message.id);

      const settled = await waitFor("bot reply write-back", async () => {
        const listed = await rpc(server.baseUrl, token, {
          method: "bot.message.list",
          params: { botId: bot.id },
        });
        const messages = (
          ((await listed.json()) as RpcSuccess).result as {
            messages: Array<BotMessage>;
          }
        ).messages;
        const original = messages.find((candidate) => candidate.id === message.id);
        if (original?.status !== "replied") return undefined;
        const reply = messages.find(
          (candidate) =>
            candidate.direction === "outbound" &&
            candidate.kind === "reply" &&
            candidate.replyToId === message.id,
        );
        return reply === undefined ? undefined : { original, reply };
      });

      expect(settled.reply.text.trim().length).toBeGreaterThan(0);
      expect(settled.reply.text.trim()).not.toBe("completed");
      expect(settled.reply.threadId).toBe(threadId);
    } finally {
      await server?.kill();
      removeBaseDir(baseDir);
      NodeFS.rmSync(projectDir, { recursive: true, force: true });
      removeBundle();
    }
  }, 420_000);
});

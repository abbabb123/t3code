// 功能点「扩展 RPC · team 超时扫描」
// L4 真进程 HTTP：esbuild 打包真实入口 → 独立 Node 子进程 `serve` 监听真实端口，
// 经 POST /ext/rpc 调用手动扫描 team.scan：先建编队，触发超时扫描看到成员 failed /
// 编队 escalated / 升级记录落库；同时断言非法 graceMs 走 400 参数校验。
// 周期扫描循环与 ext 路由层同生命周期挂接（见 apps/server/src/ext/server.ts），
// 本用例复用同一真进程验证循环挂载未破坏 serve；结束回收子进程。
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  bundleEntry,
  issueToken,
  makeBaseDir,
  removeBaseDir,
  removeBundle,
  startServe,
  type LiveServer,
} from "../helpers/extHttpServer.ts";

interface RpcFailure {
  readonly ok: false;
  readonly error: { readonly code: string; readonly message: string };
}

interface RpcSuccess {
  readonly ok: true;
  readonly result: unknown;
}

interface TeamViewResult {
  readonly team: { readonly id: string; readonly status: string };
  readonly members: ReadonlyArray<{ readonly id: string }>;
  readonly escalations: ReadonlyArray<{ readonly reason: string }>;
}

interface ScanReport {
  readonly teamsEscalated: number;
  readonly membersFailed: number;
  readonly escalations: ReadonlyArray<{ readonly reason: string }>;
}

const READ_SCOPE = "orchestration:read";
const OPERATE_SCOPE = "orchestration:operate";

const BUILDER_MD = `---
name: builder
description: 实现改动
prompt: 你是实现工程师。
tools: [read, write]
permissionMode: write
---
`;

describe("team scan over a real served subprocess", () => {
  it("team.scan escalates a timed-out team, persists the state, and rejects a bad graceMs with 400", async () => {
    const baseDir = makeBaseDir();
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-scan-proj-"));
    const rolesDir = NodePath.join(projectDir, ".t3", "team", "roles");
    NodeFS.mkdirSync(rolesDir, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(rolesDir, "builder.md"), BUILDER_MD, "utf8");
    bundleEntry();
    let server: LiveServer | undefined;
    try {
      server = await startServe(baseDir);
      const operateToken = issueToken(baseDir, [READ_SCOPE, OPERATE_SCOPE]);

      const formBody = JSON.stringify({
        method: "team.form",
        params: {
          callerKind: "owner",
          callerId: "owner-1",
          projectDir,
          members: [{ roleName: "builder" }],
        },
      });
      const formed = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: formBody,
      });
      expect(formed.status).toBe(200);
      const formedBody = (await formed.json()) as RpcSuccess;
      const view = formedBody.result as TeamViewResult;
      expect(view.team.status).toBe("active");

      // 手动扫描：timeoutMs/graceMs 置 0，新成员立即超时 → 置 failed 并记 timeout 升级。
      const scanned = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: JSON.stringify({ method: "team.scan", params: { timeoutMs: "0", graceMs: "0" } }),
      });
      expect(scanned.status).toBe(200);
      const scannedBody = (await scanned.json()) as RpcSuccess;
      const report = scannedBody.result as ScanReport;
      expect(report.teamsEscalated).toBe(1);
      expect(report.membersFailed).toBe(1);
      expect(report.escalations[0]?.reason).toBe("timeout");

      // 真实落库生效：再读一次编队，状态仍是 escalated。
      const fetched = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: JSON.stringify({ method: "team.get", params: { teamId: view.team.id } }),
      });
      expect(fetched.status).toBe(200);
      const fetchedBody = (await fetched.json()) as RpcSuccess;
      const after = fetchedBody.result as TeamViewResult;
      expect(after.team.status).toBe("escalated");

      // 参数校验：非法 graceMs 在服务层之前被 400 拦下。
      const bad = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: JSON.stringify({ method: "team.scan", params: { graceMs: "soon" } }),
      });
      expect(bad.status).toBe(400);
      const badBody = (await bad.json()) as RpcFailure;
      expect(badBody.error.code).toBe("invalid_request");
    } finally {
      server?.kill();
      removeBaseDir(baseDir);
      NodeFS.rmSync(projectDir, { recursive: true, force: true });
      removeBundle();
    }
  }, 180_000);

  it("wake RPC resolves the core bridge in the real served assembly (503 recorded otherwise)", async () => {
    const baseDir = makeBaseDir();
    bundleEntry();
    let server: LiveServer | undefined;
    try {
      server = await startServe(baseDir);
      const operateToken = issueToken(baseDir, [READ_SCOPE, OPERATE_SCOPE]);

      const created = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: JSON.stringify({ method: "bot.create", params: { name: "wake-probe" } }),
      });
      expect(created.status).toBe(200);
      const createdBody = (await created.json()) as RpcSuccess;
      const bot = createdBody.result as { id: string };

      const dispatched = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: JSON.stringify({
          method: "bot.message.dispatch",
          params: { botId: bot.id, text: "probe wake", threadId: "thread:wake-probe-l4" },
        }),
      });
      expect(dispatched.status).toBe(200);
      const dispatchedBody = (await dispatched.json()) as RpcSuccess;
      const message = dispatchedBody.result as { id: string };

      const woken = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: JSON.stringify({ method: "bot.message.wake", params: { botId: bot.id, messageId: message.id } }),
      });
      // 真 serve 装配已解析到 OrchestratorV2 并调用核心：空数据目录只有 threadId 校验/核心拒绝
      // （400/502），不再出现 503 bridge_unavailable。实际派发成功需既有原生 thread 夹具。
      console.log(`wake-probe status=${woken.status} body=${(await woken.clone().text()).slice(0, 300)}`);
      expect(woken.status).not.toBe(503);
      expect([400, 502]).toContain(woken.status);
    } finally {
      server?.kill();
      removeBaseDir(baseDir);
      removeBundle();
    }
  }, 180_000);
});

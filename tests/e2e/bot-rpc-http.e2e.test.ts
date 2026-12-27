// 功能点「扩展 RPC 管理 bot」
// L4 真进程 HTTP：esbuild 打包真实入口 → 独立 Node 子进程 `serve` 监听真实端口，
// 经 POST /ext/rpc 断言认证/scope 分支：无认证 401、只读 token 写方法 403、
// 读+操作 token 建 bot 与走审批闸门 200。token 由真实 CLI 子进程签发，共享临时 base-dir。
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

const READ_SCOPE = "orchestration:read";
const OPERATE_SCOPE = "orchestration:operate";

describe("ext bot RPC over a real served subprocess", () => {
  it("unauthenticated 401, read-only write 403, operate token creates a bot and approves a gate request", async () => {
    const baseDir = makeBaseDir();
    const homeT3 = NodePath.join(NodeOS.homedir(), ".t3");
    const homeBefore = NodeFS.existsSync(homeT3) ? NodeFS.readdirSync(homeT3) : [];
    bundleEntry();
    let server: LiveServer | undefined;
    try {
      server = await startServe(baseDir);

      const unauthed = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "bot.list", params: {} }),
      });
      const unauthedBody = (await unauthed.json()) as RpcFailure;
      expect(unauthed.status).toBe(401);
      expect(unauthedBody.error.code).toBe("unauthenticated");

      const readToken = issueToken(baseDir, [READ_SCOPE]);
      const forbidden = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${readToken}` },
        body: JSON.stringify({ method: "bot.create", params: { name: "Forbidden" } }),
      });
      const forbiddenBody = (await forbidden.json()) as RpcFailure;
      expect(forbidden.status).toBe(403);
      expect(forbiddenBody.error.code).toBe("insufficient_scope");

      const operateToken = issueToken(baseDir, [READ_SCOPE, OPERATE_SCOPE]);
      const created = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: JSON.stringify({
          method: "bot.create",
          params: { name: "Reviewer", tools: ["git"] },
        }),
      });
      const createdBody = (await created.json()) as RpcSuccess;
      expect(created.status).toBe(200);
      const bot = createdBody.result as { id: string; name: string };
      expect(bot.name).toBe("Reviewer");

      const listed = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: JSON.stringify({ method: "bot.list", params: {} }),
      });
      const listedBody = (await listed.json()) as RpcSuccess;
      const bots = (listedBody.result as { bots: Array<{ id: string }> }).bots;
      expect(bots).toHaveLength(1);

      const submitted = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: JSON.stringify({
          method: "bot.approval.submit",
          params: { opType: "merge", target: "main", botId: bot.id },
        }),
      });
      const submittedBody = (await submitted.json()) as RpcSuccess;
      const approval = submittedBody.result as { id: string; status: string };
      expect(approval.status).toBe("pending");

      const approved = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: JSON.stringify({ method: "bot.approval.approve", params: { id: approval.id } }),
      });
      expect(approved.status).toBe(200);

      const unknown = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${readToken}` },
        body: JSON.stringify({ method: "bot.nope", params: {} }),
      });
      const unknownBody = (await unknown.json()) as RpcFailure;
      expect(unknown.status).toBe(404);
      expect(unknownBody.error.code).toBe("unknown_method");
    } finally {
      await server?.kill();
      removeBaseDir(baseDir);
      removeBundle();
      const homeAfter = NodeFS.existsSync(homeT3) ? NodeFS.readdirSync(homeT3) : [];
      const added = homeAfter.filter((entry) => !homeBefore.includes(entry));
      expect(added).toEqual([]);
    }
  }, 180_000);
});

// 功能点「扩展 RPC 管理临时编队」
// L4 真进程 HTTP：esbuild 打包真实入口 → 独立 Node 子进程 `serve` 监听真实端口，
// 经 POST /ext/rpc 断言认证 / scope 分支：无认证 401、只读 token 写方法 403、
// 读+操作 token form/list 200。token 由真实 CLI 子进程签发，与服务共享临时 base-dir。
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
  readonly result: { readonly teams?: Array<{ id: string }> };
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

describe("team RPC over a real served subprocess", () => {
  it("unauthenticated 401, read-only form 403, read+operate form and list 200", async () => {
    const baseDir = makeBaseDir();
    const projectDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-team-proj-"));
    const rolesDir = NodePath.join(projectDir, ".t3", "team", "roles");
    NodeFS.mkdirSync(rolesDir, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(rolesDir, "builder.md"), BUILDER_MD, "utf8");
    bundleEntry();
    let server: LiveServer | undefined;
    try {
      server = await startServe(baseDir);

      const unauthed = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "team.list", params: {} }),
      });
      const unauthedBody = (await unauthed.json()) as RpcFailure;
      expect(unauthed.status).toBe(401);
      expect(unauthedBody.error.code).toBe("unauthenticated");

      const readToken = issueToken(baseDir, [READ_SCOPE]);
      const forbidden = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${readToken}` },
        body: JSON.stringify({
          method: "team.form",
          params: {
            callerKind: "owner",
            callerId: "owner-1",
            projectDir,
            members: [{ roleName: "builder" }],
          },
        }),
      });
      const forbiddenBody = (await forbidden.json()) as RpcFailure;
      expect(forbidden.status).toBe(403);
      expect(forbiddenBody.error.code).toBe("insufficient_scope");

      const operateToken = issueToken(baseDir, [READ_SCOPE, OPERATE_SCOPE]);
      const formed = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: JSON.stringify({
          method: "team.form",
          params: {
            callerKind: "owner",
            callerId: "owner-1",
            projectDir,
            members: [{ roleName: "builder" }],
          },
        }),
      });
      expect(formed.status).toBe(200);

      const listed = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: JSON.stringify({ method: "team.list", params: {} }),
      });
      const listedBody = (await listed.json()) as RpcSuccess;
      expect(listed.status).toBe(200);
      expect(listedBody.result.teams).toHaveLength(1);
    } finally {
      server?.kill();
      removeBaseDir(baseDir);
      NodeFS.rmSync(projectDir, { recursive: true, force: true });
      removeBundle();
    }
  }, 180_000);
});

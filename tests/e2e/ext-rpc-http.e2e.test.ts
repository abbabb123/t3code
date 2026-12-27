// 功能点「列出 worktree」
// L4 真进程 HTTP：esbuild 打包真实入口 → 独立 Node 子进程 `serve` 监听真实端口，
// 经 POST /ext/rpc 断言认证/scope 分支：无认证 401、只读 token 写方法 403、
// 读+操作 token 读方法 200。token 由真实 CLI 子进程签发，与服务共享临时 base-dir。
// 不 mock 自身业务代码；子进程、临时目录与打包产物在 finally 中清理。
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
  readonly result: { readonly worktrees: Array<{ readonly path: string }> };
}

const READ_SCOPE = "orchestration:read";
const OPERATE_SCOPE = "orchestration:operate";

describe("ext RPC over a real served subprocess", () => {
  it("unauthenticated 401, read-only write 403, read+operate list 200", async () => {
    const baseDir = makeBaseDir();
    const wtDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-http-wt-"));
    const homeT3 = NodePath.join(NodeOS.homedir(), ".t3");
    const homeBefore = NodeFS.existsSync(homeT3) ? NodeFS.readdirSync(homeT3) : [];
    bundleEntry();
    let server: LiveServer | undefined;
    try {
      server = await startServe(baseDir);

      const unauthed = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "worktree.list", params: {} }),
      });
      const unauthedBody = (await unauthed.json()) as RpcFailure;
      expect(unauthed.status).toBe(401);
      expect(unauthedBody.error.code).toBe("unauthenticated");

      const readToken = issueToken(baseDir, [READ_SCOPE]);
      const forbidden = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${readToken}` },
        body: JSON.stringify({ method: "worktree.create", params: { path: wtDir } }),
      });
      const forbiddenBody = (await forbidden.json()) as RpcFailure;
      expect(forbidden.status).toBe(403);
      expect(forbiddenBody.error.code).toBe("insufficient_scope");

      // list 要求 read scope；200 会话同时带 read 与 operate。
      const operateToken = issueToken(baseDir, [READ_SCOPE, OPERATE_SCOPE]);
      const ok = await fetch(`${server.baseUrl}/ext/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${operateToken}` },
        body: JSON.stringify({ method: "worktree.list", params: {} }),
      });
      const okBody = (await ok.json()) as RpcSuccess;
      expect(ok.status).toBe(200);
      expect(okBody.ok).toBe(true);
      expect(Array.isArray(okBody.result.worktrees)).toBe(true);
    } finally {
      await server?.kill();
      removeBaseDir(baseDir);
      NodeFS.rmSync(wtDir, { recursive: true, force: true });
      removeBundle();
      // 显式 --base-dir 不应在 $HOME/.t3 留下新条目；只记录不删用户既有目录。
      const homeAfter = NodeFS.existsSync(homeT3) ? NodeFS.readdirSync(homeT3) : [];
      const added = homeAfter.filter((entry) => !homeBefore.includes(entry));
      expect(added).toEqual([]);
    }
  }, 180_000);
});

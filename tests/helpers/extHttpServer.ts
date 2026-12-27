// L4 真进程 HTTP 辅助：把真实入口打包后拉起独立 Node 子进程 `serve`，
// 经真实监听端口走 POST /ext/rpc；token 由真实 CLI 子进程签发，与服务共享同一临时 base-dir。
// 不导入仓库业务模块、不 mock 自身代码；子进程与临时目录/产物在测试结束后清理。
import * as NodeAsyncHooks from "node:async_hooks";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
export const REPO_ROOT = NodePath.resolve(here, "..", "..");
export const SERVER_CWD = NodePath.join(REPO_ROOT, "apps/server");
const BIN_ENTRY = NodePath.join(SERVER_CWD, "src/bin.ts");
const bundleStore = new NodeAsyncHooks.AsyncLocalStorage<string>();
let lastBundlePath: string | undefined;

function currentBundlePath(): string {
  return (
    bundleStore.getStore() ??
    lastBundlePath ??
    NodePath.join(SERVER_CWD, "dist", `t3-e2e-bin-${process.pid}.mjs`)
  );
}

export const BUNDLE_PATH = NodePath.join(SERVER_CWD, "dist", `t3-e2e-bin-${process.pid}.mjs`);

const READY_TIMEOUT_MS = 240_000;

/** Node 26 removed `--experimental-transform-types`; type stripping is on by default. */
export function nodeTypeScriptLoaderArgs(): ReadonlyArray<string> {
  const major = Number.parseInt(process.versions.node.split(".")[0] ?? "", 10);
  return Number.isFinite(major) && major >= 26 ? [] : ["--experimental-transform-types"];
}

function resolveEsbuildBin(): string {
  const direct = NodePath.join(REPO_ROOT, "node_modules/.bin/esbuild");
  if (NodeFS.existsSync(direct)) return direct;
  const pnpmRoot = NodePath.join(REPO_ROOT, "node_modules/.pnpm");
  if (NodeFS.existsSync(pnpmRoot)) {
    for (const dir of NodeFS.readdirSync(pnpmRoot).filter((d) => /^esbuild@/.test(d))) {
      const bin = NodePath.join(pnpmRoot, dir, "node_modules/esbuild/bin/esbuild");
      if (NodeFS.existsSync(bin)) return bin;
    }
  }
  throw new Error("esbuild binary not found under node_modules");
}

/** 打包真实入口到仓库内 dist；外部包保持 external，运行时从 apps/server/node_modules 解析。 */
export function bundleEntry(): string {
  // Unique per call so parallel e2e files in one worker cannot delete each other's bundle.
  const bundlePath = NodePath.join(
    SERVER_CWD,
    "dist",
    `t3-e2e-bin-${process.pid}-${NodeCrypto.randomUUID()}.mjs`,
  );
  NodeFS.mkdirSync(NodePath.dirname(bundlePath), { recursive: true });
  const esbuild = resolveEsbuildBin();
  const run = NodeChildProcess.spawnSync(
    esbuild,
    [
      BIN_ENTRY,
      "--bundle",
      "--platform=node",
      "--format=esm",
      "--packages=external",
      "--target=node22",
      `--outfile=${bundlePath}`,
    ],
    { cwd: REPO_ROOT, encoding: "utf8", timeout: 120_000 },
  );
  if ((run.status ?? 1) !== 0) {
    throw new Error(
      `esbuild bundle failed (exit ${run.status}): ${(run.stderr ?? "").slice(-500)}`,
    );
  }
  lastBundlePath = bundlePath;
  bundleStore.enterWith(bundlePath);
  return bundlePath;
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = NodeNet.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as NodeNet.AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

export interface LiveServer {
  readonly proc: NodeChildProcess.ChildProcess;
  readonly baseUrl: string;
  readonly baseDir: string;
  readonly port: number;
  kill(): Promise<void>;
}

async function post(baseUrl: string, token: string | undefined, body: unknown) {
  const res = await fetch(`${baseUrl}/ext/rpc`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.text()) as string };
}

/** 拉起 serve 子进程并轮询到 HTTP 就绪（503 starting 期间持续重试）。 */
export async function startServe(
  baseDir: string,
  options?: { readonly devUrl?: string; readonly env?: NodeJS.ProcessEnv },
): Promise<LiveServer> {
  const port = await freePort();
  const bundlePath = currentBundlePath();
  const proc = NodeChildProcess.spawn(
    process.execPath,
    [
      bundlePath,
      "serve",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--base-dir",
      baseDir,
      "--no-browser",
      ...(options?.devUrl === undefined ? [] : ["--dev-url", options.devUrl]),
    ],
    {
      cwd: SERVER_CWD,
      stdio: ["ignore", "pipe", "pipe"],
      ...(options?.env === undefined ? {} : { env: { ...process.env, ...options.env } }),
    },
  );
  let stderrTail = "";
  proc.stdout.on("data", () => {});
  proc.stderr.on("data", (chunk: Buffer | string) => {
    stderrTail = `${stderrTail}${String(chunk)}`.slice(-4000);
  });
  const baseUrl = `http://127.0.0.1:${port}`;

  const readyDeadline = Date.now() + READY_TIMEOUT_MS;
  const poll = async (): Promise<LiveServer> => {
    const r = await post(baseUrl, undefined, { method: "worktree.list", params: {} }).catch(
      (e) => ({
        status: 0,
        body: String(e),
      }),
    );
    const starting = r.status === 0 || (r.status === 503 && r.body.includes("starting"));
    if (!starting) {
      return {
        proc,
        baseUrl,
        baseDir,
        port,
        async kill() {
          if (proc.exitCode !== null) return;
          proc.kill("SIGTERM");
          await new Promise<void>((resolve) => {
            if (proc.exitCode !== null) {
              resolve();
              return;
            }
            const timer = setTimeout(() => {
              proc.kill("SIGKILL");
              const killTimer = setTimeout(resolve, 2_000);
              proc.once("exit", () => {
                clearTimeout(killTimer);
                resolve();
              });
            }, 5_000);
            proc.once("exit", () => {
              clearTimeout(timer);
              resolve();
            });
          });
        },
      };
    }
    if (Date.now() > readyDeadline) {
      throw new Error(
        `serve did not become ready within ${READY_TIMEOUT_MS}ms (last status ${r.status}: ${r.body.slice(0, 300)}; exit ${proc.exitCode}; stderr: ${stderrTail.slice(-800)})`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    return poll();
  };
  return poll();
}

/** 经真实 CLI 子进程签发 scoped bearer token，写入与服务共享的 base-dir。 */
export function issueToken(baseDir: string, scopes: ReadonlyArray<string>): string {
  const args = [
    ...nodeTypeScriptLoaderArgs(),
    BIN_ENTRY,
    "auth",
    "session",
    "issue",
    "--base-dir",
    baseDir,
    "--token-only",
    ...scopes.flatMap((scope) => ["--scope", scope] as const),
  ];
  let lastStatus: number | null = null;
  let lastError = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const run = NodeChildProcess.spawnSync(process.execPath, args, {
      cwd: SERVER_CWD,
      encoding: "utf8",
      timeout: 120_000,
    });
    lastStatus = run.status;
    lastError = (run.stderr ?? "").slice(-500);
    if ((run.status ?? 1) === 0) return (run.stdout ?? "").trim();
    if (attempt < 2) NodeChildProcess.spawnSync("sleep", ["2"]);
  }
  throw new Error(`auth session issue failed (exit ${lastStatus}): ${lastError}`);
}

export function removeBaseDir(baseDir: string): void {
  NodeFS.rmSync(baseDir, { recursive: true, force: true });
}

/** 清理打包产物；测试结束必须调用。 */
export function removeBundle(): void {
  const bundlePath = currentBundlePath();
  NodeFS.rmSync(bundlePath, { force: true });
  if (lastBundlePath === bundlePath) lastBundlePath = undefined;
}

/** 通过真实 CLI 子进程对运行中的 serve 执行命令（走 MCP/HTTP，不直接改库）。 */
export function runCli(
  baseDir: string,
  args: ReadonlyArray<string>,
  options?: { readonly env?: NodeJS.ProcessEnv; readonly allowExit?: ReadonlyArray<number> },
): { readonly status: number; readonly stdout: string; readonly stderr: string } {
  const run = NodeChildProcess.spawnSync(
    process.execPath,
    [...nodeTypeScriptLoaderArgs(), BIN_ENTRY, ...args, "--base-dir", baseDir],
    {
      cwd: SERVER_CWD,
      encoding: "utf8",
      timeout: 120_000,
      env: { ...process.env, ...options?.env },
    },
  );
  const status = run.status ?? 1;
  if (!(options?.allowExit ?? [0]).includes(status)) {
    throw new Error(
      `cli ${args[0] ?? ""} failed (exit ${status}): ${(run.stderr ?? "").slice(-800)}`,
    );
  }
  return { status, stdout: run.stdout ?? "", stderr: run.stderr ?? "" };
}

export function makeBaseDir(): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-http-"));
}

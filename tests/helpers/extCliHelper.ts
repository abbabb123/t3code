// L4 真进程辅助：以独立 Node 子进程驱动真实 CLI 入口 `apps/server/src/bin.ts ext worktree ...`。
// 不导入仓库业务模块、不 mock 自身代码；子进程落盘到临时 --base-dir，用例结束后清理。
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { spawnSync } from "node:child_process";
import * as NodeURL from "node:url";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const repoRoot = NodePath.resolve(here, "..", "..");
const binEntry = NodePath.join(repoRoot, "apps/server/src/bin.ts");
const serverCwd = NodePath.join(repoRoot, "apps/server");

export interface ExtCliResult {
  readonly exit: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** 临时数据目录；stateDir = <baseDir>/userdata，ext 库/清单在 <baseDir>/userdata/ext。 */
export function makeBaseDir(): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-e2e-ext-"));
}

export function extDir(baseDir: string): string {
  return NodePath.join(baseDir, "userdata", "ext");
}

export function extDb(baseDir: string): string {
  return NodePath.join(extDir(baseDir), "ext.sqlite");
}

export function protectionManifest(baseDir: string): string {
  return NodePath.join(extDir(baseDir), "protected-worktrees.txt");
}

/** 跑一条 `t3 ext worktree <args...>`，真实子进程；stderr 隔离不混入断言。 */
export function runExtWorktree(args: ReadonlyArray<string>, baseDir: string): ExtCliResult {
  const proc = spawnSync(
    process.execPath,
    ["--experimental-transform-types", binEntry, "ext", "worktree", ...args, "--base-dir", baseDir],
    { cwd: serverCwd, encoding: "utf8", input: undefined, timeout: 30_000 },
  );
  return {
    exit: proc.status ?? 1,
    stdout: (proc.stdout ?? "").trim(),
    stderr: (proc.stderr ?? "").trim(),
  };
}

/** 跑一条 `t3 ext bot <args...>`，真实子进程；stderr 隔离不混入断言。 */
export function runExtBot(args: ReadonlyArray<string>, baseDir: string): ExtCliResult {
  const proc = spawnSync(
    process.execPath,
    ["--experimental-transform-types", binEntry, "ext", "bot", ...args, "--base-dir", baseDir],
    { cwd: serverCwd, encoding: "utf8", input: undefined, timeout: 30_000 },
  );
  return {
    exit: proc.status ?? 1,
    stdout: (proc.stdout ?? "").trim(),
    stderr: (proc.stderr ?? "").trim(),
  };
}

/** 跑一条 `t3 ext team <args...>`，真实子进程；stderr 隔离不混入断言。 */
export function runExtTeam(args: ReadonlyArray<string>, baseDir: string): ExtCliResult {
  const proc = spawnSync(
    process.execPath,
    ["--experimental-transform-types", binEntry, "ext", "team", ...args, "--base-dir", baseDir],
    { cwd: serverCwd, encoding: "utf8", input: undefined, timeout: 30_000 },
  );
  return {
    exit: proc.status ?? 1,
    stdout: (proc.stdout ?? "").trim(),
    stderr: (proc.stderr ?? "").trim(),
  };
}

export function removeBaseDir(baseDir: string): void {
  NodeFS.rmSync(baseDir, { recursive: true, force: true });
}

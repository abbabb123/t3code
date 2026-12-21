/**
 * ext · team-worker：成员派活的真实子进程执行边界。
 *
 * 边界协议：
 * - 派活时服务侧把指令写到 `<stateDir>/ext/team-work/<memberId>.json`；
 * - 真实子进程（node 跑 `teamWorkerRunner.ts`）读指令、执行配置的真实命令 argv，
 *   把回执（真实退出码 / 标准输出派生）落盘到 `<stateDir>/ext/team-receipts/<memberId>.json`；
 * - 回执落盘后由 `collectWorkerReceipts` 收进 ext.sqlite，进入统一回执 / 升级链路。
 *
 * 本模块只碰 ext 写域：不引用核心类型；核心线程派发（OrchestratorV2.dispatch /
 * EventSinkV2.stream）后继经同一 `TeamExecutor` 接口接入，替换本子进程适配即可。
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import type { MemberKind } from "../domain/team.ts";
import type { TeamDispatchInput, TeamExecutor } from "./team.ts";

export class TeamExecutorError extends Error {
  readonly _tag = "TeamExecutorError";

  constructor(message: string) {
    super(message);
    this.name = "TeamExecutorError";
  }
}

/** 子进程回执文件落盘格式（与 MemberReceipt 对齐，reportedAt 由 runner 填）。 */
export interface WorkerReceipt {
  readonly outcome: "success" | "failure";
  readonly summary: string;
  readonly artifacts: ReadonlyArray<string>;
  readonly reportedAt: string;
}

/** 派活指令：服务侧写入工作目录，runner 子进程读取执行。 */
export interface TeamWorkerInstruction {
  readonly memberId: string;
  readonly roleName: string;
  readonly prompt: string;
  readonly tools: ReadonlyArray<string>;
  readonly model: string | null;
  readonly permissionMode: string;
  readonly kind: MemberKind;
  readonly botId: string | null;
  readonly artifactRefs: ReadonlyArray<string>;
  readonly argv: ReadonlyArray<string>;
  readonly receiptPath: string;
}

const here = NodePath.dirname(fileURLToPath(import.meta.url));
/** 默认 runner 入口：与本文件同目录的子进程脚本。 */
export const DEFAULT_WORKER_RUNNER = NodePath.join(here, "teamWorkerRunner.ts");

export function teamWorkDir(stateDir: string): string {
  return NodePath.join(stateDir, "ext", "team-work");
}

export function teamReceiptsDir(stateDir: string): string {
  return NodePath.join(stateDir, "ext", "team-receipts");
}

export function instructionPathFor(stateDir: string, memberId: string): string {
  return NodePath.join(teamWorkDir(stateDir), `${memberId}.json`);
}

export function receiptPathFor(stateDir: string, memberId: string): string {
  return NodePath.join(teamReceiptsDir(stateDir), `${memberId}.json`);
}

/** 写回执文件（原子替换）；子进程 runner 与核心线程执行器共用。 */
export function writeWorkerReceipt(receiptPath: string, receipt: WorkerReceipt): void {
  writeJsonAtomically(receiptPath, receipt);
}

function writeJsonAtomically(path: string, value: unknown): void {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  NodeFS.writeFileSync(tmp, JSON.stringify(value, null, 2), "utf8");
  NodeFS.renameSync(tmp, path);
}

/** 读子进程回执文件；文件缺失 / 格式非法抛 TeamExecutorError。 */
export function readWorkerReceipt(receiptPath: string): WorkerReceipt {
  if (!NodeFS.existsSync(receiptPath)) {
    throw new TeamExecutorError(`receipt file missing: ${receiptPath}`);
  }
  const raw = NodeFS.readFileSync(receiptPath, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new TeamExecutorError(`receipt file is not valid JSON: ${receiptPath}`);
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed) ||
    !("outcome" in parsed) ||
    !("summary" in parsed) ||
    typeof parsed.outcome !== "string" ||
    typeof parsed.summary !== "string"
  ) {
    throw new TeamExecutorError(`receipt file shape invalid: ${receiptPath}`);
  }
  const outcome = parsed.outcome;
  if (outcome !== "success" && outcome !== "failure") {
    throw new TeamExecutorError(`receipt outcome invalid: ${outcome}`);
  }
  const artifacts = Array.isArray(parsed.artifacts)
    ? parsed.artifacts.filter((entry): entry is string => typeof entry === "string")
    : [];
  const reportedAt = typeof parsed.reportedAt === "string" ? parsed.reportedAt : new Date().toISOString();
  return { outcome, summary: parsed.summary, artifacts, reportedAt };
}

export interface SubprocessExecutorOptions {
  readonly stateDir: string;
  /** 真实命令 argv（argv[0] 为命令）；为空时 runner 仅落盘空回执边界。 */
  readonly argv?: ReadonlyArray<string>;
  /** 覆盖默认 runner 入口（测试 / 定制用）。 */
  readonly runnerPath?: string;
  /** 子进程超时，默认 30s。 */
  readonly timeoutMs?: number;
}

/**
 * 子进程执行器适配：每个成员派活起一个真实子进程跑 runner，回执落盘后由
 * 收集链路收编。外部引用回填为回执文件路径，后继可替换为核心线程引用。
 */
export function createSubprocessWorkerExecutor(options: SubprocessExecutorOptions): TeamExecutor {
  const runnerPath = options.runnerPath ?? DEFAULT_WORKER_RUNNER;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const argv = options.argv ?? [];

  return {
    dispatch(input: TeamDispatchInput): { readonly externalRef: string | null } {
      const receiptPath = receiptPathFor(options.stateDir, input.memberId);
      const instruction: TeamWorkerInstruction = {
        memberId: input.memberId,
        roleName: input.roleName,
        prompt: input.prompt,
        tools: input.tools,
        model: input.model,
        permissionMode: input.permissionMode,
        kind: input.kind,
        botId: input.botId,
        artifactRefs: [],
        argv,
        receiptPath,
      };
      writeJsonAtomically(instructionPathFor(options.stateDir, input.memberId), instruction);

      const run = spawnSync(
        process.execPath,
        ["--experimental-transform-types", runnerPath, "--instruction", instructionPathFor(options.stateDir, input.memberId)],
        { encoding: "utf8", timeout: timeoutMs, input: undefined },
      );
      if (run.error !== undefined) {
        throw new TeamExecutorError(`worker spawn failed: ${run.error.message}`);
      }
      if ((run.status ?? 1) !== 0) {
        const stderr = (run.stderr ?? "").trim();
        throw new TeamExecutorError(`worker exited ${run.status ?? "?"}: ${stderr.slice(-500)}`);
      }
      return { externalRef: receiptPath };
    },
  };
}

/**
 * ext · team-worker runner：子进程入口（由 `teamWorker.ts` 的子进程执行器拉起）。
 *
 * 读指令文件 → 执行配置的真实命令 argv → 把真实退出码 / 标准输出派生的回执落盘。
 * 回执不编造成功：命令退出码非 0 / 拉起失败一律记 failure；摘要取真实 stdout / stderr。
 *
 * 用法：`node teamWorkerRunner.ts --instruction <instruction.json>`
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { spawnSync } from "node:child_process";

import type { TeamWorkerInstruction, WorkerReceipt } from "./teamWorker.ts";

function parseArgs(argv: ReadonlyArray<string>): { readonly instructionPath: string } {
  let instructionPath: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--instruction") {
      instructionPath = argv[index + 1];
      index += 1;
    }
  }
  if (instructionPath === undefined) {
    throw new Error("--instruction <path> is required");
  }
  return { instructionPath };
}

function main(): void {
  const { instructionPath } = parseArgs(process.argv.slice(2));
  const raw = NodeFS.readFileSync(instructionPath, "utf8");
  const instruction = JSON.parse(raw) as TeamWorkerInstruction;

  let outcome: WorkerReceipt["outcome"] = "failure";
  let summary: string;

  if (instruction.argv.length === 0) {
    summary = "no worker command configured";
  } else {
    const run = spawnSync(instruction.argv[0], instruction.argv.slice(1), {
      encoding: "utf8",
      input: undefined,
      timeout: 30_000,
    });
    const stdout = (run.stdout ?? "").trim();
    const stderr = (run.stderr ?? "").trim();
    if (run.error !== undefined) {
      summary = `worker spawn failed: ${run.error.message}`;
    } else if ((run.status ?? 1) === 0) {
      outcome = "success";
      summary = stdout.length > 0 ? stdout : "completed";
    } else {
      summary = stderr.length > 0 ? stderr : stdout.length > 0 ? stdout : `worker exited ${run.status ?? "?"}`;
    }
  }

  const receipt: WorkerReceipt = {
    outcome,
    summary: summary.slice(0, 1000),
    artifacts: instruction.artifactRefs,
    reportedAt: new Date().toISOString(),
  };
  NodeFS.mkdirSync(NodePath.dirname(instruction.receiptPath), { recursive: true });
  NodeFS.writeFileSync(`${instruction.receiptPath}.tmp`, JSON.stringify(receipt, null, 2), "utf8");
  NodeFS.renameSync(`${instruction.receiptPath}.tmp`, instruction.receiptPath);
}

main();

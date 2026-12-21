/**
 * ext · team-scan：超时 / 缺回执扫描与周期挂接。
 *
 * 判定：
 * - `timeout`：成员自 createdAt 起超过 `timeoutMs` 仍未回执 → 成员 / 指派任务置 failed，
 *   记 `timeout` 升级，编队转 escalated；
 * - `missing_receipt`：成员已派活（externalRef 非空）但超过 `graceMs` 仍无回执落盘 →
 *   记 `missing_receipt` 升级，成员 / 任务置 failed。
 *
 * 幂等：终态成员 / 任务不再改动；同一成员同一 reason 不重复写升级记录；已收口编队不碰。
 */
import * as NodeFS from "node:fs";

import {
  canTransitionMember,
  canTransitionTask,
  type EscalationReason,
  type TeamCall,
  type TeamEscalation,
} from "../domain/team.ts";
import {
  getTeam,
  listEscalations,
  listMembers,
  listTasks,
  listTeams,
  updateMember,
  updateTask,
  updateTeam,
} from "../store/team.ts";
import { openExtStore, type ExtStore } from "../store/sqlite.ts";
import {
  recordTeamEscalation,
  TeamValidationError,
  collectWorkerReceipts,
} from "./team.ts";
import { receiptPathFor } from "./teamWorker.ts";

const DEFAULT_TIMEOUT_MS = 10 * 60_000;
const DEFAULT_GRACE_MS = 60_000;

export interface ScanOptions {
  readonly timeoutMs?: number;
  readonly graceMs?: number;
}

export interface ScanReport {
  readonly teamsEscalated: number;
  readonly membersFailed: number;
  readonly escalations: ReadonlyArray<TeamEscalation>;
}

function failMemberAndTasks(
  store: ExtStore,
  team: TeamCall,
  memberId: string,
  now: string,
): boolean {
  const member = listMembers(store, team.id).find((entry) => entry.id === memberId);
  if (member === undefined) return false;
  if (!canTransitionMember(member.status, "failed")) return false;
  updateMember(store, { ...member, status: "failed", updatedAt: now });
  for (const task of listTasks(store, team.id)) {
    if (task.assigneeMemberId !== memberId) continue;
    if (canTransitionTask(task.status, "failed")) {
      updateTask(store, {
        ...task,
        status: "failed",
        receiptSummary: null,
        receiptArtifacts: [],
        receiptAt: null,
        updatedAt: now,
      });
    }
  }
  return true;
}

/**
 * 扫一遍 active 编队：超时 / 缺回执的成员置 failed 并写升级。
 * `now` 为 ISO 时间戳；超时 / 宽限窗口可注入，默认 10min / 60s。
 */
export function scanTeamTimeouts(
  stateDir: string,
  now: string,
  options: ScanOptions = {},
): ScanReport {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
  if (timeoutMs < 0 || graceMs < 0) throw new TeamValidationError("timeout/grace must be non-negative");
  const nowMs = Date.parse(now);
  if (Number.isNaN(nowMs)) throw new TeamValidationError("invalid now timestamp");

  const store = openExtStore(stateDir);
  try {
    const escalations: TeamEscalation[] = [];
    let membersFailed = 0;
    let teamsEscalated = 0;
    const teams = listTeams(store).filter((team) => team.status === "active");

    for (const team of teams) {
      let teamActed = false;
      const existing = listEscalations(store, team.id);
      for (const member of listMembers(store, team.id)) {
        if (member.status === "done" || member.status === "failed") continue;
        if (NodeFS.existsSync(receiptPathFor(stateDir, member.id))) continue;
        const createdAtMs = Date.parse(member.createdAt);
        if (Number.isNaN(createdAtMs)) continue;
        const ageMs = nowMs - createdAtMs;

        let reason: EscalationReason | null = null;
        if (member.externalRef !== null && ageMs > graceMs) {
          reason = "missing_receipt";
        } else if (ageMs > timeoutMs) {
          reason = "timeout";
        }
        if (reason === null) continue;
        const duplicate = existing.some((entry) => entry.memberId === member.id && entry.reason === reason);
        if (duplicate) continue;

        if (failMemberAndTasks(store, team, member.id, now)) {
          membersFailed += 1;
        }
        const detail =
          reason === "missing_receipt"
            ? `成员 ${member.roleName} 派活后未在宽限时限内回执`
            : `成员 ${member.roleName} 超过时限未回执`;
        escalations.push(recordTeamEscalation(store, team.id, member.id, reason, detail));
        teamActed = true;
      }
      if (teamActed) {
        const fresh = getTeam(store, team.id);
        if (fresh !== null && fresh.status === "active") {
          updateTeam(store, { ...fresh, status: "escalated" });
          teamsEscalated += 1;
        }
      }
    }
    return { teamsEscalated, membersFailed, escalations };
  } finally {
    store.close();
  }
}

export interface TeamScanLoopHandle {
  readonly stop: () => void;
  readonly isStopped: () => boolean;
}

export interface TeamScanLoopOptions {
  readonly stateDir: string;
  /** 扫描周期（真实定时器），必须为正数。 */
  readonly intervalMs: number;
  readonly timeoutMs?: number;
  readonly graceMs?: number;
  readonly onError?: (error: unknown) => void;
}

/**
 * 周期扫描挂接：启动即先跑一轮，之后每 `intervalMs` 收编回执 + 扫超时 / 缺回执。
 * 真实 `setInterval` 定时器；`stop()` 清定时器。错误经 `onError` 上报，不炸循环。
 */
export function startTeamScanLoop(options: TeamScanLoopOptions): TeamScanLoopHandle {
  const { stateDir, intervalMs, timeoutMs, graceMs, onError } = options;
  if (intervalMs <= 0) throw new TeamValidationError("intervalMs must be positive");

  let stopped = false;
  const runOnce = (): void => {
    if (stopped) return;
    try {
      collectWorkerReceipts(stateDir);
      scanTeamTimeouts(stateDir, new Date().toISOString(), { timeoutMs, graceMs });
    } catch (error) {
      onError?.(error);
    }
  };
  runOnce();
  const timer = setInterval(runOnce, intervalMs);

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
    isStopped() {
      return stopped;
    },
  };
}

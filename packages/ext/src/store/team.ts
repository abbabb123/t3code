/**
 * ext · team-flow store：`runId → 记录` 薄索引表。
 * 不复制 Workflows 状态、不建成员 / 任务 / 升级 / 回执表；
 * 纯 INSERT / 等值读取 / 列表，校验与幂等归 team-service。
 */
import type { DatabaseSync } from "node:sqlite";

import type { TeamFlowIndex, CallerKind } from "../domain/team.ts";

export const TEAM_SCHEMA = `
CREATE TABLE IF NOT EXISTS ext_team_flow (
  team_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  flow TEXT NOT NULL,
  project_dir TEXT NOT NULL,
  caller_kind TEXT NOT NULL,
  caller_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ext_team_flow_run_id_idx ON ext_team_flow (run_id)
`;

export function execTeamSchema(db: DatabaseSync): void {
  db.exec(TEAM_SCHEMA);
}

interface FlowRow {
  readonly team_id: string;
  readonly run_id: string;
  readonly flow: string;
  readonly project_dir: string;
  readonly caller_kind: string;
  readonly caller_id: string;
  readonly created_at: string;
}

function toIndex(row: FlowRow): TeamFlowIndex {
  return {
    teamId: row.team_id,
    runId: row.run_id,
    flow: row.flow,
    projectDir: row.project_dir,
    callerKind: row.caller_kind as CallerKind,
    callerId: row.caller_id,
    createdAt: row.created_at,
  };
}

const SELECT_COLUMNS =
  "team_id, run_id, flow, project_dir, caller_kind, caller_id, created_at";

export function insertTeamFlow(db: DatabaseSync, row: TeamFlowIndex): void {
  db.prepare(
    `INSERT INTO ext_team_flow (team_id, run_id, flow, project_dir, caller_kind, caller_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.teamId,
    row.runId,
    row.flow,
    row.projectDir,
    row.callerKind,
    row.callerId,
    row.createdAt,
  );
}

export function getTeamFlowByTeamId(db: DatabaseSync, teamId: string): TeamFlowIndex | undefined {
  const row = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM ext_team_flow WHERE team_id = ?`)
    .get(teamId) as unknown as FlowRow | undefined;
  return row === undefined ? undefined : toIndex(row);
}

export function getTeamFlowByRunId(db: DatabaseSync, runId: string): TeamFlowIndex | undefined {
  const row = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM ext_team_flow WHERE run_id = ?`)
    .get(runId) as unknown as FlowRow | undefined;
  return row === undefined ? undefined : toIndex(row);
}

export function listTeamFlows(db: DatabaseSync): ReadonlyArray<TeamFlowIndex> {
  const rows = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM ext_team_flow ORDER BY created_at DESC, team_id DESC`)
    .all() as unknown as FlowRow[];
  return rows.map(toIndex);
}

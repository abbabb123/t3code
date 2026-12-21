/**
 * ext · store：独立库 `<stateDir>/ext/ext.sqlite`，schema 自管，不进核心迁移链。
 * 本层只做低层持久化：纯 INSERT / 等值读取 / 字段更新 / 删除，外加受保护清单派生；
 * 幂等、默认 label、not-found 文案等业务规则由 worktree-service 负责。
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import type { WorktreeRecord } from "../domain/worktree.ts";
import { execTeamSchema } from "./team.ts";

export interface ExtPaths {
  readonly dir: string;
  readonly db: string;
  readonly protectionManifest: string;
}

export function extPaths(stateDir: string): ExtPaths {
  const dir = NodePath.join(stateDir, "ext");
  return {
    dir,
    db: NodePath.join(dir, "ext.sqlite"),
    protectionManifest: NodePath.join(dir, "protected-worktrees.txt"),
  };
}

export interface ExtStore {
  readonly paths: ExtPaths;
  readonly db: NodeSqlite.DatabaseSync;
  close(): void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ext_worktree (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  project_id TEXT,
  parent_id TEXT,
  owner TEXT,
  protected INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ext_bot (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT,
  model TEXT,
  tools_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ext_bot_message (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  direction TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  text TEXT NOT NULL,
  reply_to_id TEXT,
  thread_id TEXT,
  wakeup_state TEXT,
  receipt_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ext_bot_approval (
  id TEXT PRIMARY KEY,
  bot_id TEXT,
  op_type TEXT NOT NULL,
  target TEXT NOT NULL,
  payload TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  decided_at TEXT
)
`;

export function openExtStore(stateDir: string): ExtStore {
  const paths = extPaths(stateDir);
  NodeFS.mkdirSync(paths.dir, { recursive: true });
  const db = new NodeSqlite.DatabaseSync(paths.db);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(SCHEMA);
  execTeamSchema(db);
  return { paths, db, close: () => db.close() };
}

interface WorktreeRow {
  readonly id: string;
  readonly path: string;
  readonly label: string;
  readonly project_id: string | null;
  readonly parent_id: string | null;
  readonly owner: string | null;
  readonly protected: number;
  readonly created_at: string;
}

function toRecord(row: WorktreeRow): WorktreeRecord {
  return {
    id: row.id,
    path: row.path,
    label: row.label,
    projectId: row.project_id,
    parentId: row.parent_id,
    owner: row.owner,
    protected: row.protected === 1,
    createdAt: row.created_at,
  };
}

export function listWorktrees(store: ExtStore): ReadonlyArray<WorktreeRecord> {
  const rows = store.db
    .prepare("SELECT id, path, label, project_id, parent_id, owner, protected, created_at FROM ext_worktree ORDER BY created_at, path")
    .all() as unknown as WorktreeRow[];
  return rows.map(toRecord);
}

/**
 * 按已规范化的路径等值匹配；调用方负责把输入路径展开、resolve、realpath 并 normalize。
 */
export function getWorktree(
  store: ExtStore,
  worktreePath: string,
): WorktreeRecord | null {
  const row = store.db
    .prepare("SELECT id, path, label, project_id, parent_id, owner, protected, created_at FROM ext_worktree WHERE path = ?")
    .get(worktreePath) as unknown as WorktreeRow | undefined;
  return row === undefined ? null : toRecord(row);
}

export function insertWorktreeRecord(
  store: ExtStore,
  record: WorktreeRecord,
): WorktreeRecord {
  store.db
    .prepare(
      "INSERT INTO ext_worktree (id, path, label, project_id, parent_id, owner, protected, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      record.id,
      record.path,
      record.label,
      record.projectId,
      record.parentId,
      record.owner,
      record.protected ? 1 : 0,
      record.createdAt,
    );
  return record;
}

export interface WorktreeRecordPatch {
  readonly label?: string;
  readonly projectId?: string | null;
  readonly parentId?: string | null;
  readonly owner?: string | null;
}

/**
 * 低层 UPDATE：只写传入的字段，不做 label 校验、幂等或默认值决策（那些属于 service）。
 * 返回更新后的记录；未命中记录时返回 null。
 */
export function updateWorktree(
  store: ExtStore,
  worktreePath: string,
  patch: WorktreeRecordPatch,
): WorktreeRecord | null {
  const sets: string[] = [];
  const params: unknown[] = [];
  if (patch.label !== undefined) {
    sets.push("label = ?");
    params.push(patch.label);
  }
  if (patch.projectId !== undefined) {
    sets.push("project_id = ?");
    params.push(patch.projectId);
  }
  if (patch.parentId !== undefined) {
    sets.push("parent_id = ?");
    params.push(patch.parentId);
  }
  if (patch.owner !== undefined) {
    sets.push("owner = ?");
    params.push(patch.owner);
  }
  if (sets.length === 0) return getWorktree(store, worktreePath);
  params.push(worktreePath);
  store.db
    .prepare(`UPDATE ext_worktree SET ${sets.join(", ")} WHERE path = ?`)
    .run(...params);
  return getWorktree(store, worktreePath);
}

function writeProtectionManifest(store: ExtStore): void {
  const rows = store.db
    .prepare("SELECT path FROM ext_worktree WHERE protected = 1 ORDER BY path")
    .all() as unknown as ReadonlyArray<{ readonly path: string }>;
  const protectedPaths = rows.map((row) => row.path);
  NodeFS.writeFileSync(
    store.paths.protectionManifest,
    protectedPaths.length === 0 ? "" : `${protectedPaths.join("\n")}\n`,
    "utf8",
  );
}

/**
 * 更新保护位并派生清单；返回是否命中记录。
 */
export function updateWorktreeProtection(
  store: ExtStore,
  worktreePath: string,
  protectedFlag: boolean,
): boolean {
  const result = store.db
    .prepare("UPDATE ext_worktree SET protected = ? WHERE path = ?")
    .run(protectedFlag ? 1 : 0, worktreePath);
  const hit = Number(result.changes) > 0;
  writeProtectionManifest(store);
  return hit;
}

/**
 * 删除记录；返回是否命中记录。
 */
export function deleteWorktreeRecord(
  store: ExtStore,
  worktreePath: string,
): boolean {
  const result = store.db
    .prepare("DELETE FROM ext_worktree WHERE path = ?")
    .run(worktreePath);
  const hit = Number(result.changes) > 0;
  writeProtectionManifest(store);
  return hit;
}

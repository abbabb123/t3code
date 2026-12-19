/**
 * ext · store：独立库 `<stateDir>/ext/ext.sqlite`，schema 自管，不进核心迁移链。
 * 原型只做一件事：worktree 实体的最小 CRUD + 受保护清单（清单给核心清理谓词读）。
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import {
  newWorktreeId,
  normalizeWorktreePath,
  type NewWorktreeInput,
  type WorktreeRecord,
} from "../domain/worktree.ts";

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
)
`;

export function openExtStore(stateDir: string): ExtStore {
  const paths = extPaths(stateDir);
  NodeFS.mkdirSync(paths.dir, { recursive: true });
  const db = new NodeSqlite.DatabaseSync(paths.db);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(SCHEMA);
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

export function getWorktree(store: ExtStore, inputPath: string): WorktreeRecord | null {
  const row = store.db
    .prepare("SELECT id, path, label, project_id, parent_id, owner, protected, created_at FROM ext_worktree WHERE path = ?")
    .get(normalizeWorktreePath(inputPath)) as unknown as WorktreeRow | undefined;
  return row === undefined ? null : toRecord(row);
}

export function addWorktree(store: ExtStore, input: NewWorktreeInput): WorktreeRecord {
  const worktreePath = normalizeWorktreePath(input.path);
  const existing = getWorktree(store, worktreePath);
  if (existing !== null) return existing;
  const record: WorktreeRecord = {
    id: input.id ?? newWorktreeId(),
    path: worktreePath,
    label: input.label?.trim() || NodePath.basename(worktreePath) || worktreePath,
    projectId: input.projectId ?? null,
    parentId: input.parentId ?? null,
    owner: input.owner ?? null,
    protected: false,
    createdAt: input.now ?? new Date().toISOString(),
  };
  store.db
    .prepare(
      "INSERT INTO ext_worktree (id, path, label, project_id, parent_id, owner, protected, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)",
    )
    .run(
      record.id,
      record.path,
      record.label,
      record.projectId,
      record.parentId,
      record.owner,
      record.createdAt,
    );
  return record;
}

function writeProtectionManifest(store: ExtStore): ReadonlyArray<string> {
  const rows = store.db
    .prepare("SELECT path FROM ext_worktree WHERE protected = 1 ORDER BY path")
    .all() as unknown as ReadonlyArray<{ readonly path: string }>;
  const protectedPaths = rows.map((row) => row.path);
  NodeFS.writeFileSync(
    store.paths.protectionManifest,
    protectedPaths.length === 0 ? "" : `${protectedPaths.join("\n")}\n`,
    "utf8",
  );
  return protectedPaths;
}

export function setWorktreeProtected(
  store: ExtStore,
  inputPath: string,
  protectedFlag: boolean,
): WorktreeRecord {
  const worktreePath = normalizeWorktreePath(inputPath);
  const result = store.db
    .prepare("UPDATE ext_worktree SET protected = ? WHERE path = ?")
    .run(protectedFlag ? 1 : 0, worktreePath);
  if (Number(result.changes) === 0) {
    throw new Error(`worktree not found in ext.sqlite: ${worktreePath}`);
  }
  writeProtectionManifest(store);
  const updated = getWorktree(store, worktreePath);
  if (updated === null) throw new Error(`worktree vanished after update: ${worktreePath}`);
  return updated;
}

export function removeWorktree(store: ExtStore, inputPath: string): boolean {
  const worktreePath = normalizeWorktreePath(inputPath);
  const result = store.db.prepare("DELETE FROM ext_worktree WHERE path = ?").run(worktreePath);
  writeProtectionManifest(store);
  return Number(result.changes) > 0;
}

export function readProtectedManifest(store: ExtStore): ReadonlyArray<string> {
  try {
    return NodeFS.readFileSync(store.paths.protectionManifest, "utf8")
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  } catch {
    return [];
  }
}

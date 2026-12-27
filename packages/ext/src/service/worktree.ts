/**
 * ext · worktree-service：worktree 业务唯一入口。
 * 路径展开 / resolve / 存在时 realpath / normalize、幂等、默认 label、not-found typed error
 * 都收口在这里；低层持久化见 store/sqlite.ts，不把 ExtStore 句柄泄给调用方。
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { newWorktreeId, normalizeWorktreePath, type WorktreeRecord } from "../domain/worktree.ts";
import {
  deleteWorktreeRecord,
  getWorktree as storeGetWorktree,
  insertWorktreeRecord,
  listWorktrees as storeListWorktrees,
  openExtStore,
  updateWorktree as storeUpdateWorktree,
  updateWorktreeProtection,
  type ExtStore,
} from "../store/sqlite.ts";

export class WorktreeNotFoundError extends Error {
  readonly _tag = "WorktreeNotFoundError";
  readonly worktreePath: string;

  constructor(worktreePath: string) {
    super(`worktree not found: ${worktreePath}`);
    this.name = "WorktreeNotFoundError";
    this.worktreePath = worktreePath;
  }
}

export class WorktreeValidationError extends Error {
  readonly _tag = "WorktreeValidationError";

  constructor(message: string) {
    super(message);
    this.name = "WorktreeValidationError";
  }
}

export interface CreateWorktreeInput {
  readonly path: string;
  readonly label?: string;
  readonly projectId?: string;
  readonly parentId?: string;
  readonly owner?: string;
}

export interface WorktreePatch {
  readonly label?: string;
  readonly projectId?: string | null;
  readonly parentId?: string | null;
  readonly owner?: string | null;
}

function expandHome(raw: string): string {
  if (raw === "~") return NodeOS.homedir();
  if (raw.startsWith("~/")) return NodePath.join(NodeOS.homedir(), raw.slice(2));
  return raw;
}

function normalizeRawPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) {
    throw new WorktreeValidationError("worktree path must not be empty");
  }
  const expanded = expandHome(trimmed);
  const resolved = NodePath.resolve(expanded);
  let real = resolved;
  try {
    real = NodeFS.realpathSync(resolved);
  } catch {
    real = resolved;
  }
  return normalizeWorktreePath(real);
}

function withStore<T>(stateDir: string, use: (store: ExtStore) => T): T {
  const store = openExtStore(stateDir);
  try {
    return use(store);
  } finally {
    store.close();
  }
}

export function listWorktrees(stateDir: string): ReadonlyArray<WorktreeRecord> {
  return withStore(stateDir, (store) => storeListWorktrees(store));
}

export function getWorktree(stateDir: string, rawPath: string): WorktreeRecord {
  const path = normalizeRawPath(rawPath);
  return withStore(stateDir, (store) => {
    const record = storeGetWorktree(store, path);
    if (record === null) throw new WorktreeNotFoundError(path);
    return record;
  });
}

export function createWorktree(stateDir: string, input: CreateWorktreeInput): WorktreeRecord {
  const path = normalizeRawPath(input.path);
  const label = input.label?.trim();
  if (input.label !== undefined && label !== undefined && label.length === 0) {
    throw new WorktreeValidationError("worktree label must not be empty");
  }
  return withStore(stateDir, (store) => {
    const existing = storeGetWorktree(store, path);
    if (existing !== null) return existing;
    const fallbackLabel = NodePath.basename(path) || path;
    const record: WorktreeRecord = {
      id: newWorktreeId(),
      path,
      label: label ?? fallbackLabel,
      projectId: input.projectId ?? null,
      parentId: input.parentId ?? null,
      owner: input.owner ?? null,
      protected: false,
      createdAt: new Date().toISOString(),
    };
    insertWorktreeRecord(store, record);
    return record;
  });
}

export function updateWorktree(
  stateDir: string,
  rawPath: string,
  patch: WorktreePatch,
): WorktreeRecord {
  const path = normalizeRawPath(rawPath);
  if (patch.label !== undefined && patch.label.trim().length === 0) {
    throw new WorktreeValidationError("worktree label must not be empty");
  }
  return withStore(stateDir, (store) => {
    const existing = storeGetWorktree(store, path);
    if (existing === null) throw new WorktreeNotFoundError(path);
    const updated = storeUpdateWorktree(store, path, {
      ...(patch.label !== undefined ? { label: patch.label.trim() } : {}),
      ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
      ...(patch.parentId !== undefined ? { parentId: patch.parentId } : {}),
      ...(patch.owner !== undefined ? { owner: patch.owner } : {}),
    });
    if (updated === null) throw new WorktreeNotFoundError(path);
    return updated;
  });
}

export function setWorktreeProtected(
  stateDir: string,
  rawPath: string,
  protectedFlag: boolean,
): WorktreeRecord {
  const path = normalizeRawPath(rawPath);
  return withStore(stateDir, (store) => {
    const hit = updateWorktreeProtection(store, path, protectedFlag);
    if (!hit) throw new WorktreeNotFoundError(path);
    const updated = storeGetWorktree(store, path);
    if (updated === null) throw new WorktreeNotFoundError(path);
    return updated;
  });
}

export function removeWorktree(stateDir: string, rawPath: string): void {
  const path = normalizeRawPath(rawPath);
  withStore(stateDir, (store) => {
    const hit = deleteWorktreeRecord(store, path);
    if (!hit) throw new WorktreeNotFoundError(path);
  });
}

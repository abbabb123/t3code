/**
 * ext · worktree domain：纯类型与纯函数，不碰 IO、不引用核心。
 * 原型阶段只承载最小实体：id / path / label / projectId / parentId / owner / protected / createdAt。
 */

export interface WorktreeRecord {
  readonly id: string;
  readonly path: string;
  readonly label: string;
  readonly projectId: string | null;
  readonly parentId: string | null;
  readonly owner: string | null;
  readonly protected: boolean;
  readonly createdAt: string;
}

export interface NewWorktreeInput {
  readonly path: string;
  readonly label?: string;
  readonly projectId?: string;
  readonly parentId?: string;
  readonly owner?: string;
  readonly id?: string;
  readonly now?: string;
}

export function normalizeWorktreePath(input: string): string {
  const trimmed = input.trim();
  if (trimmed.length === 0) throw new Error("worktree path must not be empty");
  const stripped = trimmed.replace(/\/+$/u, "");
  return stripped.length === 0 ? "/" : stripped;
}

export function newWorktreeId(): string {
  return `wt_${crypto.randomUUID().slice(0, 8)}`;
}

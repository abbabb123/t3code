import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  createWorktree,
  getWorktree,
  listWorktrees,
  removeWorktree,
  setWorktreeProtected,
  updateWorktree,
  WorktreeNotFoundError,
  WorktreeValidationError,
  type WorktreePatch,
} from "./worktree.ts";
import { openExtStore, updateWorktree as storeUpdateWorktree } from "../store/sqlite.ts";

function makeStateDir(): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-worktree-service-"));
}

function makeWorktreePath(): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-worktree-path-"));
}

describe("worktree-service", () => {
  it("createWorktree is idempotent for the same normalized path", () => {
    const stateDir = makeStateDir();
    const worktreePath = makeWorktreePath();

    const first = createWorktree(stateDir, { path: worktreePath });
    const second = createWorktree(stateDir, { path: `${worktreePath}/` });

    expect(second.id).toEqual(first.id);
    const records = listWorktrees(stateDir);
    expect(records.length).toEqual(1);
    expect(records[0]?.path).toEqual(NodeFS.realpathSync(worktreePath));
  });

  it("a second create does not overwrite the existing record's fields", () => {
    const stateDir = makeStateDir();
    const worktreePath = makeWorktreePath();

    const first = createWorktree(stateDir, {
      path: worktreePath,
      label: "Demo",
      owner: "bot_a",
    });
    const second = createWorktree(stateDir, {
      path: `${worktreePath}/`,
      label: "Other",
      owner: "bot_b",
    });

    expect(second.id).toEqual(first.id);
    const fetched = getWorktree(stateDir, worktreePath);
    expect(fetched.label).toEqual("Demo");
    expect(fetched.owner).toEqual("bot_a");
  });

  it("create and update trim surrounding whitespace from a non-blank label", () => {
    const stateDir = makeStateDir();
    const worktreePath = makeWorktreePath();

    const created = createWorktree(stateDir, {
      path: worktreePath,
      label: "  Demo  ",
    });
    expect(created.label).toEqual("Demo");

    const updated = updateWorktree(stateDir, created.path, { label: "  New  " });
    expect(updated.label).toEqual("New");
  });

  it("getWorktree returns the full recorded fields", () => {
    const stateDir = makeStateDir();
    const worktreePath = makeWorktreePath();

    const record = createWorktree(stateDir, {
      path: worktreePath,
      label: "Demo Worktree",
      projectId: "proj_1",
      parentId: "wt_parent",
      owner: "bot_y",
    });
    const fetched = getWorktree(stateDir, worktreePath);

    expect(fetched).toEqual(record);
    expect(typeof fetched.id).toEqual("string");
    expect(typeof fetched.path).toEqual("string");
    expect(typeof fetched.label).toEqual("string");
    expect(fetched.projectId).toEqual("proj_1");
    expect(fetched.parentId).toEqual("wt_parent");
    expect(fetched.owner).toEqual("bot_y");
    expect(fetched.protected).toEqual(false);
    expect(typeof fetched.createdAt).toEqual("string");
  });

  it("missing path throws WorktreeNotFoundError for get/protect/remove", () => {
    const stateDir = makeStateDir();
    const missing = NodePath.join(stateDir, "does-not-exist");

    expect(() => getWorktree(stateDir, missing)).toThrow(WorktreeNotFoundError);
    expect(() => setWorktreeProtected(stateDir, missing, true)).toThrow(
      WorktreeNotFoundError,
    );
    expect(() => removeWorktree(stateDir, missing)).toThrow(WorktreeNotFoundError);
  });

  it("protection flag syncs with the derived manifest file", () => {
    const stateDir = makeStateDir();
    const worktreePath = makeWorktreePath();
    const record = createWorktree(stateDir, { path: worktreePath });
    const manifestPath = NodePath.join(stateDir, "ext", "protected-worktrees.txt");

    const protectedRecord = setWorktreeProtected(stateDir, record.path, true);
    expect(protectedRecord.protected).toEqual(true);
    const protectedManifest = NodeFS.readFileSync(manifestPath, "utf8");
    expect(protectedManifest).toContain(record.path);

    setWorktreeProtected(stateDir, record.path, false);
    const unprotectedManifest = NodeFS.readFileSync(manifestPath, "utf8");
    expect(unprotectedManifest).not.toContain(record.path);
  });

  it("removing a protected worktree drops it from the manifest", () => {
    const stateDir = makeStateDir();
    const worktreePath = makeWorktreePath();
    const record = createWorktree(stateDir, { path: worktreePath });
    const manifestPath = NodePath.join(stateDir, "ext", "protected-worktrees.txt");

    setWorktreeProtected(stateDir, record.path, true);
    expect(NodeFS.readFileSync(manifestPath, "utf8")).toContain(record.path);

    removeWorktree(stateDir, record.path);
    expect(NodeFS.readFileSync(manifestPath, "utf8")).not.toContain(record.path);
    expect(listWorktrees(stateDir).length).toEqual(0);
  });

  it("an empty label is rejected and leaves no record", () => {
    const stateDir = makeStateDir();
    const worktreePath = makeWorktreePath();

    expect(() =>
      createWorktree(stateDir, { path: worktreePath, label: "   " }),
    ).toThrow(WorktreeValidationError);
    expect(listWorktrees(stateDir).length).toEqual(0);
  });

  it("default label falls back to the path last segment", () => {
    const stateDir = makeStateDir();
    const worktreePath = makeWorktreePath();

    const record = createWorktree(stateDir, { path: worktreePath });

    expect(record.label).toEqual(
      NodePath.basename(NodeFS.realpathSync(worktreePath)),
    );
  });

  it("creates the ext_worktree table with the schema columns unchanged", () => {
    const stateDir = makeStateDir();
    const store = openExtStore(stateDir);
    try {
      const columns = store.db
        .prepare("PRAGMA table_info(ext_worktree)")
        .all() as unknown as ReadonlyArray<{
        readonly name: string;
        readonly type: string;
        readonly notnull: number;
        readonly pk: number;
      }>;
      expect(columns.map((column) => column.name)).toEqual([
        "id",
        "path",
        "label",
        "project_id",
        "parent_id",
        "owner",
        "protected",
        "created_at",
      ]);
      expect(columns.map((column) => `${column.type}:${column.notnull}:${column.pk}`)).toEqual([
        "TEXT:0:1",
        "TEXT:1:0",
        "TEXT:1:0",
        "TEXT:0:0",
        "TEXT:0:0",
        "TEXT:0:0",
        "INTEGER:1:0",
        "TEXT:1:0",
      ]);
    } finally {
      store.close();
    }
  });

  it("repeated calls across stateDirs keep every store handle openable", () => {
    const firstDir = makeStateDir();
    const secondDir = makeStateDir();
    const worktreePath = makeWorktreePath();

    const created = createWorktree(firstDir, { path: worktreePath });
    for (let index = 0; index < 3; index += 1) {
      expect(listWorktrees(firstDir).length).toEqual(1);
      expect(getWorktree(firstDir, worktreePath).id).toEqual(created.id);
      expect(listWorktrees(secondDir).length).toEqual(0);
    }

    const reopened = getWorktree(firstDir, created.path);
    expect(reopened.id).toEqual(created.id);
  });

  it("updateWorktree updates parentId/owner and keeps other fields", () => {
    const stateDir = makeStateDir();
    const worktreePath = makeWorktreePath();
    const created = createWorktree(stateDir, {
      path: worktreePath,
      label: "Demo",
      projectId: "proj_1",
      parentId: "wt_old",
      owner: "bot_old",
    });

    const patch: WorktreePatch = { parentId: "wt_x", owner: "bot_y" };
    const updated = updateWorktree(stateDir, created.path, patch);

    expect(updated.parentId).toEqual("wt_x");
    expect(updated.owner).toEqual("bot_y");
    expect(updated.label).toEqual("Demo");
    expect(updated.projectId).toEqual("proj_1");
  });

  it("updateWorktree clears nullable fields to null", () => {
    const stateDir = makeStateDir();
    const worktreePath = makeWorktreePath();
    const created = createWorktree(stateDir, {
      path: worktreePath,
      projectId: "proj_1",
      parentId: "wt_x",
      owner: "bot_y",
    });

    const updated = updateWorktree(stateDir, created.path, {
      projectId: null,
      parentId: null,
      owner: null,
    });

    expect(updated.projectId).toBeNull();
    expect(updated.parentId).toBeNull();
    expect(updated.owner).toBeNull();
  });

  it("updateWorktree leaves omitted fields unchanged", () => {
    const stateDir = makeStateDir();
    const worktreePath = makeWorktreePath();
    const created = createWorktree(stateDir, {
      path: worktreePath,
      label: "Demo",
      projectId: "proj_1",
      parentId: "wt_x",
      owner: "bot_old",
    });

    const updated = updateWorktree(stateDir, created.path, { owner: "bot_y" });

    expect(updated.owner).toEqual("bot_y");
    expect(updated.label).toEqual("Demo");
    expect(updated.projectId).toEqual("proj_1");
    expect(updated.parentId).toEqual("wt_x");
  });

  it("an empty label update is rejected and leaves the record unchanged", () => {
    const stateDir = makeStateDir();
    const worktreePath = makeWorktreePath();
    const created = createWorktree(stateDir, {
      path: worktreePath,
      label: "Demo",
      projectId: "proj_1",
    });

    expect(() =>
      updateWorktree(stateDir, created.path, { label: "   " }),
    ).toThrow(WorktreeValidationError);

    const unchanged = getWorktree(stateDir, created.path);
    expect(unchanged.label).toEqual("Demo");
    expect(unchanged.projectId).toEqual("proj_1");
  });

  it("updateWorktree on a missing path throws WorktreeNotFoundError", () => {
    const stateDir = makeStateDir();
    const missing = NodePath.join(stateDir, "does-not-exist");

    expect(() => updateWorktree(stateDir, missing, { owner: "bot_y" })).toThrow(
      WorktreeNotFoundError,
    );
  });

  it("store updateWorktree does not validate labels or decide defaults", () => {
    const stateDir = makeStateDir();
    const worktreePath = makeWorktreePath();
    const created = createWorktree(stateDir, { path: worktreePath, label: "Demo" });

    // 低层 UPDATE 原样写入空 label；空串/默认值/幂等决策只属于 service。
    const store = openExtStore(stateDir);
    try {
      const updated = storeUpdateWorktree(store, created.path, { label: "" });
      expect(updated?.label).toEqual("");
    } finally {
      store.close();
    }
  });

  it("expands ~ and ~/ against the real home directory", () => {
    const stateDir = makeStateDir();
    const sub = NodePath.join(NodeOS.homedir(), `t3-wt-home-${process.pid}`);
    NodeFS.mkdirSync(sub, { recursive: true });
    try {
      const child = createWorktree(stateDir, { path: `~/${NodePath.basename(sub)}` });
      expect(child.path).toEqual(NodeFS.realpathSync(sub));

      const home = createWorktree(stateDir, { path: "~" });
      expect(home.path).toEqual(NodeFS.realpathSync(NodeOS.homedir()));
    } finally {
      NodeFS.rmdirSync(sub);
    }
  });

  it("empty and whitespace-only paths are rejected with WorktreeValidationError", () => {
    const stateDir = makeStateDir();
    expect(() => createWorktree(stateDir, { path: "" })).toThrow(WorktreeValidationError);
    expect(() => createWorktree(stateDir, { path: "   " })).toThrow(WorktreeValidationError);

    const created = createWorktree(stateDir, { path: makeWorktreePath() });
    expect(() => updateWorktree(stateDir, "", { owner: "bot_y" })).toThrow(
      WorktreeValidationError,
    );
    expect(() => updateWorktree(stateDir, "   ", { owner: "bot_y" })).toThrow(
      WorktreeValidationError,
    );
    expect(listWorktrees(stateDir).length).toEqual(1);
  });

  it("store updateWorktree with an empty patch leaves the record unchanged", () => {
    const stateDir = makeStateDir();
    const created = createWorktree(stateDir, {
      path: makeWorktreePath(),
      label: "Demo",
      projectId: "p1",
    });

    const store = openExtStore(stateDir);
    try {
      const unchanged = storeUpdateWorktree(store, created.path, {});
      expect(unchanged?.label).toEqual("Demo");
      expect(unchanged?.projectId).toEqual("p1");
    } finally {
      store.close();
    }
  });

  it("createWorktree resolves a not-yet-existing path to its normalized absolute path", () => {
    const stateDir = makeStateDir();
    const missingPath = NodePath.join(stateDir, "fresh-subdir");

    const record = createWorktree(stateDir, { path: missingPath });

    expect(record.path).toEqual(NodePath.resolve(missingPath));
    expect(listWorktrees(stateDir).length).toEqual(1);
  });
});

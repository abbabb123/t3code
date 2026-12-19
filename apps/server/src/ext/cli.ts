/**
 * 扩展层薄接线（原型）：ext 的 CLI 子命令树 `t3 ext worktree list|add|protect|unprotect|rm`。
 * 核心只在 binCli.ts 注册一个懒加载入口；业务逻辑与存储都在 packages/ext。
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Argument, Command, Flag } from "effect/cli";

import {
  addWorktree,
  listWorktrees,
  openExtStore,
  removeWorktree,
  setWorktreeProtected,
  type ExtStore,
} from "../../../../packages/ext/src/store/sqlite.ts";

const baseDirFlag = Flag.String("base-dir").pipe(
  Flag.withDescription(
    "T3 Code data directory (same as t3 --base-dir). State lives under <base-dir>/userdata.",
  ),
  Flag.optional,
);
const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withDescription("Print machine-readable JSON."),
  Flag.withDefault(false),
);
const labelFlag = Flag.String("label").pipe(
  Flag.withDescription("Display label for the worktree."),
  Flag.optional,
);
const projectFlag = Flag.String("project").pipe(
  Flag.withDescription("Owning project id (opaque string)."),
  Flag.optional,
);

function expandHome(raw: string): string {
  if (raw === "~") return NodeOS.homedir();
  if (raw.startsWith("~/")) return NodePath.join(NodeOS.homedir(), raw.slice(2));
  return raw;
}

function stateDirOf(baseDir: Option.Option<string>): string {
  const base = Option.isSome(baseDir)
    ? NodePath.resolve(expandHome(baseDir.value.trim()))
    : NodePath.join(NodeOS.homedir(), ".t3");
  // 原型范围：只按非 dev 布局 <baseDir>/userdata 推导（与核心 deriveServerPaths 一致）。
  return NodePath.join(base, "userdata");
}

function canonicalIfExists(input: string): string {
  const resolved = NodePath.resolve(expandHome(input));
  try {
    return NodeFS.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function withStore<T>(baseDir: Option.Option<string>, use: (store: ExtStore) => T): T {
  const store = openExtStore(stateDirOf(baseDir));
  try {
    return use(store);
  } finally {
    store.close();
  }
}

function printOutput(build: () => string): Effect.Effect<void> {
  return Effect.flatMap(
    Effect.sync(build),
    (text) => Console.log(text),
  );
}

const worktreeListCommand = Command.make("list", { baseDir: baseDirFlag, json: jsonFlag }).pipe(
  Command.withDescription("List worktrees tracked by the extension layer."),
  Command.withHandler(({ baseDir, json }) =>
    printOutput(() => {
      const rows = withStore(baseDir, (store) => listWorktrees(store));
      if (json) return JSON.stringify({ worktrees: rows }, null, 2);
      if (rows.length === 0) return "no worktrees tracked";
      return rows
        .map((row) => `${row.id}  ${row.protected ? "protected" : "normal"}  ${row.label}  ${row.path}`)
        .join("\n");
    }),
  ),
);

const worktreeAddCommand = Command.make("add", {
  path: Argument.String("path"),
  baseDir: baseDirFlag,
  label: labelFlag,
  project: projectFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Register a worktree in the extension layer (does not touch git)."),
  Command.withHandler(({ path, baseDir, label, project, json }) =>
    printOutput(() => {
      const record = withStore(baseDir, (store) =>
        addWorktree(store, {
          path: canonicalIfExists(path),
          ...(Option.isSome(label) ? { label: label.value } : {}),
          ...(Option.isSome(project) ? { projectId: project.value } : {}),
        }),
      );
      return json ? JSON.stringify(record, null, 2) : `${record.id} ${record.path}`;
    }),
  ),
);

function protectionCommand(name: "protect" | "unprotect", protectedFlag: boolean) {
  return Command.make(name, {
    path: Argument.String("path"),
    baseDir: baseDirFlag,
    json: jsonFlag,
  }).pipe(
    Command.withDescription(
      protectedFlag
        ? "Mark a worktree as protected (the core cleanup predicate skips it)."
        : "Clear the protected flag on a worktree.",
    ),
    Command.withHandler(({ path, baseDir, json }) =>
      printOutput(() => {
        const record = withStore(baseDir, (store) =>
          setWorktreeProtected(store, canonicalIfExists(path), protectedFlag),
        );
        return json
          ? JSON.stringify(record, null, 2)
          : `${record.path} protected=${String(record.protected)}`;
      }),
    ),
  );
}

const worktreeRemoveCommand = Command.make("rm", {
  path: Argument.String("path"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Drop a worktree record from the extension layer."),
  Command.withHandler(({ path, baseDir, json }) =>
    printOutput(() => {
      const removed = withStore(baseDir, (store) => removeWorktree(store, canonicalIfExists(path)));
      return json ? JSON.stringify({ removed }) : removed ? "removed" : "not found";
    }),
  ),
);

const worktreeCommand = Command.make("worktree").pipe(
  Command.withDescription("Manage worktree entities tracked by the extension layer."),
  Command.withSubcommands([
    worktreeListCommand,
    worktreeAddCommand,
    protectionCommand("protect", true),
    protectionCommand("unprotect", false),
    worktreeRemoveCommand,
  ]),
);

export const extCommand = Command.make("ext").pipe(
  Command.withDescription("Manage extension-layer state (worktree entity, protection manifest)."),
  Command.withSubcommands([worktreeCommand]),
);

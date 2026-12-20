/**
 * 扩展层薄接线（原型）：ext 的 CLI 子命令树 `t3 ext worktree list|add|show|set|protect|unprotect|rm`。
 * 核心只在 binCli.ts 注册一个懒加载入口；业务逻辑与存储都在 packages/ext。
 * CLI 不直接触碰 store：stateDir 由 core-config.deriveServerPaths 推导，业务规则走 worktree-service。
 */
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Argument, Command, Flag } from "effect/cli";

import * as ServerConfig from "../config.ts";
import { resolveBaseDir } from "../os-jank.ts";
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
  type WorktreeRecord,
} from "../../../../packages/ext/src/service/worktree.ts";

const baseDirFlag = Flag.String("base-dir").pipe(
  Flag.withDescription(
    "T3 Code data directory (same as t3 --base-dir); the server state directory is derived from it.",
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
const parentFlag = Flag.String("parent").pipe(
  Flag.withDescription("Parent worktree id (opaque string)."),
  Flag.optional,
);
const ownerFlag = Flag.String("owner").pipe(
  Flag.withDescription("Owning owner id (opaque string)."),
  Flag.optional,
);

const t3HomeConfig = Config.String("T3CODE_HOME").pipe(
  Config.option,
  Config.map(Option.getOrUndefined),
);

function resolveStateDir(
  baseDir: Option.Option<string>,
): Effect.Effect<string> {
  return Effect.gen(function* () {
    const envHome = yield* t3HomeConfig;
    const configured = Option.getOrUndefined(baseDir) ?? envHome;
    const baseDirPath = yield* resolveBaseDir(configured);
    const paths = yield* ServerConfig.deriveServerPaths(baseDirPath, undefined, {
      baseDirIsExplicit: Option.isSome(baseDir) || Boolean(envHome?.trim()),
    });
    return paths.stateDir;
  });
}

function printOutput(build: () => string): Effect.Effect<void> {
  return Effect.flatMap(
    Effect.sync(build),
    (text) => Console.log(text),
  );
}

function failWith(message: string): Effect.Effect<void> {
  return Effect.gen(function* () {
    yield* Console.error(message);
    yield* Effect.sync(() => {
      process.exitCode = 1;
    });
  });
}

const worktreeListCommand = Command.make("list", {
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List worktrees tracked by the extension layer."),
  Command.withHandler(({ baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      const rows = listWorktrees(stateDir);
      yield* printOutput(() => {
        if (json) return JSON.stringify({ worktrees: rows }, null, 2);
        if (rows.length === 0) return "no worktrees tracked";
        return rows
          .map(
            (row) =>
              `${row.id}  ${row.protected ? "protected" : "normal"}  ${row.label}  ${row.path}`,
          )
          .join("\n");
      });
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
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      const record = createWorktree(stateDir, {
        path,
        ...(Option.isSome(label) ? { label: label.value } : {}),
        ...(Option.isSome(project) ? { projectId: project.value } : {}),
      });
      yield* printOutput(() =>
        json ? JSON.stringify(record, null, 2) : `${record.id} ${record.path}`,
      );
    }),
  ),
);

const worktreeShowCommand = Command.make("show", {
  path: Argument.String("path"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show details of a tracked worktree."),
  Command.withHandler(({ path, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let record: WorktreeRecord | null = null;
      try {
        record = getWorktree(stateDir, path);
      } catch (error) {
        if (error instanceof WorktreeNotFoundError) return yield* failWith("worktree not found");
        return yield* Effect.fail(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(record, null, 2) : `${record.id} ${record.path}`,
      );
    }),
  ),
);

const worktreeSetCommand = Command.make("set", {
  path: Argument.String("path"),
  baseDir: baseDirFlag,
  label: labelFlag,
  project: projectFlag,
  parent: parentFlag,
  owner: ownerFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Update ownership and parent linkage of a tracked worktree."),
  Command.withHandler(({ path, baseDir, label, project, parent, owner, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      const patch: WorktreePatch = {
        ...(Option.isSome(label) ? { label: label.value } : {}),
        ...(Option.isSome(project)
          ? { projectId: project.value === "" ? null : project.value }
          : {}),
        ...(Option.isSome(parent)
          ? { parentId: parent.value === "" ? null : parent.value }
          : {}),
        ...(Option.isSome(owner)
          ? { owner: owner.value === "" ? null : owner.value }
          : {}),
      };
      let record: WorktreeRecord | null = null;
      try {
        record = updateWorktree(stateDir, path, patch);
      } catch (error) {
        if (error instanceof WorktreeNotFoundError || error instanceof WorktreeValidationError) {
          return yield* failWith(error.message);
        }
        return yield* Effect.fail(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(record, null, 2) : `${record.id} ${record.path}`,
      );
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
      Effect.gen(function* () {
        const stateDir = yield* resolveStateDir(baseDir);
        let record: WorktreeRecord | null = null;
        try {
          record = setWorktreeProtected(stateDir, path, protectedFlag);
        } catch (error) {
          if (error instanceof WorktreeNotFoundError) return yield* failWith("worktree not found");
          return yield* Effect.fail(error);
        }
        yield* printOutput(() =>
          json
            ? JSON.stringify(record, null, 2)
            : `${record.path} protected=${String(record.protected)}`,
        );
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
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      try {
        removeWorktree(stateDir, path);
      } catch (error) {
        if (error instanceof WorktreeNotFoundError) return yield* failWith("worktree not found");
        return yield* Effect.fail(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify({ removed: true }) : "removed",
      );
    }),
  ),
);

const worktreeCommand = Command.make("worktree").pipe(
  Command.withDescription("Manage worktree entities tracked by the extension layer."),
  Command.withSubcommands([
    worktreeListCommand,
    worktreeAddCommand,
    worktreeShowCommand,
    worktreeSetCommand,
    protectionCommand("protect", true),
    protectionCommand("unprotect", false),
    worktreeRemoveCommand,
  ]),
);

export const extCommand = Command.make("ext").pipe(
  Command.withDescription("Manage extension-layer state (worktree entity, protection manifest)."),
  Command.withSubcommands([worktreeCommand]),
);

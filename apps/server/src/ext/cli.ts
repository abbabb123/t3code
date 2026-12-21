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
import {
  approveApproval,
  archiveMessage,
  createBot,
  dispatchToBot,
  getApprovalById,
  getBotById,
  listApprovalRecords,
  listBotMessageRecords,
  listBots,
  listBotMemory,
  rejectApproval,
  rememberBot,
  removeBot,
  replyToBot,
  submitApproval,
  updateBotById,
  withdrawApproval,
  BotNotFoundError,
  BotMessageNotFoundError,
  ApprovalNotFoundError,
  ApprovalInvalidStateError,
  BotValidationError,
  type ApprovalRecord,
  type BotMessageRecord,
  type BotRecord,
} from "../../../../packages/ext/src/service/bot.ts";
import {
  collectWorkerReceipts,
  escalateTeam,
  finishTeam,
  formTeam,
  getTeam,
  listRoles,
  listTeams,
  submitReceipt,
  updateTaskStatus,
  TeamNotFoundError,
  TeamRoleNotFoundError,
  TeamRoleValidationError,
  TeamValidationError,
} from "../../../../packages/ext/src/service/team.ts";
import { scanTeamTimeouts } from "../../../../packages/ext/src/service/teamScan.ts";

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
const nameFlag = Flag.String("name").pipe(
  Flag.withDescription("Display name for the bot."),
  Flag.optional,
);
const roleFlag = Flag.String("role").pipe(
  Flag.withDescription("Bot role label (opaque string)."),
  Flag.optional,
);
const modelFlag = Flag.String("model").pipe(
  Flag.withDescription("Preferred model id (opaque string)."),
  Flag.optional,
);
const toolsFlag = Flag.String("tools").pipe(
  Flag.withDescription("Comma-separated tool names for the bot."),
  Flag.optional,
);
const threadFlag = Flag.String("thread").pipe(
  Flag.withDescription("Native thread id this message relates to."),
  Flag.optional,
);
const statusFlag = Flag.String("status").pipe(
  Flag.withDescription("Filter by mailbox or approval status."),
  Flag.optional,
);
const botFlag = Flag.String("bot").pipe(
  Flag.withDescription("Bot id filter for approvals."),
  Flag.optional,
);
const payloadFlag = Flag.String("payload").pipe(
  Flag.withDescription("Opaque approval payload (JSON text)."),
  Flag.optional,
);
const projectDirFlag = Flag.String("project-dir").pipe(
  Flag.withDescription("Project directory holding .t3/team/roles."),
  Flag.optional,
);
const callerKindFlag = Flag.String("caller-kind").pipe(
  Flag.withDescription("Caller kind: owner | bot | thread."),
  Flag.optional,
);
const callerIdFlag = Flag.String("caller-id").pipe(
  Flag.withDescription("Opaque caller id."),
  Flag.optional,
);
const rolesFlag = Flag.String("role").pipe(
  Flag.withDescription("Thread member role name (comma-separated)."),
  Flag.optional,
);
const botsFlag = Flag.String("bot").pipe(
  Flag.withDescription("Bot member as role:botId (comma-separated)."),
  Flag.optional,
);
const tasksFlag = Flag.String("task").pipe(
  Flag.withDescription("Task title (comma-separated)."),
  Flag.optional,
);
const outcomeFlag = Flag.String("outcome").pipe(Flag.optional);
const summaryFlag = Flag.String("summary").pipe(Flag.optional);
const artifactFlag = Flag.String("artifact").pipe(
  Flag.withDescription("Artifact / evidence reference (comma-separated)."),
  Flag.optional,
);
const reasonFlag = Flag.String("reason").pipe(Flag.optional);
const detailFlag = Flag.String("detail").pipe(Flag.optional);
const timeoutMsFlag = Flag.String("timeout-ms").pipe(
  Flag.withDescription("Member timeout in milliseconds (default 10min)."),
  Flag.optional,
);
const graceMsFlag = Flag.String("grace-ms").pipe(
  Flag.withDescription("Missing-receipt grace period in milliseconds (default 60s)."),
  Flag.optional,
);

function optionalMs(option: Option.Option<string>): number | undefined {
  const raw = Option.getOrUndefined(option);
  if (raw === undefined || raw.trim().length === 0) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new TeamValidationError("timeout-ms/grace-ms must be a non-negative number");
  }
  return parsed;
}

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

function failBotError(error: unknown): Effect.Effect<void> {
  if (error instanceof BotNotFoundError) return failWith("bot not found");
  if (error instanceof BotMessageNotFoundError) return failWith("bot message not found");
  if (error instanceof ApprovalNotFoundError) return failWith("approval not found");
  if (error instanceof BotValidationError || error instanceof ApprovalInvalidStateError) {
    return failWith(error.message);
  }
  return Effect.fail(error);
}

function splitTools(raw: Option.Option<string>): ReadonlyArray<string> {
  if (Option.isNone(raw)) return [];
  return raw.value.split(",").map((tool) => tool.trim());
}

function splitList(value: Option.Option<string>): ReadonlyArray<string> {
  if (Option.isNone(value)) return [];
  return value.value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function parseTeamError(error: unknown): string | null {
  if (error instanceof TeamNotFoundError) return "team not found";
  if (error instanceof TeamRoleNotFoundError) return "team role not found";
  if (error instanceof TeamValidationError || error instanceof TeamRoleValidationError) {
    return error.message;
  }
  return null;
}

const teamRolesCommand = Command.make("roles", {
  baseDir: baseDirFlag,
  projectDir: projectDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List role definitions under the project .t3/team/roles directory."),
  Command.withHandler(({ projectDir, json }) =>
    Effect.gen(function* () {
      const dir = Option.getOrUndefined(projectDir) ?? "";
      let result: { roles: ReadonlyArray<unknown>; errors: ReadonlyArray<unknown> };
      try {
        result = listRoles(dir);
      } catch (error) {
        const message = parseTeamError(error);
        if (message !== null) return yield* failWith(message);
        return yield* Effect.fail(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(result, null, 2) : result.roles.map((role) => (role as { name: string }).name).join("\n"),
      );
    }),
  ),
);

const teamListCommand = Command.make("list", {
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List temporary teams formed by the extension layer."),
  Command.withHandler(({ baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      const rows = listTeams(stateDir);
      yield* printOutput(() => {
        if (json) return JSON.stringify({ teams: rows }, null, 2);
        if (rows.length === 0) return "no teams formed";
        return rows
          .map((row) => `${row.id}  ${row.status}  ${row.callerKind}:${row.callerId}`)
          .join("\n");
      });
    }),
  ),
);

const teamShowCommand = Command.make("show", {
  teamId: Argument.String("team-id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show details of a temporary team."),
  Command.withHandler(({ teamId, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let view: Awaited<ReturnType<typeof getTeam>>;
      try {
        view = getTeam(stateDir, teamId);
      } catch (error) {
        const message = parseTeamError(error);
        if (message !== null) return yield* failWith(message);
        return yield* Effect.fail(error);
      }
      yield* printOutput(() =>
        json
          ? JSON.stringify(view, null, 2)
          : `${view.team.id}  ${view.team.status}  ${view.team.callerKind}:${view.team.callerId}  members=${view.members.length} tasks=${view.tasks.length}`,
      );
    }),
  ),
);

const teamFormCommand = Command.make("form", {
  baseDir: baseDirFlag,
  projectDir: projectDirFlag,
  callerKind: callerKindFlag,
  callerId: callerIdFlag,
  roles: rolesFlag,
  bots: botsFlag,
  tasks: tasksFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Form a one-off team from project role definitions."),
  Command.withHandler(({ baseDir, projectDir, callerKind, callerId, roles, bots, tasks, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      const threadMembers = splitList(roles).map((roleName) => ({
        roleName,
        kind: "thread" as const,
      }));
      const botMembers = splitList(bots).map((entry) => {
        const [roleName, botId] = entry.split(":");
        return {
          roleName: (roleName ?? "").trim(),
          kind: "bot" as const,
          botId: (botId ?? "").trim(),
        };
      });
      const taskInputs = splitList(tasks).map((title) => ({ title }));
      let view: Awaited<ReturnType<typeof formTeam>>;
      try {
        view = formTeam(stateDir, {
          callerKind: Option.getOrUndefined(callerKind) ?? "",
          callerId: Option.getOrUndefined(callerId) ?? "",
          projectDir: Option.getOrUndefined(projectDir) ?? "",
          members: [...threadMembers, ...botMembers],
          tasks: taskInputs,
        });
      } catch (error) {
        const message = parseTeamError(error);
        if (message !== null) return yield* failWith(message);
        return yield* Effect.fail(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(view, null, 2) : `${view.team.id} ${view.team.status}`,
      );
    }),
  ),
);

const teamTaskCommand = Command.make("task", {
  teamId: Argument.String("team-id"),
  taskId: Argument.String("task-id"),
  baseDir: baseDirFlag,
  status: statusFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Move a task board item to a new status."),
  Command.withHandler(({ teamId, taskId, baseDir, status, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let task: Awaited<ReturnType<typeof updateTaskStatus>>;
      try {
        task = updateTaskStatus(stateDir, teamId, taskId, Option.getOrUndefined(status) ?? "");
      } catch (error) {
        const message = parseTeamError(error);
        if (message !== null) return yield* failWith(message);
        return yield* Effect.fail(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(task, null, 2) : `${task.id} ${task.status}`,
      );
    }),
  ),
);

const teamReceiptCommand = Command.make("receipt", {
  teamId: Argument.String("team-id"),
  memberId: Argument.String("member-id"),
  baseDir: baseDirFlag,
  outcome: outcomeFlag,
  summary: summaryFlag,
  artifact: artifactFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Record a worker member receipt (success or failure)."),
  Command.withHandler(({ teamId, memberId, baseDir, outcome, summary, artifact, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let view: Awaited<ReturnType<typeof submitReceipt>>;
      try {
        view = submitReceipt(stateDir, teamId, memberId, {
          outcome: Option.getOrUndefined(outcome) ?? "",
          summary: Option.getOrUndefined(summary) ?? "",
          artifacts: splitList(artifact),
        });
      } catch (error) {
        const message = parseTeamError(error);
        if (message !== null) return yield* failWith(message);
        return yield* Effect.fail(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(view, null, 2) : `${view.team.id} ${view.team.status}`,
      );
    }),
  ),
);

const teamEscalateCommand = Command.make("escalate", {
  teamId: Argument.String("team-id"),
  baseDir: baseDirFlag,
  reason: reasonFlag,
  detail: detailFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Escalate a team back to its caller (failure / timeout / missing receipt)."),
  Command.withHandler(({ teamId, baseDir, reason, detail, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let escalation: Awaited<ReturnType<typeof escalateTeam>>;
      try {
        escalation = escalateTeam(
          stateDir,
          teamId,
          Option.getOrUndefined(reason) ?? "",
          Option.getOrUndefined(detail) ?? "",
        );
      } catch (error) {
        const message = parseTeamError(error);
        if (message !== null) return yield* failWith(message);
        return yield* Effect.fail(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(escalation, null, 2) : `${escalation.id} ${escalation.reason}`,
      );
    }),
  ),
);

const teamFinishCommand = Command.make("finish", {
  teamId: Argument.String("team-id"),
  baseDir: baseDirFlag,
  status: statusFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Close a temporary team with a terminal status."),
  Command.withHandler(({ teamId, baseDir, status, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let team: Awaited<ReturnType<typeof finishTeam>>;
      try {
        team = finishTeam(stateDir, teamId, Option.getOrUndefined(status) ?? "");
      } catch (error) {
        const message = parseTeamError(error);
        if (message !== null) return yield* failWith(message);
        return yield* Effect.fail(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(team, null, 2) : `${team.id} ${team.status}`,
      );
    }),
  ),
);

const teamScanCommand = Command.make("scan", {
  baseDir: baseDirFlag,
  timeoutMs: timeoutMsFlag,
  graceMs: graceMsFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Collect worker receipts and scan for timeout / missing-receipt escalations."),
  Command.withHandler(({ baseDir, timeoutMs, graceMs, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      collectWorkerReceipts(stateDir);
      const report = scanTeamTimeouts(stateDir, new Date().toISOString(), {
        timeoutMs: optionalMs(timeoutMs),
        graceMs: optionalMs(graceMs),
      });
      yield* printOutput(() =>
        json
          ? JSON.stringify(report, null, 2)
          : `escalated=${report.teamsEscalated} failed=${report.membersFailed} escalations=${report.escalations.length}`,
      );
    }),
  ),
);

const teamCommand = Command.make("team").pipe(
  Command.withDescription("Manage one-off agent teams formed by the extension layer."),
  Command.withSubcommands([
    teamRolesCommand,
    teamListCommand,
    teamShowCommand,
    teamFormCommand,
    teamTaskCommand,
    teamReceiptCommand,
    teamEscalateCommand,
    teamFinishCommand,
    teamScanCommand,
  ]),
);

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

const botListCommand = Command.make("list", {
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List bots tracked by the extension layer."),
  Command.withHandler(({ baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      const rows = listBots(stateDir);
      yield* printOutput(() => {
        if (json) return JSON.stringify({ bots: rows }, null, 2);
        if (rows.length === 0) return "no bots tracked";
        return rows
          .map((row) => `${row.id}  ${row.name}  ${row.role ?? "-"}  ${row.model ?? "-"}`)
          .join("\n");
      });
    }),
  ),
);

const botShowCommand = Command.make("show", {
  botId: Argument.String("bot-id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show details of a tracked bot."),
  Command.withHandler(({ botId, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let record: BotRecord;
      try {
        record = getBotById(stateDir, botId);
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(record, null, 2) : `${record.id} ${record.name}`,
      );
    }),
  ),
);

const botCreateCommand = Command.make("create", {
  baseDir: baseDirFlag,
  name: nameFlag,
  role: roleFlag,
  model: modelFlag,
  tools: toolsFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Register a bot identity with its own home directory."),
  Command.withHandler(({ baseDir, name, role, model, tools, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let record: BotRecord;
      try {
        record = createBot(stateDir, {
          name: Option.getOrUndefined(name) ?? "",
          ...(Option.isSome(role) ? { role: role.value } : {}),
          ...(Option.isSome(model) ? { model: model.value } : {}),
          tools: splitTools(tools),
        });
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(record, null, 2) : `${record.id} ${record.name}`,
      );
    }),
  ),
);

const botUpdateCommand = Command.make("update", {
  botId: Argument.String("bot-id"),
  baseDir: baseDirFlag,
  name: nameFlag,
  role: roleFlag,
  model: modelFlag,
  tools: toolsFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Update a tracked bot's identity configuration."),
  Command.withHandler(({ botId, baseDir, name, role, model, tools, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let record: BotRecord;
      try {
        record = updateBotById(stateDir, botId, {
          ...(Option.isSome(name) ? { name: name.value } : {}),
          ...(Option.isSome(role) ? { role: role.value } : {}),
          ...(Option.isSome(model) ? { model: model.value } : {}),
          ...(Option.isSome(tools) ? { tools: splitTools(tools) } : {}),
        });
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(record, null, 2) : `${record.id} ${record.name}`,
      );
    }),
  ),
);

const botRemoveCommand = Command.make("rm", {
  botId: Argument.String("bot-id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Drop a bot identity and its home directory from the extension layer."),
  Command.withHandler(({ botId, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      try {
        removeBot(stateDir, botId);
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => (json ? JSON.stringify({ removed: true }) : "removed"));
    }),
  ),
);

const memoryListCommand = Command.make("list", {
  botId: Argument.String("bot-id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List persisted memory notes for a bot."),
  Command.withHandler(({ botId, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let notes: ReadonlyArray<{ id: string; at: string; text: string }>;
      try {
        notes = listBotMemory(stateDir, botId);
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => {
        if (json) return JSON.stringify({ notes }, null, 2);
        if (notes.length === 0) return "no memory notes";
        return notes.map((note) => `${note.id}  ${note.at}  ${note.text}`).join("\n");
      });
    }),
  ),
);

const memoryAddCommand = Command.make("add", {
  botId: Argument.String("bot-id"),
  text: Argument.String("text"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Append a memory note to a bot's own memory file."),
  Command.withHandler(({ botId, text, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let note: { id: string; at: string; text: string };
      try {
        note = rememberBot(stateDir, botId, text);
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify({ note }, null, 2) : `${note.id} ${note.text}`,
      );
    }),
  ),
);

const memoryCommand = Command.make("memory").pipe(
  Command.withDescription("Read and write a bot's persisted memory files."),
  Command.withSubcommands([memoryListCommand, memoryAddCommand]),
);

const msgListCommand = Command.make("list", {
  botId: Argument.String("bot-id"),
  baseDir: baseDirFlag,
  status: statusFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List mailbox messages for a bot, optionally filtered by status."),
  Command.withHandler(({ botId, baseDir, status, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let messages: ReadonlyArray<BotMessageRecord>;
      try {
        messages = listBotMessageRecords(
          stateDir,
          botId,
          Option.getOrUndefined(status) as BotMessageRecord["status"] | undefined,
        );
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => {
        if (json) return JSON.stringify({ messages }, null, 2);
        if (messages.length === 0) return "no messages";
        return messages
          .map((message) => `${message.id}  ${message.direction}  ${message.status}  ${message.text}`)
          .join("\n");
      });
    }),
  ),
);

const msgDispatchCommand = Command.make("dispatch", {
  botId: Argument.String("bot-id"),
  text: Argument.String("text"),
  baseDir: baseDirFlag,
  thread: threadFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Dispatch a message to a bot and record the wakeup command."),
  Command.withHandler(({ botId, text, baseDir, thread, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let message: BotMessageRecord;
      try {
        message = dispatchToBot(stateDir, botId, {
          text,
          ...(Option.isSome(thread) ? { threadId: thread.value } : {}),
        });
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => JSON.stringify(message, null, 2));
    }),
  ),
);

const msgWakeCommand = Command.make("wake", {
  botId: Argument.String("bot-id"),
  messageId: Argument.String("message-id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "Refused: waking requires the running server ext RPC (bot.message.wake) so the core bridge dispatches.",
  ),
  Command.withHandler(({ botId: _botId, messageId: _messageId, baseDir: _baseDir, json: _json }) =>
    Effect.gen(function* () {
      yield* failBotError(
        new BotValidationError(
          "bot msg wake requires the running server (POST /ext/rpc bot.message.wake); a standalone CLI process cannot dispatch to the core orchestrator",
        ),
      );
    }),
  ),
);

const msgReplyCommand = Command.make("reply", {
  botId: Argument.String("bot-id"),
  messageId: Argument.String("message-id"),
  text: Argument.String("text"),
  baseDir: baseDirFlag,
  thread: threadFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Record a bot reply linked to an inbound dispatch and mark it replied."),
  Command.withHandler(({ botId, messageId, text, baseDir, thread, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let result: { reply: BotMessageRecord; original: BotMessageRecord };
      try {
        result = replyToBot(stateDir, botId, {
          replyToId: messageId,
          text,
          ...(Option.isSome(thread) ? { threadId: thread.value } : {}),
        });
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() =>
        json ? JSON.stringify(result, null, 2) : `${result.reply.id} replied to ${result.original.id}`,
      );
    }),
  ),
);

const msgArchiveCommand = Command.make("archive", {
  botId: Argument.String("bot-id"),
  messageId: Argument.String("message-id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Archive a mailbox message."),
  Command.withHandler(({ botId, messageId, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let archived: BotMessageRecord;
      try {
        archived = archiveMessage(stateDir, botId, messageId);
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => JSON.stringify(archived, null, 2));
    }),
  ),
);

const msgCommand = Command.make("msg").pipe(
  Command.withDescription("Bot mailbox: dispatch, wake, reply and archive messages."),
  Command.withSubcommands([
    msgListCommand,
    msgDispatchCommand,
    msgWakeCommand,
    msgReplyCommand,
    msgArchiveCommand,
  ]),
);

const approvalListCommand = Command.make("list", {
  baseDir: baseDirFlag,
  status: statusFlag,
  bot: botFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List write-operation approval requests, optionally filtered."),
  Command.withHandler(({ baseDir, status, bot, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let approvals: ReadonlyArray<ApprovalRecord>;
      try {
        approvals = listApprovalRecords(stateDir, {
          ...(Option.isSome(status) ? { status: status.value as ApprovalRecord["status"] } : {}),
          ...(Option.isSome(bot) ? { botId: bot.value } : {}),
        });
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => {
        if (json) return JSON.stringify({ approvals }, null, 2);
        if (approvals.length === 0) return "no approvals";
        return approvals
          .map((item) => `${item.id}  ${item.status}  ${item.opType}  ${item.target}`)
          .join("\n");
      });
    }),
  ),
);

const approvalSubmitCommand = Command.make("submit", {
  opType: Argument.String("op-type"),
  target: Argument.String("target"),
  baseDir: baseDirFlag,
  bot: botFlag,
  payload: payloadFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Queue a write-operation approval request (not effective until approved)."),
  Command.withHandler(({ opType, target, baseDir, bot, payload, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let approval: ApprovalRecord;
      try {
        approval = submitApproval(stateDir, {
          opType,
          target,
          ...(Option.isSome(bot) ? { botId: bot.value } : {}),
          ...(Option.isSome(payload) ? { payload: payload.value } : {}),
        });
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => JSON.stringify(approval, null, 2));
    }),
  ),
);

const approvalGetCommand = Command.make("get", {
  id: Argument.String("id"),
  baseDir: baseDirFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show one approval request."),
  Command.withHandler(({ id, baseDir, json }) =>
    Effect.gen(function* () {
      const stateDir = yield* resolveStateDir(baseDir);
      let approval: ApprovalRecord;
      try {
        approval = getApprovalById(stateDir, id);
      } catch (error) {
        return yield* failBotError(error);
      }
      yield* printOutput(() => JSON.stringify(approval, null, 2));
    }),
  ),
);

function approvalDecideCommand(
  name: string,
  description: string,
  decide: (stateDir: string, approvalId: string) => ApprovalRecord,
) {
  return Command.make(name, {
    id: Argument.String("id"),
    baseDir: baseDirFlag,
    json: jsonFlag,
  }).pipe(
    Command.withDescription(description),
    Command.withHandler(({ id, baseDir, json }) =>
      Effect.gen(function* () {
        const stateDir = yield* resolveStateDir(baseDir);
        let approval: ApprovalRecord;
        try {
          approval = decide(stateDir, id);
        } catch (error) {
          return yield* failBotError(error);
        }
        yield* printOutput(() =>
          json ? JSON.stringify(approval, null, 2) : `${approval.id} ${approval.status}`,
        );
      }),
    ),
  );
}

const approvalCommand = Command.make("approval").pipe(
  Command.withDescription("Write-operation approval gate: submit, list, decide or withdraw."),
  Command.withSubcommands([
    approvalListCommand,
    approvalSubmitCommand,
    approvalGetCommand,
    approvalDecideCommand("approve", "Approve a pending approval request.", approveApproval),
    approvalDecideCommand("reject", "Reject a pending approval request.", rejectApproval),
    approvalDecideCommand("withdraw", "Withdraw a pending approval request.", withdrawApproval),
  ]),
);

const botCommand = Command.make("bot").pipe(
  Command.withDescription("Manage bot identities, mailbox, memory and approval gate."),
  Command.withSubcommands([
    botListCommand,
    botShowCommand,
    botCreateCommand,
    botUpdateCommand,
    botRemoveCommand,
    memoryCommand,
    msgCommand,
    approvalCommand,
  ]),
);

export const extCommand = Command.make("ext").pipe(
  Command.withDescription("Manage extension-layer state (worktree entity, bots, approval gate, agent teams)."),
  Command.withSubcommands([worktreeCommand, botCommand, teamCommand]),
);

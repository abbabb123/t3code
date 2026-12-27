// oxlint-disable effecttsgo/node-builtin-import -- test setup isolates host git config before Effect loads.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

// Cloud VMs rewrite GitHub remotes through url.insteadOf and enable untrackedCache.
// Isolate tests onto a temporary global config that keeps commit identity only.
const readGlobal = (key: string): string | undefined => {
  try {
    const value = NodeChildProcess.execFileSync("git", ["config", "--global", "--get", key], {
      encoding: "utf8",
    }).trim();
    return value === "" ? undefined : value;
  } catch {
    return undefined;
  }
};

const isolatedDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-git-config-"));
const isolatedPath = NodePath.join(isolatedDir, "config");
const userName = readGlobal("user.name") ?? "T3 Test";
const userEmail = readGlobal("user.email") ?? "t3-test@example.com";
NodeFS.writeFileSync(
  isolatedPath,
  `[user]\n\tname = ${userName}\n\temail = ${userEmail}\n[core]\n\tfsmonitor = false\n`,
);
process.env.GIT_CONFIG_GLOBAL = isolatedPath;
process.env.GIT_CONFIG_SYSTEM = isolatedPath;
process.env.GIT_CONFIG_NOSYSTEM = "1";

// Override inherited autocrlf, signing and init-branch settings through env so every git child gets stable fixtures.
const entries: ReadonlyArray<readonly [key: string, value: string]> = [
  ["core.autocrlf", "false"],
  ["core.filemode", "false"],
  ["core.longpaths", "true"],
  // Host fsmonitor leaves a Unix socket in .git that fixture copies cannot clone.
  ["core.fsmonitor", "false"],
  ["commit.gpgsign", "false"],
  ["tag.gpgsign", "false"],
  ["init.defaultBranch", "main"],
];

const existing = Number(process.env.GIT_CONFIG_COUNT ?? "0");
process.env.GIT_CONFIG_COUNT = String(existing + entries.length);
entries.forEach(([key, value], index) => {
  process.env[`GIT_CONFIG_KEY_${existing + index}`] = key;
  process.env[`GIT_CONFIG_VALUE_${existing + index}`] = value;
});

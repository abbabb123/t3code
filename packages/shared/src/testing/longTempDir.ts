// oxlint-disable effecttsgo/node-builtin-import -- runs once at test setup, outside any Effect runtime.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";

// Windows runner temp paths use 8.3 names; canonicalize to long names before equality checks.
// macOS tmpdir is often `/var/...` while realpath is `/private/var/...`; tests that compare
// those strings otherwise fail even when the product stored the canonical path.
// oxlint-disable-next-line t3code/no-global-process-runtime -- test bootstrap needs the real host before Effect is loaded.
if (process.platform === "win32" || process.platform === "darwin") {
  try {
    const canonical = NodeFS.realpathSync.native(NodeOS.tmpdir());
    if (process.platform === "win32") {
      process.env.TEMP = canonical;
      process.env.TMP = canonical;
    } else {
      process.env.TMPDIR = canonical;
    }
  } catch {}
}

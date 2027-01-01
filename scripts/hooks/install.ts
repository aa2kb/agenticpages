/** Turns on the hooks in this folder after `pnpm install`, in a Git clone only and never on a build server. */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

if (existsSync(".git") && !process.env.CI) {
  spawnSync("git", ["config", "core.hooksPath", "scripts/hooks"]);
}

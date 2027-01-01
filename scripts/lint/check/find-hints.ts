import { join } from "node:path";

import { findTool } from "./find-tool.ts";
import { parseLintReport } from "./parse-lint-report.ts";
import type { Problem } from "./problem.ts";
import type { Repository } from "./repository.ts";
import { runCommand } from "./run-command.ts";

const aims = join(import.meta.dirname, "..", "aim.jsonc");
const code = /\.[cm]?tsx?$/u;
const changedFiles: readonly string[] = ["diff", "--name-only", "--relative", "HEAD"];

/** Lists where the changed files are larger or more complex than we aim for. */
export async function findHints({ files, root }: Repository): Promise<readonly Problem[]> {
  const changed = await runCommand({ args: changedFiles, folder: root, program: "git" });
  const ours = changed.output
    .split("\n")
    .filter((file) => code.test(file) && !file.includes(".test.") && files.includes(file));
  if (ours.length === 0) return [];
  const args = ["--config", aims, "--format", "json", ...ours];
  const { output } = await runCommand({ args, folder: root, program: findTool("oxlint") });
  return parseLintReport(output);
}

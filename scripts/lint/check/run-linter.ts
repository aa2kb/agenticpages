import { findTool } from "./find-tool.ts";
import { runCommand } from "./run-command.ts";

/** Runs every lint rule on a folder, with the types of its packages, and returns the JSON report. */
export async function runLinter(root: string): Promise<string> {
  const { errors, output } = await runCommand({
    args: [
      `OXLINT_TSGOLINT_PATH=${findTool("tsgolint")}`,
      findTool("oxlint"),
      "--disable-nested-config",
      "--no-ignore=cli",
      "--format",
      "json",
      ".",
    ],
    folder: root,
    program: "env",
  });
  if (!output.trimStart().startsWith("{")) throw new Error(`The linter failed. ${errors}${output}`);
  return output;
}

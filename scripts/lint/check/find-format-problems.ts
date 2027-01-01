import { join } from "node:path";

import { findTool } from "./find-tool.ts";
import type { Problem } from "./problem.ts";
import type { Repository } from "./repository.ts";
import { runCommand } from "./run-command.ts";

const formatted = /\.(?:[cm]?[jt]sx?|css)$/u;
const config = join(import.meta.dirname, "..", "format.json");

/** Lists the files that the formatter would change. */
export async function findFormatProblems({ files, root }: Repository): Promise<readonly Problem[]> {
  const ours = files.filter((file) => formatted.test(file));
  if (ours.length === 0) return [];
  const { errors, exitCode, output } = await runCommand({
    args: ["--config", config, "--list-different", ...ours],
    folder: root,
    program: findTool("oxfmt"),
  });
  const different = output.split("\n").filter(Boolean);
  if (exitCode !== 0 && different.length === 0) throw new Error(`The formatter failed. ${errors}`);
  return different.map((file) => ({
    file,
    line: 1,
    message: "This file is not formatted. Run pnpm lint --fix.",
    rule: "format",
    weight: 1,
  }));
}

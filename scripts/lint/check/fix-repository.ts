import { join } from "node:path";

import { findTool } from "./find-tool.ts";
import { listManualFixes } from "./list-manual-fixes.ts";
import type { Repository } from "./repository.ts";
import { runCommand } from "./run-command.ts";

const config = join(import.meta.dirname, "..", "format.json");
const formatted = /\.(?:[cm]?[jt]sx?|css)$/u;

async function formatFiles({ files, root }: Repository): Promise<void> {
  const ours = files.filter((file) => formatted.test(file));
  if (ours.length === 0) return;
  const args = ["--config", config, "--write", ...ours];
  await runCommand({ args, folder: root, program: findTool("oxfmt") });
}

/**
 * Repairs what can be repaired without a person: the layout and the reviewed lint fixes.
 * The rules without a reviewed fix are off in this run, so a comment that allows one of them looks
 * unused. That report is off too, or the linter would delete the comment.
 */
export async function fixRepository(repository: Repository): Promise<void> {
  await formatFiles(repository);
  const manual = await listManualFixes();
  const skipped = manual.flatMap((rule) => ["--allow", rule]);
  await runCommand({
    args: [
      `OXLINT_TSGOLINT_PATH=${findTool("tsgolint")}`,
      findTool("oxlint"),
      "--disable-nested-config",
      "--fix",
      "--report-unused-disable-directives-severity=off",
      ...skipped,
      ".",
    ],
    folder: repository.root,
    program: "env",
  });
  await formatFiles(repository);
}

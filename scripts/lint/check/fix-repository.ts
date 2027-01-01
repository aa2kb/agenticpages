import { join } from "node:path";

import { findTool } from "./find-tool.ts";
import { listManualFixes } from "./list-manual-fixes.ts";
import type { Repository } from "./repository.ts";
import { runCommand } from "./run-command.ts";

const config = join(import.meta.dirname, "..", "format.json");
const formatted = /\.(?:[cm]?[jt]sx?|css)$/u;
const pythonRules = join(import.meta.dirname, "..", "ruff.toml");

async function formatFiles({ files, root }: Repository): Promise<void> {
  const ours = files.filter((file) => formatted.test(file));
  if (ours.length === 0) return;
  const args = ["--config", config, "--write", ...ours];
  await runCommand({ args, folder: root, program: findTool("oxfmt") });
}

/** Repairs the layout of the Python scripts. This formatter never changes what a script does. */
async function formatPython({ files, root }: Repository): Promise<void> {
  const ours = files.filter((file) => file.endsWith(".py"));
  if (ours.length === 0) return;
  const args = ["format", "--config", pythonRules, ...ours];
  await runCommand({ args, folder: root, program: findTool("ruff") });
}

/**
 * Repairs what can be repaired without a person: the layout, the return types that the compiler
 * already knows and the reviewed lint fixes.
 * The rules without a reviewed fix are off in this run, so a comment that allows one of them looks
 * unused. That report is off too, or the linter would delete the comment.
 */
export async function fixRepository(repository: Repository): Promise<void> {
  await Promise.all([formatFiles(repository), formatPython(repository)]);
  // Only loaded here, so that the check can still name a tool when nothing is installed.
  const { addReturnTypes } = await import("../return-types/add-return-types.ts");
  await addReturnTypes(repository);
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

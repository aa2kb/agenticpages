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

/** Repairs what can be repaired without a person: the layout and the reviewed lint fixes. */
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
      ...skipped,
      ".",
    ],
    folder: repository.root,
    program: "env",
  });
  await formatFiles(repository);
}

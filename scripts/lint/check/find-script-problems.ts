import { join, relative } from "node:path";

import { findTool } from "./find-tool.ts";
import { isRecord } from "./is-record.ts";
import { listRecords } from "./list-records.ts";
import type { Problem } from "./problem.ts";
import type { Repository } from "./repository.ts";
import type { Command } from "./run-command.ts";
import { runCommand } from "./run-command.ts";

async function readReport(command: Command): Promise<readonly Readonly<Record<string, unknown>>[]> {
  const { errors, output } = await runCommand(command);
  if (!output.startsWith("[")) throw new Error(`${command.program} failed. ${errors}`);
  return listRecords(JSON.parse(output));
}

async function checkPython(root: string, files: readonly string[]): Promise<readonly Problem[]> {
  const config = join(import.meta.dirname, "..", "ruff.toml");
  const args = ["check", "--config", config, "--output-format", "json", ...files];
  const report = await readReport({ args, folder: root, program: findTool("ruff") });
  return report.map((item) => ({
    file: relative(root, String(item.filename)),
    line: isRecord(item.location) ? Number(item.location.row) : 1,
    message: String(item.message),
    rule: `ruff/${String(item.code)}`,
    weight: 1,
  }));
}

async function checkShell(root: string, files: readonly string[]): Promise<readonly Problem[]> {
  const args = ["--format", "json", "--external-sources", ...files];
  const report = await readReport({ args, folder: root, program: findTool("shellcheck") });
  return report.map((item) => ({
    file: String(item.file),
    line: Number(item.line),
    message: String(item.message),
    rule: `shellcheck/SC${String(item.code)}`,
    weight: 1,
  }));
}

/** Lints the Python and shell scripts of a repository. */
export async function findScriptProblems(repository: Repository): Promise<readonly Problem[]> {
  const { files, root } = repository;
  const python = files.filter((file) => file.endsWith(".py"));
  const shell = files.filter((file) => file.endsWith(".sh"));
  const reports = await Promise.all([
    python.length === 0 ? [] : checkPython(root, python),
    shell.length === 0 ? [] : checkShell(root, shell),
  ]);
  return reports.flat();
}

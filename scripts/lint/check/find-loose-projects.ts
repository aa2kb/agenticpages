import { findTool } from "./find-tool.ts";
import { isRecord } from "./is-record.ts";
import { listProjects } from "./list-projects.ts";
import type { Problem } from "./problem.ts";
import { readStrictSettings } from "./read-strict-settings.ts";
import type { Repository } from "./repository.ts";
import { runCommand } from "./run-command.ts";

async function readSettings(root: string, project: string): Promise<Record<string, unknown>> {
  const { errors, exitCode, output } = await runCommand({
    args: ["--showConfig", "--project", project],
    folder: root,
    program: findTool("tsc"),
  });
  if (exitCode !== 0) throw new Error(`${project} cannot be read. ${output}${errors}`);
  const config = JSON.parse(output) as unknown;
  return isRecord(config) && isRecord(config.compilerOptions) ? config.compilerOptions : {};
}

/** CommonJS cannot keep imports as written, so such a project checks each file by itself instead. */
function isAccepted(name: string, settings: Readonly<Record<string, unknown>>): boolean {
  const isCommonJs = String(settings.module).toLowerCase() === "commonjs";
  return name === "verbatimModuleSyntax" && isCommonJs && settings.isolatedModules === true;
}

async function findLooseSettings(root: string, project: string): Promise<readonly Problem[]> {
  const settings = await readSettings(root, project);
  const loose = [...readStrictSettings()]
    .filter(([name, expected]) => (settings[name] === true) !== expected)
    .filter(([name]) => !isAccepted(name, settings))
    .map(([name]) => name);
  if (loose.length === 0) return [];
  const message = `Extend the shared tsconfig.strict.json last, and do not change: ${loose.join(", ")}.`;
  return [{ file: project, line: 1, message, rule: "settings", weight: 1 }];
}

/** Finds TypeScript projects that lower the shared compiler settings. */
export async function findLooseProjects(repository: Repository): Promise<readonly Problem[]> {
  const found = await Promise.all(
    listProjects(repository).map(async (project) => findLooseSettings(repository.root, project)),
  );
  return found.flat();
}

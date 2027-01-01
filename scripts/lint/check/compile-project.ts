import { relative, resolve } from "node:path";

import { findTool } from "./find-tool.ts";
import type { Problem } from "./problem.ts";
import { runCommand } from "./run-command.ts";

/** What the compiler says about one TypeScript project. */
export type CompiledProject = {
  readonly errors: readonly Problem[];
  /** Every file that the compiler checked. */
  readonly files: readonly string[];
  readonly project: string;
};

const noCode = "TS18003";
const placeAdvice =
  "When a script puts its code in another folder, let that script write this project there too.";
const typeError = /^(?<file>.+?)\((?<line>\d+),\d+\): error (?<code>TS\d+): (?<message>.+)$/u;

function parseTypeError(root: string, text: string): Problem | undefined {
  const found = typeError.exec(text)?.groups;
  if (found?.file === undefined || found.code === undefined) return undefined;
  const { code, line = "1", message = "" } = found;
  const file = relative(root, resolve(root, found.file));
  return { file, line: Number(line), message, rule: code, weight: 1 };
}

/** Compiles one TypeScript project without writing files. */
export async function compileProject(root: string, project: string): Promise<CompiledProject> {
  const { errors, output } = await runCommand({
    args: ["--noEmit", "--listFiles", "--pretty", "false", "--project", project],
    folder: root,
    program: findTool("tsc"),
  });
  const lines = output.split("\n");
  const fatal = lines.find((line) => line.startsWith("error TS"));
  if (fatal !== undefined) {
    const advice = fatal.includes(noCode) ? ` ${placeAdvice}` : "";
    throw new Error(`${project} cannot be compiled. ${fatal}${errors}${advice}`);
  }
  return {
    errors: lines
      .map((line) => parseTypeError(root, line))
      .filter((problem) => problem !== undefined),
    files: lines.filter((line) => line.startsWith(`${root}/`)).map((line) => relative(root, line)),
    project,
  };
}

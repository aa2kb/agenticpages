import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";

/** What to run, and where. */
export type Command = {
  readonly args: readonly string[];
  readonly folder: string;
  readonly program: string;
};

/** How a command ended, with everything it printed. */
export type CommandResult = {
  readonly errors: string;
  readonly exitCode: number;
  readonly output: string;
};

/** Runs a program to its end and returns its output, also when it fails. */
export async function runCommand({ args, folder, program }: Command): Promise<CommandResult> {
  // The compiler names files after PWD, which can go through a link and then matches no file.
  const placed = [`PWD=${folder}`, program, ...args];
  const child = spawn("env", placed, { cwd: folder, stdio: ["ignore", "pipe", "pipe"] });
  const exit = new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      resolve(code ?? 1);
    });
  });
  const [output, errors, exitCode] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    exit,
  ]);
  return { errors, exitCode, output };
}

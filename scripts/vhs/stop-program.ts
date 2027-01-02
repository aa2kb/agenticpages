import type { ChildProcess } from "node:child_process";
import { once } from "node:events";

const patienceMs = 2000;

/** Ends a program and waits until it is gone. VHS can hang when it is stopped while it starts, so force follows. */
export async function stopProgram(program: ChildProcess): Promise<void> {
  const hasEnded = program.exitCode !== null || program.signalCode !== null;
  if (hasEnded || program.pid === undefined) return;
  const ended = once(program, "exit");
  program.kill();
  const force = setTimeout(() => {
    program.kill("SIGKILL");
  }, patienceMs);
  await ended;
  clearTimeout(force);
}

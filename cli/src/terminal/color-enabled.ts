import type { Io } from "../types";
/** Honor explicit opt-outs before detecting an interactive terminal. */
export function colorEnabled(io: Io, { noColorFlag }: { noColorFlag: boolean }): boolean {
  if (noColorFlag) return false;
  if (io.env.NO_COLOR !== undefined && io.env.NO_COLOR !== "") return false;
  if (io.env.TERM === "dumb") return false;
  return io.stdoutTTY;
}

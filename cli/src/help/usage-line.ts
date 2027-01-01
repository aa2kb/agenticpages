import { argLabel } from "../reference/arg-label";
import type { Command } from "../types";
import { BIN } from "./identity";
/** Render the command synopsis for terminal help and reference pages. */
export function usageLine(cmd: Command): string {
  const args = cmd.args.map((argument) => argLabel(argument)).join(" ");
  return `${BIN} ${cmd.path}${args ? ` ${args}` : ""}${cmd.flags.length > 0 ? " [options]" : ""}`;
}

import { GLOBAL_FLAGS } from "../args";
import type { Command, Style } from "../types";
import { columns } from "./columns";
import { flagLabel } from "./flag-label";
import { usageLine } from "./usage-line";
/** Describe the arguments, options and examples for one command. */
export function commandHelp(cmd: Command, style: Style): string {
  const parts = [cmd.summary, "", `${style.dim("Usage:")} ${usageLine(cmd)}`];
  if (cmd.args.length > 0) {
    parts.push(
      "",
      style.dim("Arguments:"),
      columns(
        cmd.args.map((a) => [a.name, a.description]),
        style,
      ),
    );
  }
  if (cmd.flags.length > 0) {
    parts.push(
      "",
      style.dim("Options:"),
      columns(
        cmd.flags.map((flag) => [flagLabel(flag), flag.description]),
        style,
      ),
    );
  }
  parts.push(
    "",
    style.dim("Global options:"),
    columns(
      GLOBAL_FLAGS.filter((g) => !cmd.flags.some((flag) => flag.name === g.name)).map((flag) => [
        flagLabel(flag),
        flag.description,
      ]),
      style,
    ),
    "",
    style.dim("Examples:"),
    ...cmd.examples.map((example) => `  ${example}`),
  );
  return parts.join("\n");
}

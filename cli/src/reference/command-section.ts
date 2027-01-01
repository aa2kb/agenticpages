import { flagLabel } from "../help/flag-label";
import { BIN } from "../help/identity";
import { usageLine } from "../help/usage-line";
import type { Command } from "../types";
import { argLabel } from "./arg-label";
import { cell } from "./cell";
import { prose } from "./prose";
/** Render usage, flags and examples for a single command. */
export function commandSection(cmd: Command): string {
  const lines = [
    `## \`${BIN} ${cmd.path}\``,
    "",
    prose(cmd.summary),
    "",
    "```sh",
    usageLine(cmd).replace(/ \[options\]$/, " [flags]"),
    "```",
  ];
  if (cmd.args.length > 0) {
    lines.push("", "| Argument | Description |", "| --- | --- |");
    for (const argument of cmd.args) {
      lines.push(`| \`${cell(argLabel(argument))}\` | ${cell(prose(argument.description))} |`);
    }
  }
  if (cmd.flags.length > 0) {
    lines.push("", "| Flag | Description |", "| --- | --- |");
    for (const flag of cmd.flags) {
      lines.push(`| \`${cell(flagLabel(flag))}\` | ${cell(prose(flag.description))} |`);
    }
  }
  lines.push("", "Examples:", "", "```sh", ...cmd.examples, "```");
  return lines.join("\n");
}

import { bash } from "./completion/bash";
import { fish } from "./completion/fish";
import { tree } from "./completion/tree";
import { zsh } from "./completion/zsh";
/**
 * Shell completion scripts for bash, zsh and fish, generated from the command table so they never drift.
 * Bash output runs on the bash 3.2 that macOS ships.
 */
import type { Command, FlagSpec } from "./types";

export const SHELLS = ["bash", "zsh", "fish"] as const;
export type Shell = (typeof SHELLS)[number];
/** Generate a completion script directly from the registered CLI commands. */
export function completionScript(shell: Shell, commands: Command[], globals: FlagSpec[]): string {
  const nodes = tree(commands);
  return { bash, zsh, fish }[shell](nodes, globals);
}

import type { Command, FlagSpec } from "../types";
/** Merge command and global flags, keeping command-specific descriptions first. */
export const flagsOf = (leaf: Command | null, globals: FlagSpec[]): FlagSpec[] => [
  ...(leaf?.flags ?? []),
  ...globals.filter((g) => !leaf?.flags.some((f) => f.name === g.name)),
];

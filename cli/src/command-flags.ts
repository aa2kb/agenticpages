import { GLOBAL_FLAGS } from "./args";
import type { Command, FlagSpec } from "./types";
/** Apply global flags except where a command defines its own option. */
export function commandFlags(cmd: Command): FlagSpec[] {
  return [
    ...cmd.flags,
    ...GLOBAL_FLAGS.filter((global) => !cmd.flags.some((flag) => flag.name === global.name)),
  ];
}

import type { FlagSpec } from "../types";
/** Show a flag, any alias, the negative form and the value placeholder. */
export const flagLabel = (flag: FlagSpec): string =>
  `${flag.alias ? `-${flag.alias}, ` : ""}--${flag.negatable ? `[no-]${flag.name}` : flag.name}${flag.value ? ` ${flag.value}` : ""}`;

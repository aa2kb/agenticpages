import type { FlagSpec } from "../types";
/** Match flags whose values use file name completion. */
export const takesFile = (f: FlagSpec): boolean => f.value === "<file>" || f.value === "<path>";

import { UsageError } from "../types";
import type { ArgSpec } from "../types";
/** Binds positionals to the command's argument list. */
export function bindArgs(
  specs: ArgSpec[],
  positionals: string[],
  usage: string,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  let i = 0;
  for (const spec of specs) {
    if (spec.variadic) {
      const values = positionals.slice(i);
      i = positionals.length;
      if (spec.required && values.length === 0) {
        throw new UsageError(`Missing <${spec.name}...>`, usage);
      }
      out[spec.name] = values;
      continue;
    }
    const value = positionals[i++];
    if (value === undefined) {
      if (spec.required) throw new UsageError(`Missing <${spec.name}>`, usage);
      continue;
    }
    out[spec.name] = value;
  }
  if (i < positionals.length) {
    throw new UsageError(`Unexpected argument "${positionals[i]}"`, usage);
  }
  return out;
}

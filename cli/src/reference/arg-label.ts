import type { ArgSpec } from "../types";
/** Label the positional argument using the terminal help convention. */
export function argLabel(argument: ArgSpec): string {
  if (argument.variadic) return `<${argument.name}...>`;
  return argument.required ? `<${argument.name}>` : `[${argument.name}]`;
}

import type { Definition, Scope } from "./scope.ts";

/** Finds what gives a name its value, as seen from one block of code. */
export function findDefinition(scope: Scope, name: string): Definition | undefined {
  const variable = scope.set.get(name);
  if (variable !== undefined) return variable.defs[0];
  return scope.upper === null ? undefined : findDefinition(scope.upper, name);
}

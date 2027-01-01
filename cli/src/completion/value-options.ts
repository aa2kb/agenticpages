import type { FlagSpec } from "../types";
import type { Node } from "./tree";
/** Paths skip values that follow non-boolean options. Preserve declaration order. */
export function valueOptions(nodes: Map<string, Node>, globals: FlagSpec[]): string[] {
  const all = [...globals, ...[...nodes.values()].flatMap((entry) => entry.leaf?.flags ?? [])];
  return [
    ...new Set(all.filter((flag) => flag.type !== "boolean").map((flag) => `--${flag.name}`)),
  ];
}

import type { SyntaxNode } from "./syntax-node.ts";

/** Reads what a name is taken from: itself, or the pattern that it holds the rest of. Nothing for one named part. */
export function readWholePattern(name: SyntaxNode): SyntaxNode | undefined {
  const { parent } = name;
  if (parent?.type === "RestElement") return parent.parent;
  return parent?.type === "Property" ? undefined : name;
}

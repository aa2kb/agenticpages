import { isSyntaxNode } from "./is-syntax-node.ts";
import type { SyntaxNode } from "./syntax-node.ts";

/** Lists the nodes in a syntax tree field that holds several of them. */
export function listNodes(field: unknown): readonly SyntaxNode[] {
  const values: readonly unknown[] = Array.isArray(field) ? field : [];
  return values.filter((value) => isSyntaxNode(value));
}

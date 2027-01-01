import type { SyntaxNode } from "./syntax-node.ts";

/** Tells whether a value is a syntax tree node. */
export function isSyntaxNode(value: unknown): value is SyntaxNode {
  return typeof value === "object" && value !== null && "type" in value;
}

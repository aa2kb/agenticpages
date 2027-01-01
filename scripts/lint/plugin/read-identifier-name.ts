import { isSyntaxNode } from "./is-syntax-node.ts";

/** Reads the name of an identifier node, or nothing for any other value. */
export function readIdentifierName(value: unknown): string | undefined {
  if (!isSyntaxNode(value) || value.type !== "Identifier") return undefined;
  return typeof value.name === "string" ? value.name : undefined;
}

import { isSyntaxNode } from "./is-syntax-node.ts";

const functionTypes: ReadonlySet<string> = new Set([
  "ArrowFunctionExpression",
  "FunctionDeclaration",
  "FunctionExpression",
]);

/** Tells whether a value is a function node of any kind. */
export function isFunctionNode(value: unknown): boolean {
  return isSyntaxNode(value) && functionTypes.has(value.type);
}

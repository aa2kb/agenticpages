import { listNodes } from "./list-nodes.ts";
import type { SyntaxNode } from "./syntax-node.ts";

const typeWrappers: ReadonlySet<string> = new Set([
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
]);

function listParts(node: SyntaxNode): readonly unknown[] {
  if (typeWrappers.has(node.type)) return [node.expression];
  if (node.type === "ConditionalExpression") return [node.consequent, node.alternate];
  if (node.type !== "LogicalExpression") return [];
  return node.operator === "&&" ? [node.right] : [node.left, node.right];
}

/** Lists the expressions that can become the value of an expression, such as both sides of `?:`. */
export function listPossibleValues(node: SyntaxNode): readonly SyntaxNode[] {
  const parts = listNodes(listParts(node));
  return parts.length === 0 ? [node] : parts.flatMap((part) => listPossibleValues(part));
}

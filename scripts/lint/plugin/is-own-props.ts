import { isSyntaxNode } from "./is-syntax-node.ts";
import { listNodes } from "./list-nodes.ts";
import { readIdentifierName } from "./read-identifier-name.ts";
import { readWholePattern } from "./read-whole-pattern.ts";
import type { Definition } from "./scope.ts";
import type { SyntaxNode } from "./syntax-node.ts";

const componentWrappers: ReadonlySet<string> = new Set(["forwardRef", "memo"]);

/** Tells whether a function is handed to a method, such as `doors.map(…)`. */
function isCallback({ parent }: SyntaxNode): boolean {
  if (parent?.type !== "CallExpression" || !isSyntaxNode(parent.callee)) return false;
  const method = readIdentifierName(parent.callee.property);
  return method !== undefined && !componentWrappers.has(method);
}

/** Tells whether a name holds all props of its component, or the rest of them. */
export function isOwnProps({ name, node, type }: Definition): boolean {
  const pattern = readWholePattern(name);
  if (type !== "Parameter" || pattern === undefined || isCallback(node)) return false;
  const param = pattern.parent?.type === "AssignmentPattern" ? pattern.parent : pattern;
  return listNodes(node.params).includes(param);
}

import { isFunctionNode } from "./is-function-node.ts";
import { isSyntaxNode } from "./is-syntax-node.ts";
import { listNodes } from "./list-nodes.ts";
import { readIdentifierName } from "./read-identifier-name.ts";
import type { Rule } from "./rule.ts";
import type { SyntaxNode } from "./syntax-node.ts";

const message = "This failure disappears. Throw it, log it or return it as a typed error.";

function listChildren(node: SyntaxNode): readonly SyntaxNode[] {
  const fields = Object.entries(node).filter(([key]) => key !== "parent");
  return fields.flatMap(([, value]) => (isSyntaxNode(value) ? [value] : listNodes(value)));
}

function usesError(node: SyntaxNode, errorName: string | undefined): boolean {
  if (node.type === "ThrowStatement") return true;
  if (errorName !== undefined && readIdentifierName(node) === errorName) return true;
  return listChildren(node).some((child) => usesError(child, errorName));
}

function isSwallowed(body: unknown, binding: unknown): boolean {
  const isPattern = isSyntaxNode(binding) && binding.type !== "Identifier";
  return isSyntaxNode(body) && !isPattern && !usesError(body, readIdentifierName(binding));
}

/** Refuses a catch that neither throws nor uses the error. */
export const noSwallowedErrors: Rule = {
  create: (context) => ({
    CallExpression(node): void {
      const method = isSyntaxNode(node.callee)
        ? readIdentifierName(node.callee.property)
        : undefined;
      const [handler] = listNodes(node.arguments);
      if (method !== "catch" || handler === undefined || !isFunctionNode(handler)) return;
      const [binding] = listNodes(handler.params);
      if (isSwallowed(handler.body, binding)) context.report({ message, node: handler });
    },
    CatchClause(node): void {
      if (isSwallowed(node.body, node.param)) context.report({ message, node });
    },
  }),
};

import { isSyntaxNode } from "./is-syntax-node.ts";
import { listNodes } from "./list-nodes.ts";
import { readIdentifierName } from "./read-identifier-name.ts";
import type { Rule, RuleContext } from "./rule.ts";
import type { SyntaxNode } from "./syntax-node.ts";

const understood: ReadonlySet<string> = new Set(["_", "c", "i", "t", "x", "y", "z"]);

function isOneLineCallback(node: SyntaxNode): boolean {
  return node.type === "ArrowFunctionExpression" && node.loc.start.line === node.loc.end.line;
}

function listBindings(pattern: unknown): readonly SyntaxNode[] {
  if (!isSyntaxNode(pattern)) return [];
  if (pattern.type === "Identifier") return [pattern];
  const single = [pattern.argument, pattern.left, pattern.value];
  const several = [...listNodes(pattern.elements), ...listNodes(pattern.properties)];
  return [...single, ...several].flatMap((part) => listBindings(part));
}

function refuseShortNames(context: RuleContext, pattern: unknown): void {
  for (const binding of listBindings(pattern)) {
    const name = readIdentifierName(binding) ?? "";
    if (name.length === 1 && !understood.has(name)) {
      context.report({ message: `Name \`${name}\` is too short. Use a full word.`, node: binding });
    }
  }
}

/** Allows one-letter names only inside a callback that fits on one line. */
export const shortNames: Rule = {
  create(context) {
    const visitFunction = (node: SyntaxNode): void => {
      if (isOneLineCallback(node)) return;
      for (const param of listNodes(node.params)) refuseShortNames(context, param);
    };
    return {
      ArrowFunctionExpression: visitFunction,
      FunctionDeclaration: visitFunction,
      FunctionExpression: visitFunction,
      VariableDeclarator(node): void {
        refuseShortNames(context, node.id);
      },
    };
  },
};

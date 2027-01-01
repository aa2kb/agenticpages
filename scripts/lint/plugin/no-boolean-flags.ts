import { isSyntaxNode } from "./is-syntax-node.ts";
import { listNodes } from "./list-nodes.ts";
import { readDeclaredType } from "./read-declared-type.ts";
import type { Rule } from "./rule.ts";
import type { SyntaxNode } from "./syntax-node.ts";

const message =
  "Do not pass a true/false switch. Write one function per workflow, or pass a named option.";

function isBooleanParam(param: SyntaxNode): boolean {
  if (param.type !== "AssignmentPattern") {
    return readDeclaredType(param)?.type === "TSBooleanKeyword";
  }
  const { left, right } = param;
  if (isSyntaxNode(right) && typeof right.value === "boolean") return true;
  return isSyntaxNode(left) && isBooleanParam(left);
}

/** Refuses true/false switches beside other parameters. */
export const noBooleanFlags: Rule = {
  create(context) {
    const visitFunction = (node: SyntaxNode): void => {
      const params = listNodes(node.params);
      if (params.length < 2) return;
      for (const param of params.filter((one) => isBooleanParam(one))) {
        context.report({ message, node: param });
      }
    };
    return {
      ArrowFunctionExpression: visitFunction,
      FunctionDeclaration: visitFunction,
      FunctionExpression: visitFunction,
    };
  },
};

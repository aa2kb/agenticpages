import { isSyntaxNode } from "./is-syntax-node.ts";
import { listNodes } from "./list-nodes.ts";
import { readDeclaredType } from "./read-declared-type.ts";
import { readIdentifierName } from "./read-identifier-name.ts";
import type { Rule } from "./rule.ts";
import type { SyntaxNode } from "./syntax-node.ts";

const containers: ReadonlySet<string> = new Set(["Array", "Map", "Set", "WeakMap", "WeakSet"]);
const globalObjects: ReadonlySet<string> = new Set(["global", "globalThis", "self", "window"]);
const message =
  "Global state is shared by every request and test. Keep it inside a function and pass it in, or give a constant list a Readonly type.";

function isReadonlyBinding(binding: unknown): boolean {
  const type = readDeclaredType(binding);
  if (type === undefined) return false;
  if (type.type === "TSTypeOperator") return type.operator === "readonly";
  return readIdentifierName(type.typeName)?.startsWith("Readonly") ?? false;
}

function isEmptyLiteral(value: SyntaxNode): boolean {
  if (value.type === "ArrayExpression") return listNodes(value.elements).length === 0;
  return value.type === "ObjectExpression" && listNodes(value.properties).length === 0;
}

function isMutableContainer(value: unknown): boolean {
  if (!isSyntaxNode(value)) return false;
  if (value.type !== "NewExpression") return isEmptyLiteral(value);
  return containers.has(readIdentifierName(value.callee) ?? "");
}

function isModuleLevel({ declare, parent }: SyntaxNode): boolean {
  return (
    declare !== true && (parent?.type === "Program" || parent?.type === "ExportNamedDeclaration")
  );
}

/** Refuses module-level variables that can change, and writes to the global object. */
export const noGlobalState: Rule = {
  create: (context) => ({
    AssignmentExpression(node): void {
      const target = isSyntaxNode(node.left) ? node.left.object : undefined;
      if (globalObjects.has(readIdentifierName(target) ?? "")) context.report({ message, node });
    },
    VariableDeclaration(node): void {
      if (!isModuleLevel(node)) return;
      for (const declarator of listNodes(node.declarations)) {
        const isMutable = isMutableContainer(declarator.init) && !isReadonlyBinding(declarator.id);
        if (node.kind !== "const" || isMutable) context.report({ message, node: declarator });
      }
    },
  }),
};

import { isFunctionNode } from "./is-function-node.ts";
import { isSyntaxNode } from "./is-syntax-node.ts";
import { listNodes } from "./list-nodes.ts";
import { readIdentifierName } from "./read-identifier-name.ts";
import type { SyntaxNode } from "./syntax-node.ts";

/** An exported function or class with the statement that exports it. */
export type ExportedFunction = {
  readonly name: string;
  readonly statement: SyntaxNode;
};

/** Lists the functions and classes that one export statement declares. */
export function listExportedFunctions(statement: SyntaxNode): readonly ExportedFunction[] {
  const { declaration } = statement;
  if (!isSyntaxNode(declaration)) return [];
  if (isFunctionNode(declaration) || declaration.type === "ClassDeclaration") {
    return [{ name: readIdentifierName(declaration.id) ?? "default", statement }];
  }
  return listNodes(declaration.declarations)
    .filter((declarator) => isFunctionNode(declarator.init))
    .map((declarator) => ({ name: readIdentifierName(declarator.id) ?? "default", statement }));
}

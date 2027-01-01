import { isSyntaxNode } from "./is-syntax-node.ts";
import { listExportedFunctions } from "./list-exported-functions.ts";
import { listNodes } from "./list-nodes.ts";
import type { Comment, Rule } from "./rule.ts";
import type { SyntaxNode } from "./syntax-node.ts";

const fewestWords = 2;

function hasDescription(comment: Comment | undefined): boolean {
  if (comment?.type !== "Block" || !comment.value.startsWith("*")) return false;
  const lines = comment.value.replaceAll(/^\s*\*+/gmu, " ");
  const [beforeTags = ""] = lines.split(/\s@\w/u);
  return beforeTags.trim().split(/\s+/u).filter(Boolean).length >= fewestWords;
}

/** A description stands above the decorators, not between them and the export. */
function findStart(statement: SyntaxNode): SyntaxNode {
  const { declaration } = statement;
  const [decorator] = isSyntaxNode(declaration) ? listNodes(declaration.decorators) : [];
  return decorator ?? statement;
}

/** Requires a short description above every exported function. */
export const documentedExports: Rule = {
  create(context) {
    const visitExport = (statement: SyntaxNode): void => {
      if (hasDescription(context.sourceCode.getCommentsBefore(findStart(statement)).at(-1))) return;
      for (const { name } of listExportedFunctions(statement)) {
        const message = `Exported function \`${name}\` has no description. Add a short /** … */ above it.`;
        context.report({ message, node: statement });
      }
    };
    return { ExportDefaultDeclaration: visitExport, ExportNamedDeclaration: visitExport };
  },
};

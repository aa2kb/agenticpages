import { listExportedFunctions } from "./list-exported-functions.ts";
import type { Rule } from "./rule.ts";
import type { SyntaxNode } from "./syntax-node.ts";

const requestMethod = /^(?:DELETE|GET|HEAD|OPTIONS|PATCH|POST|PUT)$/u;

/** Allows one exported function per file, so that a file has one responsibility. */
export const oneMainExport: Rule = {
  create: (context) => ({
    Program(program): void {
      const statements = Array.isArray(program.body) ? (program.body as readonly SyntaxNode[]) : [];
      const exported = statements
        .filter(({ type }) => type.startsWith("Export"))
        .flatMap((statement) => listExportedFunctions(statement))
        .filter(({ name }) => !requestMethod.test(name));
      for (const { name, statement } of exported.slice(1)) {
        const message = `\`${name}\` is a second main export. Move it to its own file.`;
        context.report({ message, node: statement });
      }
    },
  }),
};

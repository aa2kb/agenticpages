import type { ImportDeclaration, SourceFile } from "typescript/ast";
import { isImportDeclaration, isNamedImports, isStringLiteral, SyntaxKind } from "typescript/ast";

/** One import of a file: the module as the file spells it, and the names it takes. */
export type FileImport = {
  readonly end: number;
  readonly module: string;
  readonly names: readonly string[];
  /** False once other code came before this import. */
  readonly isAtTop: boolean;
  /** Where one more type fits into this import. Only an `import type { … }` has such a place. */
  readonly nextType: number | undefined;
};

type NamedPart = Pick<FileImport, "names" | "nextType">;

function readNames({ importClause }: ImportDeclaration): NamedPart {
  const bindings = importClause?.namedBindings;
  if (bindings === undefined || !isNamedImports(bindings)) {
    return { names: [], nextType: undefined };
  }
  const isForTypes = importClause?.phaseModifier === SyntaxKind.TypeKeyword;
  return {
    names: bindings.elements.map(({ name }) => name.text),
    nextType: isForTypes ? bindings.elements.at(-1)?.end : undefined,
  };
}

/** Reads the imports of a file. */
export function listImports({ statements }: SourceFile): readonly FileImport[] {
  const firstCode = statements.findIndex((statement) => !isImportDeclaration(statement));
  return statements.flatMap((statement, place) => {
    if (!isImportDeclaration(statement) || !isStringLiteral(statement.moduleSpecifier)) return [];
    const isAtTop = firstCode === -1 || place < firstCode;
    const module = statement.moduleSpecifier.text;
    return [{ end: statement.end, isAtTop, module, ...readNames(statement) }];
  });
}

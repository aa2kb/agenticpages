import type { Scope } from "./scope.ts";
import type { SyntaxNode } from "./syntax-node.ts";

/** A comment as the linter hands it to a rule. */
export type Comment = {
  readonly type: string;
  readonly value: string;
};

/** What the linter offers a rule while it visits one file. */
export type RuleContext = {
  readonly filename: string;
  readonly sourceCode: {
    readonly getCommentsBefore: (node: SyntaxNode) => readonly Comment[];
    readonly getScope: (node: SyntaxNode) => Scope;
  };
  readonly report: (finding: { readonly node: SyntaxNode; readonly message: string }) => void;
};

/** The functions a rule runs per node type. */
export type Visitor = Readonly<Record<string, (node: SyntaxNode) => void>>;

/** One house rule. */
export type Rule = {
  readonly create: (context: RuleContext) => Visitor;
};

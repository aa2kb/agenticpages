import type { SyntaxNode } from "./syntax-node.ts";

/** A place that gives a name its value: a parameter, a variable, an import. */
export type Definition = {
  /** The name itself. */
  readonly name: SyntaxNode;
  /** What defines it: the function of a parameter, or the declaration of a variable. */
  readonly node: SyntaxNode;
  readonly type: string;
};

/** The names that one block of code knows, and the block around it. */
export type Scope = {
  readonly set: ReadonlyMap<string, { readonly defs: readonly Definition[] }>;
  readonly upper: Scope | null;
};

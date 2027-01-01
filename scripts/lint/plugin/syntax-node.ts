/** The parts of a syntax tree node that the house rules read. */
export type SyntaxNode = {
  readonly type: string;
  readonly parent?: SyntaxNode;
  readonly loc: {
    readonly start: { readonly line: number };
    readonly end: { readonly line: number };
  };
  readonly [key: string]: unknown;
};

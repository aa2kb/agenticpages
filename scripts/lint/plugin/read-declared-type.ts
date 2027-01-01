import { isSyntaxNode } from "./is-syntax-node.ts";
import type { SyntaxNode } from "./syntax-node.ts";

/** Reads the type written after a variable or parameter name. */
export function readDeclaredType(binding: unknown): SyntaxNode | undefined {
  const annotation = isSyntaxNode(binding) ? binding.typeAnnotation : undefined;
  const type = isSyntaxNode(annotation) ? annotation.typeAnnotation : undefined;
  return isSyntaxNode(type) ? type : undefined;
}

import type { Checker } from "typescript/sync";
import { TypeFormatFlags } from "typescript/sync";

import type { OpenFunction } from "./find-open-function.ts";

/** Writes down what a function returns, as the compiler sees it. */
export function describeReturnType(checker: Checker, { node }: OpenFunction): string {
  const signature = checker.getSignatureFromDeclaration(node);
  const predicate = checker.getTypePredicateOfSignature(signature);
  return predicate === undefined
    ? checker.typeToString(signature.getReturnType(), node, TypeFormatFlags.NoTruncation)
    : checker.typePredicateToString(predicate, node, TypeFormatFlags.NoTruncation);
}

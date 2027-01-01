import type {
  ArrowFunction,
  FunctionDeclaration,
  FunctionExpression,
  GetAccessorDeclaration,
  MethodDeclaration,
  Node,
  SourceFile,
} from "typescript/ast";
import {
  isArrowFunction,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isMethodDeclaration,
} from "typescript/ast";

type FunctionNode =
  | ArrowFunction
  | FunctionDeclaration
  | FunctionExpression
  | GetAccessorDeclaration
  | MethodDeclaration;

/** A function without a return type, and where that type goes in the text of the file. */
export type OpenFunction = { readonly node: FunctionNode; readonly position: number };

function isFunctionNode(node: Node): node is FunctionNode {
  return (
    isArrowFunction(node) ||
    isFunctionDeclaration(node) ||
    isFunctionExpression(node) ||
    isGetAccessorDeclaration(node) ||
    isMethodDeclaration(node)
  );
}

/** Where the head of a function ends: at the arrow, or else at the body. */
function findHeadEnd(node: FunctionNode, source: SourceFile): number | undefined {
  return isArrowFunction(node)
    ? node.equalsGreaterThanToken.getStart(source)
    : node.body?.getStart(source);
}

function findInnermost(source: SourceFile, offset: number): FunctionNode | undefined {
  let found: FunctionNode | undefined;
  function visit(node: Node): void {
    if (offset < node.pos || offset >= node.end) return;
    const end = isFunctionNode(node) ? findHeadEnd(node, source) : undefined;
    if (isFunctionNode(node) && end !== undefined && offset <= end) found = node;
    node.forEachChild(visit);
  }
  visit(source);
  return found;
}

/** Finds the function whose head is at this offset, when a return type can go behind its `)`. */
export function findOpenFunction(source: SourceFile, offset: number): OpenFunction | undefined {
  const node = findInnermost(source, offset);
  if (node === undefined || node.type !== undefined) return undefined;
  const head = source.text.slice(0, findHeadEnd(node, source)).trimEnd();
  return head.endsWith(")") ? { node, position: head.length } : undefined;
}

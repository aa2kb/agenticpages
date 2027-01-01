import type { Node, SourceFile } from "typescript/ast";
import {
  isArrowFunction,
  isFunctionDeclaration,
  isFunctionExpression,
  isMethodDeclaration,
} from "typescript/ast";

/** A return type can put each parameter on its own line, so there must be room for about ten. */
const longestFunction = 40;
const longestFile = 190;

function countLines(text: string): number {
  return text.split("\n").filter((line) => line.trim() !== "").length;
}

function isFunction(node: Node): boolean {
  return (
    isArrowFunction(node) ||
    isFunctionDeclaration(node) ||
    isFunctionExpression(node) ||
    isMethodDeclaration(node)
  );
}

function readLimit(node: Node): number {
  return isFunction(node) ? longestFunction : Infinity;
}

/**
 * Tells whether a part of a file can get a few more lines, without making the file or a function
 * around that part too long for the linter.
 */
export function hasRoom(source: SourceFile, part: Node = source): boolean {
  for (let node = part; node !== source; node = node.parent) {
    const text = source.text.slice(node.getStart(source), node.end);
    if (countLines(text) > readLimit(node)) return false;
  }
  return countLines(source.text) <= longestFile;
}

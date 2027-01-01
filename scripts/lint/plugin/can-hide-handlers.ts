import { findDefinition } from "./find-definition.ts";
import { isOwnProps } from "./is-own-props.ts";
import { isSyntaxNode } from "./is-syntax-node.ts";
import { listNodes } from "./list-nodes.ts";
import { listPossibleValues } from "./list-possible-values.ts";
import { readIdentifierName } from "./read-identifier-name.ts";
import { readWholePattern } from "./read-whole-pattern.ts";
import type { Definition, Scope } from "./scope.ts";
import type { SyntaxNode } from "./syntax-node.ts";

const handlerName = /^on[A-Z]/u;

/** Where the search stands: the names in reach, and the definitions that it already followed. */
type Search = { readonly followed: readonly Definition[]; readonly scope: Scope };

function readKey({ computed, key }: SyntaxNode): string | undefined {
  if (computed === true || !isSyntaxNode(key)) return undefined;
  return readIdentifierName(key) ?? String(key.value);
}

function canPropertyHide(property: SyntaxNode, search: Search): boolean {
  if (property.type === "SpreadElement") return canValueHide(property.argument, search);
  const key = readKey(property);
  return key === undefined || handlerName.test(key);
}

/** Follows a constant to its value. Anything that is set elsewhere stays unknown, so it can hide one. */
function canNameHide(name: string, { followed, scope }: Search): boolean {
  const definition = findDefinition(scope, name);
  if (definition === undefined || followed.includes(definition)) return false;
  if (definition.type !== "Variable") return !isOwnProps(definition);
  const { id, init, parent } = definition.node;
  const isConstant = isSyntaxNode(parent) && parent.kind === "const";
  if (!isConstant || readWholePattern(definition.name) !== id) return true;
  return canValueHide(init, { followed: [...followed, definition], scope });
}

function canValueHide(value: unknown, search: Search): boolean {
  if (!isSyntaxNode(value)) return true;
  return listPossibleValues(value).some((node) => {
    const name = readIdentifierName(node);
    if (name !== undefined) return canNameHide(name, search);
    if (node.type !== "ObjectExpression") return node.type !== "Literal";
    return listNodes(node.properties).some((property) => canPropertyHide(property, search));
  });
}

/** Tells whether a spread value can hold event handlers that the reader of the element does not see. */
export function canHideHandlers(value: unknown, scope: Scope): boolean {
  return canValueHide(value, { followed: [], scope });
}

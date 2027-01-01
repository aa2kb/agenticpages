import { canHideHandlers } from "./can-hide-handlers.ts";
import { listNodes } from "./list-nodes.ts";
import type { Rule } from "./rule.ts";
import type { SyntaxNode } from "./syntax-node.ts";

/** Elements that are no control. Left out: the ones that often get plain attributes from a library, such as `form`, `img` and `label`. */
const plainElements: ReadonlySet<string> = new Set(
  [
    "address article aside blockquote caption code dd div dl dt em figcaption figure footer",
    "h1 h2 h3 h4 h5 h6 header li main nav ol p pre section small span strong",
    "table tbody td tfoot th thead tr ul",
  ].flatMap((names) => names.split(" ")),
);

function readName({ name }: SyntaxNode): string {
  const value = typeof name === "object" && name !== null && "name" in name ? name.name : undefined;
  return typeof value === "string" ? value : "";
}

/** Refuses a spread that can hide event handlers on an element that is no control and has no role. */
export const noHiddenHandlers: Rule = {
  create: (context) => ({
    JSXOpeningElement(node): void {
      const element = readName(node);
      if (!plainElements.has(element)) return;
      const attributes = listNodes(node.attributes);
      if (attributes.some((attribute) => readName(attribute) === "role")) return;
      const scope = context.sourceCode.getScope(node);
      const message = `This spread can hide event handlers on <${element}>, which is no control. Put them on a button or link, or on a <div role="presentation"> when they only catch events from the elements inside it. Write plain attributes out.`;
      for (const spread of attributes.filter(({ type }) => type === "JSXSpreadAttribute")) {
        if (canHideHandlers(spread.argument, scope)) context.report({ message, node: spread });
      }
    },
  }),
};

import { isRecord } from "../helpers/is-record";
import type { OpenApiDocument } from "../openapi/open-api-types";
import type { JsonSchema } from "./tool-types";

/** References that point at each other stop here. */
const MAX_DEPTH = 8;

/** Puts the schemas behind `$ref`s into a schema, so a tool's input schema stands alone. */
export function inlineReferences(doc: OpenApiDocument, schema: unknown, depth = 0): JsonSchema {
  if (!isRecord(schema)) return {};
  if (typeof schema.$ref === "string") {
    const target = doc.components?.schemas?.[schema.$ref.replace("#/components/schemas/", "")];
    return target === undefined || depth >= MAX_DEPTH
      ? {}
      : inlineReferences(doc, target, depth + 1);
  }
  const inlineValue = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map((item: unknown) => inlineValue(item));
    return isRecord(value) ? inlineReferences(doc, value, depth) : value;
  };
  return Object.fromEntries(
    Object.entries(schema).map(([name, value]) => [name, inlineValue(value)]),
  );
}

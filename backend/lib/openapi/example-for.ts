import { isRecord } from "../helpers/is-record";
import type { OpenApiDocument, OpenApiSchema } from "./open-api-types";
import { resolveSchema } from "./resolve-schema";

/** Where an example is for. A request keeps optional fields out unless they have an example. */
type ExampleScope = { readonly doc: OpenApiDocument; readonly requestOnly: boolean };
type ObjectExample = Record<string, unknown>;
type ChildExample = (schema: OpenApiSchema | undefined) => unknown;

const MAX_DEPTH = 8;
const TEXT_BY_FORMAT: ReadonlyMap<string | undefined, string> = new Map([
  ["binary", "<bytes>"],
  ["date-time", "2026-12-18T09:30:00.000Z"],
  ["email", "ann@example.com"],
  ["uri", "https://example.com"],
  ["url", "https://example.com"],
]);

function readGivenExample(schema: OpenApiSchema): unknown {
  return [
    schema.example,
    schema.examples?.[0],
    schema.const,
    schema.default,
    schema.enum?.[0],
  ].find((value) => value !== undefined);
}

function buildObjectExample(
  scope: ExampleScope,
  schema: OpenApiSchema,
  child: ChildExample,
): ObjectExample {
  const properties = Object.entries(schema.properties ?? {});
  const required = new Set(schema.required);
  const shown = properties.filter(
    ([name, property]) =>
      !scope.requestOnly ||
      required.has(name) ||
      resolveSchema(scope.doc, property)?.example !== undefined,
  );
  // An update with only optional fields still shows one field, so the example is a valid request.
  const chosen = shown.length === 0 ? properties.slice(0, 1) : shown;
  return Object.fromEntries(chosen.map(([name, property]) => [name, child(property)]));
}

function mergeObjects(schemas: readonly OpenApiSchema[], child: ChildExample): ObjectExample {
  return Object.fromEntries(
    schemas.flatMap((schema) => {
      const part = child(schema);
      return isRecord(part) ? Object.entries(part) : [];
    }),
  );
}

/** The first choice of an `anyOf` or `oneOf` that is not null. */
function pickVariant(doc: OpenApiDocument, schema: OpenApiSchema): OpenApiSchema | undefined {
  const variants = schema.anyOf ?? schema.oneOf ?? [];
  return variants.find((variant) => resolveSchema(doc, variant)?.type !== "null") ?? variants[0];
}

/** The type of a schema, without `null` when it also allows that. */
const readType = ({ type }: OpenApiSchema): string | undefined =>
  Array.isArray(type) ? type.find((name) => name !== "null") : type;

function buildByType(scope: ExampleScope, schema: OpenApiSchema, child: ChildExample): unknown {
  const type = readType(schema);
  if (type === "object") return buildObjectExample(scope, schema, child);
  if (type === "array") {
    return [child(schema.items)].filter((value) => value !== null && value !== undefined);
  }
  if (type === "integer" || type === "number") return Math.max(schema.minimum ?? 1, 1);
  if (type === "boolean") return true;
  return type === "string" ? (TEXT_BY_FORMAT.get(schema.format) ?? "string") : null;
}

/** A plausible value for a JSON schema: its example, default, first choice or one that fits its type. */
export function exampleFor(
  scope: ExampleScope,
  input: OpenApiSchema | undefined,
  depth = 0,
): unknown {
  const schema = resolveSchema(scope.doc, input);
  if (schema === undefined || depth > MAX_DEPTH) return null;
  const given = readGivenExample(schema);
  if (given !== undefined) return given;
  const child: ChildExample = (part) => exampleFor(scope, part, depth + 1);
  const variant = pickVariant(scope.doc, schema);
  if (variant !== undefined) return child(variant);
  const parts = schema.allOf ?? [];
  return parts.length > 0 ? mergeObjects(parts, child) : buildByType(scope, schema, child);
}

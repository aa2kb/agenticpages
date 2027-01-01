import type { OpenApiDocument, OpenApiSchema } from "./open-api-types";

/** More references in a row than this means they point at each other. */
const MAX_REFERENCES = 10;

/** The schema behind `#/components/schemas/X`, or the schema itself when it is no reference. */
export function resolveSchema(
  doc: OpenApiDocument,
  schema: OpenApiSchema | undefined,
): OpenApiSchema | undefined {
  let found = schema;
  for (let step = 0; found?.$ref !== undefined && step < MAX_REFERENCES; step++) {
    found = doc.components?.schemas?.[found.$ref.split("/").at(-1) ?? ""];
  }
  return found;
}

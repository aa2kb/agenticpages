import { completeOperation } from "./complete-operation";
import { errorExample } from "./error-example";
import { HTTP_METHODS } from "./http-methods";
import type { OpenApiDocument } from "./open-api-types";

const NOT_FOUND = 404;

/**
 * Finishes the generated OpenAPI document in place: examples, descriptions, curl samples next to the CLI samples,
 * and the shared headers. Scalar renders this document at /docs/api-reference.
 */
export function completeDocument(doc: OpenApiDocument, base: string): OpenApiDocument {
  const error = doc.components?.schemas?.Error;
  if (error?.properties?.error !== undefined) {
    error.example = errorExample(NOT_FOUND, "No such site");
  }
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const operation = item[method];
      if (operation !== undefined) completeOperation({ base, doc, method, path }, operation);
    }
  }
  return doc;
}

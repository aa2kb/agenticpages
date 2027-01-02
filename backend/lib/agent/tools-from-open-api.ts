import { HTTP_METHODS } from "../openapi/http-methods";
import type { OpenApiDocument } from "../openapi/open-api-types";
import { buildOperationTool } from "./build-operation-tool";
import type { Tool } from "./tool-types";
import { OPERATIONS_WITHOUT_TOOL } from "./without-tool";

/**
 * The MCP tools for the operations that have a CLI command, except those with a reason not to be a tool. A tool
 * call becomes an API call inside the Worker, so permissions, validation and errors are those of the REST API.
 */
export function toolsFromOpenApi(doc: OpenApiDocument): Tool[] {
  return Object.entries(doc.paths ?? {}).flatMap(([path, item]) =>
    HTTP_METHODS.flatMap((method) => {
      const operation = item[method];
      const id = operation?.operationId;
      if (id === undefined || operation?.["x-cli"] === undefined) return [];
      if (Object.hasOwn(OPERATIONS_WITHOUT_TOOL, id)) return [];
      return [buildOperationTool(doc, { id, method, operation, path })];
    }),
  );
}

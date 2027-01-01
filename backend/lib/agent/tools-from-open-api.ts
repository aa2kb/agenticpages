import { HTTP_METHODS } from "../openapi/http-methods";
import type { OpenApiDocument, OpenApiOperation } from "../openapi/open-api-types";
import { buildOperationTool } from "./build-operation-tool";
import type { Tool } from "./tool-types";

/** Operations that must stay with a person or a browser: secrets, approvals, sign-in, system hooks. */
const NOT_AS_TOOLS: ReadonlySet<string> = new Set([
  "previewFile", // Binary attachment. The JSON bridge would decode file bytes as text.
  "createApiKey",
  "createApp",
  "resetAppCredentials",
  "authorizeConnect",
  "lookupDeviceConnect",
  "approveDeviceConnect",
  "exchangeSession",
  "logout",
  "exchangeConnectCode",
  "startDeviceConnect",
  "pollDeviceConnect",
  "startConnectAuthorize",
  "getConnectAppInfo",
  "receiveClerkWebhook",
]);

const TOOL_ACCESS: ReadonlySet<string | undefined> = new Set(["user", "admin"]);

/** A user or admin can call it with JSON. Multipart and raw uploads are left to the hand-written tools. */
function canBeTool(operation: OpenApiOperation): boolean {
  const content = operation.requestBody?.content;
  return (
    TOOL_ACCESS.has(operation["x-access"]) &&
    (content === undefined || content["application/json"] !== undefined)
  );
}

/**
 * The MCP tools for the operations of the OpenAPI document. A tool call becomes an API call inside the Worker,
 * so permissions, validation and errors are exactly those of the REST API.
 */
export function toolsFromOpenApi(doc: OpenApiDocument): Tool[] {
  return Object.entries(doc.paths ?? {}).flatMap(([path, item]) =>
    HTTP_METHODS.flatMap((method) => {
      const operation = item[method];
      const id = operation?.operationId;
      if (operation === undefined || id === undefined) return [];
      if (NOT_AS_TOOLS.has(id) || !canBeTool(operation)) return [];
      return [buildOperationTool(doc, { id, method, operation, path })];
    }),
  );
}

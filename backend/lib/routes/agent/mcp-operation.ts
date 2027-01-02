import { defineOp, jsonResponse, z } from "../../helpers/openapi";

const SKILL_TAG = "Agents";

/** `POST /mcp` */
export const mcpPost = defineOp({
  method: "post",
  path: "/mcp",
  operationId: "mcpRequest",
  summary: "MCP server (Streamable HTTP, stateless)",
  description:
    "A Model Context Protocol server. Send JSON-RPC 2.0 messages (`initialize`, `ping`, `tools/list`, `tools/call`) as a POST with a JSON body, and an API key as `Authorization: Bearer ap_...`. " +
    "`tools/list` works without a key. The tools run the operations of this API that have a CLI command, with the same permissions and errors. " +
    "A few operations are not tools, because they need a browser, a file upload or a secret that a person must keep. " +
    "`publish_site`, `get_site`, `rollback_site`, `set_site_access` and `add_domain` find a site by its name and do several steps in one call. " +
    "The answer is a JSON-RPC response; notifications get `202`. A key that is not valid gets `401` with `WWW-Authenticate: Bearer`.",
  tags: [SKILL_TAG],
  access: "public",
  noCli: "A protocol endpoint for AI clients. Every tool it offers is a CLI command already.",
  responses: {
    200: jsonResponse(z.record(z.string(), z.unknown()), "A JSON-RPC response"),
    202: { description: "The message was a notification; there is no answer" },
    401: jsonResponse(z.record(z.string(), z.unknown()), "The API key is not valid"),
  },
});

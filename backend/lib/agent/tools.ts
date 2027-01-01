/**
 * MCP tools generated from the OpenAPI document. A tool call becomes an in-process API call (see mcp.ts),
 * so permissions, validation and errors are exactly the REST ones.
 */

export type JsonSchema = Record<string, unknown>;

export type ApiRequest = {
  method: string;
  path: string;
  query?: Record<string, unknown>;
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
};
export type ApiResult = { status: number; data: unknown };
export type ApiCall = (req: ApiRequest) => Promise<ApiResult>;

export type Tool = {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  annotations?: {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
  run: (args: Record<string, unknown>, call: ApiCall) => Promise<ApiResult>;
};

/** Operations that must stay with a person or a browser: secrets, approvals, sign-in, system hooks. */
export const NOT_AS_TOOLS: ReadonlySet<string> = new Set([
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

const METHODS = ["get", "post", "put", "patch", "delete"] as const;
const MAX_DEPTH = 8;

type Doc = {
  paths?: Record<string, Record<string, Operation>>;
  components?: { schemas?: Record<string, JsonSchema> };
};
type Parameter = {
  name: string;
  in: "path" | "query" | "header" | "cookie";
  required?: boolean;
  description?: string;
  schema?: JsonSchema;
};
type Operation = {
  operationId?: string;
  summary?: string;
  description?: string;
  parameters?: Parameter[];
  requestBody?: { required?: boolean; content?: Record<string, { schema?: JsonSchema }> };
  "x-access"?: string;
  "x-cli"?: string;
};

export const toSnake = (id: string) =>
  id
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replaceAll(/[^a-zA-Z0-9]+/g, "_")
    .toLowerCase();

/** Inlines `$ref`s into a schema so tool input schemas stand alone. Cycles stop at MAX_DEPTH. */
export function inline(schema: unknown, doc: Doc, depth = 0): JsonSchema {
  if (!schema || typeof schema !== "object") return {};
  if (Array.isArray(schema)) {
    return schema.map((s) => inline(s, doc, depth)) as unknown as JsonSchema;
  }
  const s = schema as JsonSchema;
  if (typeof s.$ref === "string") {
    const name = s.$ref.replace("#/components/schemas/", "");
    const target = doc.components?.schemas?.[name];
    if (!target || depth >= MAX_DEPTH) return {};
    return inline(target, doc, depth + 1);
  }
  const out: JsonSchema = {};
  for (const [k, v] of Object.entries(s)) {
    out[k] = v && typeof v === "object" ? inline(v, doc, depth) : v;
  }
  return out;
}

/** Tools for every operation a user or admin can call with JSON. Multipart and raw uploads are left to composites. */
export function toolsFromOpenApi(doc: Doc): Tool[] {
  const tools: Tool[] = [];
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const method of METHODS) {
      const op = item[method];
      if (!op?.operationId || NOT_AS_TOOLS.has(op.operationId)) continue;
      if (op["x-access"] !== "user" && op["x-access"] !== "admin") continue;
      const content = op.requestBody?.content;
      if (content && !content["application/json"]) continue;

      const properties: Record<string, JsonSchema> = {};
      const required: string[] = [];
      const pathParams: string[] = [];
      const queryParams: string[] = [];
      for (const p of op.parameters ?? []) {
        if (p.in !== "path" && p.in !== "query") continue;
        properties[p.name] = {
          ...inline(p.schema, doc),
          ...(p.description ? { description: p.description } : {}),
        };
        (p.in === "path" ? pathParams : queryParams).push(p.name);
        if (p.required || p.in === "path") required.push(p.name);
      }
      let bodyKeys: string[] | null = null;
      let bodyKey: string | null = null;
      const bodySchema = content?.["application/json"]?.schema
        ? inline(content["application/json"].schema, doc)
        : null;
      if (bodySchema) {
        const props = (bodySchema.properties ?? null) as Record<string, JsonSchema> | null;
        if (props && !Object.keys(props).some((k) => k in properties)) {
          bodyKeys = Object.keys(props);
          Object.assign(properties, props);
          for (const r of (bodySchema.required as string[] | undefined) ?? []) required.push(r);
        } else {
          bodyKey = "body";
          properties.body = bodySchema;
          if (op.requestBody?.required) required.push("body");
        }
      }

      const name = toSnake(op.operationId);
      const cli = op["x-cli"];
      tools.push({
        name,
        description: [op.summary, op.description, cli ? `CLI: agenticpages ${cli}` : null]
          .filter(Boolean)
          .join(". "),
        inputSchema: {
          type: "object",
          properties,
          ...(required.length > 0 ? { required: [...new Set(required)] } : {}),
          additionalProperties: false,
        },
        annotations: {
          ...(op.summary === undefined ? {} : { title: op.summary }),
          readOnlyHint: method === "get",
          ...(method === "delete" ? { destructiveHint: true } : {}),
          openWorldHint: false,
        },
        run: (args, call) => {
          let finalPath = path;
          for (const p of pathParams) {
            finalPath = finalPath.replace(`{${p}}`, encodeURIComponent(String(args[p] ?? "")));
          }
          const query: Record<string, unknown> = {};
          for (const q of queryParams) if (args[q] !== undefined) query[q] = args[q];
          let json: unknown;
          if (bodyKeys) {
            json = {};
            for (const k of bodyKeys) {
              if (args[k] !== undefined) (json as Record<string, unknown>)[k] = args[k];
            }
          } else if (bodyKey) json = args[bodyKey];
          return call({
            method: method.toUpperCase(),
            path: finalPath,
            query,
            ...(json === undefined ? {} : { json }),
          });
        },
      });
    }
  }
  return tools;
}

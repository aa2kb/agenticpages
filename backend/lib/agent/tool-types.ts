/** A JSON schema for the arguments of a tool. */
export type JsonSchema = Record<string, unknown>;

/** A call to our own API, made inside the Worker. */
export type ApiRequest = {
  method: string;
  path: string;
  query?: Record<string, unknown>;
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
};

/** What the API answered: the status and the parsed body. */
export type ApiResult = { status: number; data: unknown };

/** Makes an API call with the caller's key. */
export type ApiCall = (request: ApiRequest) => Promise<ApiResult>;

/** A tool that the MCP server offers. */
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

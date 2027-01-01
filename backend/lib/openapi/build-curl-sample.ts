import { IDEMPOTENT_OPERATION_IDS } from "../middleware/idempotency";
import type { OpenApiOperation, OpenApiParameter } from "./open-api-types";

/** The request that a sample shows. */
type SampleRequest = {
  readonly base: string;
  readonly body: unknown;
  readonly method: string;
  readonly operation: OpenApiOperation;
  readonly path: string;
};

function quoteForShell(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The example of a parameter as text, or undefined when it has none that fits in an address. */
function readParameterExample({ example, schema }: OpenApiParameter): string | undefined {
  const value = example ?? schema?.example;
  if (typeof value === "string") return value;
  return typeof value === "number" || typeof value === "boolean" ? String(value) : undefined;
}

function buildUrl({ base, operation, path }: SampleRequest): string {
  let filled = path;
  const query: string[] = [];
  for (const parameter of operation.parameters ?? []) {
    const value = readParameterExample(parameter);
    if (value === undefined) continue;
    if (parameter.in === "path") filled = filled.replace(`{${parameter.name ?? ""}}`, value);
    if (parameter.in === "query" && parameter.required === true) {
      query.push(`${parameter.name ?? ""}=${encodeURIComponent(value)}`);
    }
  }
  return `${base}${filled}${query.length > 0 ? `?${query.join("&")}` : ""}`;
}

function listAccessFlags(access: string | undefined): readonly string[] {
  if (access === "public") return [];
  const variable = access === "service" ? "SERVICE_ACCOUNT_API_TOKEN" : "AGENTICPAGES_API_KEY";
  return [`-H "Authorization: Bearer $${variable}"`];
}

function listBodyFlags({ body, operation }: SampleRequest): readonly string[] {
  const content = operation.requestBody?.content ?? {};
  if (content["application/json"] !== undefined) {
    return [
      `-H "Content-Type: application/json"`,
      `-d ${quoteForShell(JSON.stringify(body ?? {}))}`,
    ];
  }
  if (content["multipart/form-data"] !== undefined) return [`-F "files=@index.html"`];
  if (content["application/octet-stream"] !== undefined) {
    return [`-H "Content-Type: application/octet-stream"`, `--data-binary @index.html`];
  }
  return [];
}

/** A curl command that makes the request, for the API reference. */
export function buildCurlSample(request: SampleRequest): string {
  const { method, operation } = request;
  const repeatable = IDEMPOTENT_OPERATION_IDS.has(operation.operationId ?? "");
  return [
    `curl -X ${method.toUpperCase()} ${quoteForShell(buildUrl(request))}`,
    ...listAccessFlags(operation["x-access"]),
    ...(repeatable ? [`-H "Idempotency-Key: $(uuidgen)"`] : []),
    ...listBodyFlags(request),
  ].join(" \\\n  ");
}

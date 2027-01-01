import type { OperationInfo } from "../helpers/list-operations";
import { HTTP_METHODS } from "../openapi/http-methods";
import type { OpenApiDocument, OpenApiOperation } from "../openapi/open-api-types";
import type { Urls } from "./urls";

type CommandNote = Pick<OperationInfo, "cli" | "noCli">;

const ACCESS_TEXT: ReadonlyMap<string | undefined, string> = new Map([
  ["public", "anyone"],
  ["admin", "admins"],
  ["service", "scheduled jobs (service token)"],
]);

function describeCommand(operation: OpenApiOperation, note: CommandNote | undefined): string {
  const command = note?.cli ?? operation["x-cli"];
  return command === undefined || command === ""
    ? `- CLI: none. ${note?.noCli ?? ""}`.trim()
    : `- CLI: \`agenticpages ${command}\``;
}

function listParameters({ parameters = [] }: OpenApiOperation): readonly string[] {
  if (parameters.length === 0) return [];
  const texts = parameters.map(
    ({ in: place, name, required }) =>
      `${name ?? ""} (${place ?? ""}${required === true ? ", required" : ""})`,
  );
  return [`- Parameters: ${texts.join(", ")}`];
}

function describeBody({ requestBody }: OpenApiOperation): readonly string[] {
  if (requestBody === undefined) return [];
  const content = requestBody.content ?? {};
  const schema = content["application/json"]?.schema;
  if (schema?.properties === undefined) {
    return [`- Body: ${Object.keys(content).join(", ") || "see the API reference"}`];
  }
  const required = new Set(schema.required);
  const fields = Object.keys(schema.properties).map((name) =>
    required.has(name) ? `${name} (required)` : name,
  );
  return [`- JSON body: ${fields.join(", ")}`];
}

function describeOperation(
  heading: string,
  operation: OpenApiOperation,
  note: CommandNote | undefined,
): string {
  const { description, summary } = operation;
  const sentences = [summary, description].filter((text) => text !== undefined && text !== "");
  return [
    `### ${heading}`,
    ...(summary === undefined ? [] : [sentences.join(". ")]),
    `- Who can call it: ${ACCESS_TEXT.get(operation["x-access"]) ?? "signed-in users (API key)"}`,
    describeCommand(operation, note),
    ...listParameters(operation),
    ...describeBody(operation),
  ].join("\n");
}

/** The text of every operation, under the tag that it has in the document. */
function groupByTag(doc: OpenApiDocument, operations: readonly OperationInfo[]): string {
  const notes = new Map(operations.map((operation) => [operation.operationId, operation]));
  const groups = new Map<string, string[]>();
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const operation = item[method];
      if (operation === undefined) continue;
      const tag = operation.tags?.[0] ?? "Other";
      const note = notes.get(operation.operationId ?? "");
      const text = describeOperation(`${method.toUpperCase()} ${path}`, operation, note);
      groups.set(tag, [...(groups.get(tag) ?? []), text]);
    }
  }
  return [...groups].map(([tag, texts]) => `## ${tag}\n\n${texts.join("\n\n")}`).join("\n\n");
}

/** `/llms-full.txt`: the OpenAPI document as plain text, one block per operation, with the matching CLI command. */
export function buildLlmsFull(
  urls: Urls,
  doc: OpenApiDocument,
  operations: readonly OperationInfo[],
): string {
  const { appUrl, publicUrl } = urls;
  return `# AgenticPages: full API summary

> ${doc.info?.description ?? "Publish static sites from AI agents and people."}

Base URL: ${publicUrl}/api (also ${appUrl}/api). Authenticate with \`Authorization: Bearer ap_...\` or \`x-api-key\`. Errors are \`{"error":{"code":"snake_case","message":"...","requestId":"..."}}\`, with \`details\` for invalid fields. Lists take \`page\`/\`limit\` (max 100). Creates accept \`Idempotency-Key\`. 429 comes with \`Retry-After\`.
Short guide: ${publicUrl}/llms.txt. OpenAPI: ${publicUrl}/api/openapi.json. MCP: ${publicUrl}/mcp.

${groupByTag(doc, operations)}
`;
}

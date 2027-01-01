import { toText } from "../helpers/to-text";
import type { OpenApiDocument, OpenApiOperation } from "../openapi/open-api-types";
import { readToolInput } from "./read-tool-input";
import type { ToolInput } from "./read-tool-input";
import type { ApiRequest, Tool } from "./tool-types";

/** An operation with the place where it is in the document. */
type PlacedOperation = {
  readonly id: string;
  readonly method: string;
  readonly operation: OpenApiOperation;
  readonly path: string;
};
type ToolArguments = Record<string, unknown>;

const toSnakeCase = (id: string): string =>
  id
    .replaceAll(/([a-z0-9])([A-Z])/gu, "$1_$2")
    .replaceAll(/[^a-zA-Z0-9]+/gu, "_")
    .toLowerCase();

function pickArguments(args: ToolArguments, names: readonly string[]): ToolArguments {
  return Object.fromEntries(
    names.filter((name) => args[name] !== undefined).map((name) => [name, args[name]]),
  );
}

function buildRequest(
  { method, path }: PlacedOperation,
  input: ToolInput,
  args: ToolArguments,
): ApiRequest {
  let filled = path;
  for (const name of input.pathNames) {
    filled = filled.replace(`{${name}}`, encodeURIComponent(toText(args[name])));
  }
  const request: ApiRequest = {
    method: method.toUpperCase(),
    path: filled,
    query: pickArguments(args, input.queryNames),
  };
  if (input.body === "none" || (input.body === "whole" && args.body === undefined)) return request;
  const json = input.body === "whole" ? args.body : pickArguments(args, input.body);
  return { ...request, json };
}

/** The MCP tool that makes the API call of one operation. */
export function buildOperationTool(doc: OpenApiDocument, placed: PlacedOperation): Tool {
  const { id, method, operation } = placed;
  const { description, summary } = operation;
  const command = operation["x-cli"];
  const input = readToolInput(doc, operation);
  const sentences = [summary, description, command && `CLI: agenticpages ${command}`];
  return {
    name: toSnakeCase(id),
    description: sentences.filter((text) => text !== undefined && text !== "").join(". "),
    inputSchema: {
      type: "object",
      properties: input.properties,
      ...(input.required.length > 0 && { required: input.required }),
      additionalProperties: false,
    },
    annotations: {
      ...(summary !== undefined && { title: summary }),
      readOnlyHint: method === "get",
      ...(method === "delete" && { destructiveHint: true }),
      openWorldHint: false,
    },
    run: async (args, call) => call(buildRequest(placed, input, args)),
  };
}

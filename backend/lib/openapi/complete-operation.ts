import { IDEMPOTENT_OPERATION_IDS } from "../middleware/idempotency";
import { buildCurlSample } from "./build-curl-sample";
import { errorExample } from "./error-example";
import { exampleFor } from "./example-for";
import { listResponseHeaders } from "./list-response-headers";
import type {
  OpenApiDocument,
  OpenApiOperation,
  OpenApiParameter,
  OpenApiResponse,
} from "./open-api-types";

/** Where an operation is in the document. */
type OperationPlace = {
  readonly base: string;
  readonly doc: OpenApiDocument;
  readonly method: string;
  readonly path: string;
};

const FIRST_ERROR = 400;
const SERVER_ERROR = 500;
const JSON_TYPE = "application/json";

const ACCESS_TEXT: ReadonlyMap<string, string> = new Map([
  ["public", "No sign-in needed."],
  ["user", "Needs an API key (`Authorization: Bearer ap_...`) or a console session."],
  ["admin", "Admins only: needs an admin's API key or console session."],
  ["service", "System endpoint: needs the service token."],
]);

const IDEMPOTENCY_KEY: OpenApiParameter = {
  name: "Idempotency-Key",
  in: "header",
  required: false,
  description:
    "Any unique string (1 to 255 visible ASCII characters), e.g. a UUID. Repeating the same request with the same key within 24 hours returns the first response instead of creating a second one.",
  schema: { type: "string", maxLength: 255 },
  example: "5f1c9a7e-2b1d-4e8a-9a51-0c7d3e6f4b21",
};

/** Can this operation be sent twice with an `Idempotency-Key`? */
const isRepeatable = ({ operationId }: OpenApiOperation): boolean =>
  IDEMPOTENT_OPERATION_IDS.has(operationId ?? "");

const buildServerError = (): OpenApiResponse => ({
  description: "Server error",
  content: {
    [JSON_TYPE]: {
      schema: { $ref: "#/components/schemas/Error" },
      example: errorExample(SERVER_ERROR, "Something went wrong"),
    },
  },
});

function completeRequest(doc: OpenApiDocument, operation: OpenApiOperation): unknown {
  const media = operation.requestBody?.content?.[JSON_TYPE];
  if (media === undefined) return undefined;
  media.example ??= exampleFor({ doc, requestOnly: true }, media.schema);
  return media.example;
}

function completeResponseBody(
  doc: OpenApiDocument,
  status: number,
  response: OpenApiResponse,
): void {
  const media = response.content?.[JSON_TYPE];
  if (media === undefined || media.example !== undefined) return;
  media.example =
    status >= FIRST_ERROR
      ? errorExample(status, response.description ?? "Error")
      : exampleFor({ doc, requestOnly: false }, media.schema);
}

function completeApiResponses(operation: OpenApiOperation): void {
  const repeatable = isRepeatable(operation);
  const access = operation["x-access"] ?? "public";
  const responses = operation.responses ?? {};
  for (const [status, response] of Object.entries(responses)) {
    const shared = listResponseHeaders({ access, repeatable, status: Number(status) });
    response.headers = { ...shared, ...response.headers };
  }
  responses[SERVER_ERROR] ??= buildServerError();
  operation.responses = responses;
}

function addCurlSample(operation: OpenApiOperation, source: string): void {
  const samples = operation["x-codeSamples"] ?? [];
  if (samples.some((sample) => sample.lang === "curl")) return;
  operation["x-codeSamples"] = [...samples, { lang: "curl", label: "curl", source }];
}

/** Adds what the API reference needs to one operation: a description, examples, shared headers and a curl sample. */
export function completeOperation(place: OperationPlace, operation: OpenApiOperation): void {
  const { base, doc, method, path } = place;
  // Operations without their own description say who may call them (the CLI command is in x-codeSamples).
  operation.description ??=
    ACCESS_TEXT.get(operation["x-access"] ?? "public") ?? "See the summary.";
  operation.tags ??= ["Other"];
  const body = completeRequest(doc, operation);
  for (const [status, response] of Object.entries(operation.responses ?? {})) {
    completeResponseBody(doc, Number(status), response);
  }
  if (path.startsWith("/api/")) completeApiResponses(operation);
  if (isRepeatable(operation)) {
    operation.parameters = [...(operation.parameters ?? []), IDEMPOTENCY_KEY];
  }
  addCurlSample(operation, buildCurlSample({ base, body, method, operation, path }));
}

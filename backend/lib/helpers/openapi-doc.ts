/**
 * Finishes the generated OpenAPI document: an example request and response for every operation, a description,
 * a curl sample next to the CLI sample, and the shared headers (request id, rate limits, idempotency).
 * Scalar renders this document at /docs/api-reference.
 */
import { IDEMPOTENT_OPERATION_IDS } from "../middleware/idempotency";

type Json = Record<string, any>;
const METHODS = ["get", "post", "put", "patch", "delete"] as const;

const ACCESS_TEXT: Record<string, string> = {
  public: "No sign-in needed.",
  user: "Needs an API key (`Authorization: Bearer ap_...`) or a console session.",
  admin: "Admins only: needs an admin's API key or console session.",
  service: "System endpoint: needs the service token.",
};

/** Resolves `#/components/schemas/X`. */
function deref(doc: Json, schema: Json | undefined): Json | undefined {
  let s = schema;
  for (let i = 0; s?.$ref && i < 10; i++) {
    s = doc.components?.schemas?.[String(s.$ref).split("/").pop()!];
  }
  return s;
}

/** A plausible value for a JSON schema: its example, default, enum or type. `requestOnly` keeps optional fields out unless they have an example. */
export function exampleFor(
  doc: Json,
  input: Json | undefined,
  requestOnly = false,
  depth = 0,
): unknown {
  const schema = deref(doc, input);
  if (!schema || depth > 8) return null;
  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return schema.examples[0];
  if (schema.const !== undefined) return schema.const;
  if (schema.default !== undefined) return schema.default;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  const variants = (schema.anyOf ?? schema.oneOf) as Json[] | undefined;
  if (variants?.length) {
    const pick = variants.find((v) => deref(doc, v)?.type !== "null") ?? variants[0];
    return exampleFor(doc, pick, requestOnly, depth + 1);
  }
  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    return Object.assign(
      {},
      ...schema.allOf.map((s: Json) => exampleFor(doc, s, requestOnly, depth + 1) ?? {}),
    );
  }
  const type = Array.isArray(schema.type)
    ? schema.type.find((t: string) => t !== "null")
    : schema.type;
  switch (type) {
    case "object": {
      const out: Json = {};
      const required = new Set<string>(schema.required ?? []);
      for (const [name, prop] of Object.entries(
        (schema.properties ?? {}) as Record<string, Json>,
      )) {
        const p = deref(doc, prop);
        if (requestOnly && !required.has(name) && p?.example === undefined) continue;
        out[name] = exampleFor(doc, prop, requestOnly, depth + 1);
      }
      // An update with only optional fields still shows one field, so the example is a valid request.
      const first = Object.entries((schema.properties ?? {}) as Record<string, Json>)[0];
      if (requestOnly && first && Object.keys(out).length === 0) {
        out[first[0]] = exampleFor(doc, first[1], requestOnly, depth + 1);
      }
      return out;
    }
    case "array": {
      return [exampleFor(doc, schema.items, requestOnly, depth + 1)].filter(
        (v) => v !== null && v !== undefined,
      );
    }
    case "integer":
    case "number": {
      return typeof schema.minimum === "number" ? Math.max(schema.minimum, 1) : 1;
    }
    case "boolean": {
      return true;
    }
    case "string": {
      if (schema.format === "date-time") return "2026-12-18T09:30:00.000Z";
      if (schema.format === "email") return "ann@example.com";
      if (schema.format === "uri" || schema.format === "url") return "https://example.com";
      if (schema.format === "binary") return "<bytes>";
      return "string";
    }
    default: {
      return null;
    }
  }
}

const shellQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

function curlSample(
  doc: Json,
  base: string,
  method: string,
  path: string,
  op: Json,
  body: unknown,
): string {
  let url = path;
  const query: string[] = [];
  for (const p of (op.parameters ?? []) as Json[]) {
    const param = deref(doc, p) as Json;
    const value = param.example ?? param.schema?.example;
    if (param.in === "path") {
      url = url.replace(`{${param.name}}`, value === undefined ? `{${param.name}}` : String(value));
    }
    if (param.in === "query" && param.required && value !== undefined) {
      query.push(`${param.name}=${encodeURIComponent(String(value))}`);
    }
  }
  const access = op["x-access"];
  const lines = [
    `curl -X ${method.toUpperCase()} ${shellQuote(`${base}${url}${query.length > 0 ? `?${query.join("&")}` : ""}`)}`,
  ];
  if (access === "service") lines.push(`-H "Authorization: Bearer $SERVICE_ACCOUNT_API_TOKEN"`);
  else if (access !== "public") lines.push(`-H "Authorization: Bearer $AGENTICPAGES_API_KEY"`);
  const content = op.requestBody?.content ?? {};
  if (IDEMPOTENT_OPERATION_IDS.has(op.operationId)) lines.push(`-H "Idempotency-Key: $(uuidgen)"`);
  if (content["application/json"]) {
    lines.push(`-H "Content-Type: application/json"`);
    lines.push(`-d ${shellQuote(JSON.stringify(body ?? {}))}`);
  } else if (content["multipart/form-data"]) {
    lines.push(`-F "files=@index.html"`);
  } else if (content["application/octet-stream"]) {
    lines.push(`-H "Content-Type: application/octet-stream"`, `--data-binary @index.html`);
  }
  return lines.join(" \\\n  ");
}

const header = (description: string, schema: Json = { type: "string" }) => ({
  description,
  schema,
});
const RESPONSE_HEADERS = {
  "x-request-id": header(
    "Id of this request. Send your own (8 to 128 of `A-Z a-z 0-9 . _ : -`) or get a generated one. Also in error bodies as `error.requestId`.",
  ),
};
const RATE_HEADERS = {
  "X-RateLimit-Limit": header("Requests allowed in the current window.", { type: "integer" }),
  "X-RateLimit-Remaining": header("Requests left in the current window.", { type: "integer" }),
  "X-RateLimit-Reset": header("When the window resets, in Unix seconds.", { type: "integer" }),
};

/** Adds descriptions, examples, curl samples and shared headers in place. Returns the same document. */
export function enrichOpenApi(doc: Json, base: string): Json {
  const errorSchema = doc.components?.schemas?.Error;
  if (errorSchema?.properties?.error) {
    errorSchema.example = {
      error: { code: "not_found", message: "No such site", requestId: "req_8Hq2kLm4Np6Rs8Tv0Wx2" },
    };
  }
  for (const [path, item] of Object.entries((doc.paths ?? {}) as Record<string, Json>)) {
    for (const method of METHODS) {
      const op = item[method] as Json | undefined;
      if (!op) continue;
      const access = String(op["x-access"] ?? "public");
      // Operations without their own description say who may call them (the CLI command is in x-codeSamples).
      op.description ??= ACCESS_TEXT[access] ?? "See the summary.";
      op.tags ??= ["Other"];

      // Example request body.
      let bodyExample: unknown;
      const json = op.requestBody?.content?.["application/json"];
      if (json) {
        bodyExample = json.example ?? exampleFor(doc, json.schema, true);
        json.example ??= bodyExample;
      }
      // Example responses and shared headers.
      for (const [status, res] of Object.entries((op.responses ?? {}) as Record<string, Json>)) {
        const media = res.content?.["application/json"];
        if (media && media.example === undefined) {
          media.example =
            Number(status) >= 400
              ? {
                  error: {
                    code: errorCodeFor(Number(status)),
                    message: res.description ?? "Error",
                    requestId: "req_8Hq2kLm4Np6Rs8Tv0Wx2",
                  },
                }
              : exampleFor(doc, media.schema);
        }
        if (path.startsWith("/api/")) {
          res.headers = {
            ...RESPONSE_HEADERS,
            ...(access !== "public" || status === "429" ? RATE_HEADERS : {}),
            ...(status === "429"
              ? {
                  "Retry-After": header("Seconds to wait before trying again.", {
                    type: "integer",
                  }),
                }
              : {}),
            ...res.headers,
          };
          if (IDEMPOTENT_OPERATION_IDS.has(op.operationId) && Number(status) < 300) {
            res.headers["Idempotent-Replayed"] = header(
              "`true` when this is the stored response of an earlier request with the same `Idempotency-Key`.",
            );
          }
        }
      }
      if (path.startsWith("/api/")) {
        op.responses["500"] ??= {
          description: "Server error",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Error" },
              example: {
                error: {
                  code: "internal_error",
                  message: "Something went wrong",
                  requestId: "req_8Hq2kLm4Np6Rs8Tv0Wx2",
                },
              },
            },
          },
        };
      }
      if (IDEMPOTENT_OPERATION_IDS.has(op.operationId)) {
        op.parameters = [
          ...(op.parameters ?? []),
          {
            name: "Idempotency-Key",
            in: "header",
            required: false,
            description:
              "Any unique string (1 to 255 visible ASCII characters), e.g. a UUID. Repeating the same request with the same key within 24 hours returns the first response instead of creating a second one.",
            schema: { type: "string", maxLength: 255 },
            example: "5f1c9a7e-2b1d-4e8a-9a51-0c7d3e6f4b21",
          },
        ];
      }
      // Code samples: keep the CLI one, add curl.
      const samples = (op["x-codeSamples"] ?? []) as Json[];
      if (!samples.some((s) => s.lang === "curl")) {
        samples.push({
          lang: "curl",
          label: "curl",
          source: curlSample(doc, base, method, path, op, bodyExample),
        });
      }
      op["x-codeSamples"] = samples;
    }
  }
  return doc;
}

function errorCodeFor(status: number): string {
  return (
    (
      {
        400: "invalid_request",
        401: "unauthorized",
        403: "forbidden",
        404: "not_found",
        409: "conflict",
        413: "payload_too_large",
        422: "idempotency_key_reused",
        429: "rate_limited",
        503: "unavailable",
      } as Record<number, string>
    )[status] ?? "internal_error"
  );
}

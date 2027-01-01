/**
 * One place that defines an API operation: OpenAPI route, auth, CLI command (parity), code samples.
 * Every operation names its CLI command (`cli`), or says why it has none (`noCli`). `ops.test.ts` enforces parity
 * against the CLI command table in `src/cli/commands.ts`.
 */
import { createRoute, z } from "@hono/zod-openapi";
import type { RouteConfig } from "@hono/zod-openapi";

import { jsonResponse } from "./json-response";
import { operationKey } from "./list-operations";
import type { OperationInfo } from "./list-operations";

export { jsonResponse } from "./json-response";
export { idParam } from "./id-param";
export { jsonBody } from "./json-body";
export { z } from "@hono/zod-openapi";
const fieldProblem = z.object({
  path: z.string().openapi({ example: "files.0.path" }),
  message: z.string(),
});
export const ErrorBody = z
  .object({
    error: z.object({
      code: z.string().openapi({
        example: "not_found",
        description: "Stable, snake_case. Branch on this, not on the message.",
      }),
      message: z
        .string()
        .openapi({ example: "No such site", description: "Plain English, may change." }),
      details: z
        .array(fieldProblem)
        .optional()
        .openapi({ description: "Every field problem of a validation error (`invalid_request`)." }),
      requestId: z.string().optional().openapi({
        example: "req_8Hq2kLm4Np6Rs8Tv0Wx2",
        description:
          "Same as the `x-request-id` response header. Quote it when you report a problem.",
      }),
    }),
  })
  .openapi("Error");

export type Access = "public" | "user" | "admin" | "service";

export type OpSpec<R extends RouteConfig> = R & {
  operationId: string;
  /** Who may call it. `user` = signed-in user (session cookie or API key). */
  access: Access;
  /** CLI command that does the same, e.g. `sites create`. */
  cli?: string;
  /** Full example command, shown in the API reference. */
  cliExample?: string;
  /** Why there is no CLI command (browser-only or system endpoints). */
  noCli?: string;
};

function operationSecurity(access: Access): Record<string, string[]>[] {
  if (access === "public") return [];
  if (access === "service") return [{ serviceToken: [] }];
  return [{ apiKey: [] }, { session: [] }];
}
function operationResponses(spec: OpSpec<RouteConfig>): RouteConfig["responses"] {
  const { access } = spec;
  const responses: RouteConfig["responses"] = { ...spec.responses };
  if (access !== "public") {
    responses["401"] ??= jsonResponse(ErrorBody, "Not signed in");
    responses["403"] ??= jsonResponse(ErrorBody, "Not allowed");
    responses["404"] ??= jsonResponse(ErrorBody, "Not found");
  }
  responses["400"] ??= jsonResponse(ErrorBody, "Invalid request");
  if (spec.request?.body) responses["413"] ??= jsonResponse(ErrorBody, "Request body too large");
  responses["429"] ??= jsonResponse(ErrorBody, "Too many requests");
  return responses;
}
/** Register the operation’s CLI mapping, authentication requirements and standard errors. */
export function defineOp<R extends RouteConfig>(
  spec: OpSpec<R>,
): Omit<R, "operationId"> & { operationId: string } {
  const { access, cli, cliExample, noCli } = spec;
  if (!cli && !noCli) {
    throw new Error(`Operation ${spec.operationId} needs a CLI command or a noCli reason`);
  }
  const responses = operationResponses(spec);
  const security = operationSecurity(access);
  const sample = cliExample ?? (cli ? `agenticpages ${cli}` : null);
  return createRoute({
    ...spec,
    // Ours, not OpenAPI's: they go out as the "x-" fields below.
    access: undefined,
    cli: undefined,
    cliExample: undefined,
    noCli: undefined,
    responses,
    security,
    "x-access": access,
    ...(cli ? { "x-cli": cli } : {}),
    [operationKey]: {
      operationId: spec.operationId,
      method: spec.method,
      path: spec.path,
      access,
      cli: cli ?? null,
      noCli: noCli ?? null,
      summary: spec.summary ?? "",
    } satisfies OperationInfo,
    "x-codeSamples": sample ? [{ lang: "Shell", label: "agenticpages CLI", source: sample }] : [],
  });
}

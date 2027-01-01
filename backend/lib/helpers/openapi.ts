/**
 * One place that defines an API operation: OpenAPI route, auth, CLI command (parity), code samples.
 * Every operation names its CLI command (`cli`), or says why it has none (`noCli`). `ops.test.ts` enforces parity
 * against the CLI command table in `src/cli/commands.ts`.
 */
import { createRoute, z } from "@hono/zod-openapi";
import type { RouteConfig } from "@hono/zod-openapi";

import { operationKey } from "./list-operations";
import type { OperationInfo } from "./list-operations";

export { z };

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
        .array(
          z.object({ path: z.string().openapi({ example: "files.0.path" }), message: z.string() }),
        )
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

export const jsonBody = <T extends z.ZodType>(
  schema: T,
  required = true,
): { content: { "application/json": { schema: T } }; required: boolean } => ({
  content: { "application/json": { schema } },
  required,
});
export const jsonResponse = <T extends z.ZodType>(
  schema: T,
  description = "OK",
): { content: { "application/json": { schema: T } }; description: string } => ({
  content: { "application/json": { schema } },
  description,
});
const errorResponse = (description: string) => ({
  content: { "application/json": { schema: ErrorBody } },
  description,
});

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

export function defineOp<R extends RouteConfig>(
  spec: OpSpec<R>,
): Omit<R, "operationId"> & { operationId: string } {
  const { access, cli, cliExample, noCli } = spec;
  if (!cli && !noCli) {
    throw new Error(`Operation ${spec.operationId} needs a CLI command or a noCli reason`);
  }
  const responses: RouteConfig["responses"] = { ...spec.responses };
  if (access !== "public") {
    responses["401"] ??= errorResponse("Not signed in");
    responses["403"] ??= errorResponse("Not allowed");
    responses["404"] ??= errorResponse("Not found");
  }
  responses["400"] ??= errorResponse("Invalid request");
  if (spec.request?.body) responses["413"] ??= errorResponse("Request body too large");
  responses["429"] ??= errorResponse("Too many requests");
  const security =
    access === "public"
      ? []
      : access === "service"
        ? [{ serviceToken: [] }]
        : [{ apiKey: [] }, { session: [] }];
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

/** `{ id }` style params. */
export const idParam = (name: string, example = "st_abc123"): z.ZodString =>
  z
    .string()
    .max(64)
    .openapi({ param: { name, in: "path" }, example });

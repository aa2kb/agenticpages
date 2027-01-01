import type { OpenAPIHono, RouteConfig } from "@hono/zod-openapi";

import type { AppEnv } from "../types";
import type { Access } from "./openapi";

/** One API operation and the CLI command that does the same. */
export type OperationInfo = {
  readonly access: Access;
  readonly cli: string | null;
  readonly method: string;
  readonly noCli: string | null;
  readonly operationId: string;
  readonly path: string;
  readonly summary: string;
};

/** Where `defineOp` keeps the operation on its route. A symbol never shows in the OpenAPI document. */
export const operationKey = Symbol("operation");

type DescribedRoute = RouteConfig & { readonly [operationKey]?: OperationInfo };

/** All operations that are registered on the API, in the order of their registration. */
export function listOperations(api: OpenAPIHono<AppEnv>): readonly OperationInfo[] {
  return api.openAPIRegistry.definitions.flatMap((definition) => {
    if (definition.type !== "route") return [];
    const route: DescribedRoute = definition.route;
    const operation = route[operationKey];
    return operation === undefined ? [] : [operation];
  });
}

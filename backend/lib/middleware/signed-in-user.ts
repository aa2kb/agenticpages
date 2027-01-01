import type { MiddlewareHandler } from "hono";

import type { User } from "../../db/schema";
import type { AppEnv } from "../types";
/** Authentication middleware may leave the user unset on anonymous requests. */

export function signedInUser(c: Parameters<MiddlewareHandler<AppEnv>>[0]): User | undefined {
  return c.get("user");
}

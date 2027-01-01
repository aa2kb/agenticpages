import type { MiddlewareHandler } from "hono";

import { forbidden, unauthorized } from "../helpers/errors";
import type { AppEnv } from "../types";
import { signedInUser } from "./signed-in-user";

/** Require an authenticated administrator before dispatch. */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = signedInUser(c);
  if (!user) throw unauthorized();
  if (!user.isAdmin) throw forbidden("Admins only");
  await next();
};

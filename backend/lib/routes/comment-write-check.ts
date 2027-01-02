import type { Context } from "hono";

import { assertSameOrigin } from "../middleware/auth";
import type { AppEnv } from "../types";

/** Accept changes with an API key, or from our own pages. */
export function writeCheck(c: Context<AppEnv>): void {
  if (c.get("via") !== "api_key") assertSameOrigin(c);
}

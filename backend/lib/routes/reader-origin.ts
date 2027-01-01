import type { Context } from "hono";

import { assertSameOrigin } from "../middleware/auth";
import type { AppEnv } from "../types";

/** Reader requests that change data come from the viewer itself. */

export function sameOrigin(c: Context<AppEnv>): void {
  if (c.get("via") === "api_key") return;
  assertSameOrigin(c);
}

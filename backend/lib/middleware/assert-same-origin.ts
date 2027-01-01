import type { Context } from "hono";

import { forbidden } from "../helpers/errors";
import type { AppEnv } from "../types";

/** Same-origin proof for cookie requests that change data: Origin (or Sec-Fetch-Site) plus a custom header. */
export function assertSameOrigin(c: Context<AppEnv>): void {
  const origin = c.req.header("origin");
  const appOrigin = new URL(c.env.APP_URL).origin;
  const fetchSite = c.req.header("sec-fetch-site");
  const ok = origin ? origin === appOrigin : fetchSite === "same-origin";
  if (!ok || c.req.header("x-ap-csrf") !== "1") {
    throw forbidden("This request must come from the console");
  }
}

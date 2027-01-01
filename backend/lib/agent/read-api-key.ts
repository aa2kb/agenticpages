import type { Context } from "hono";

import type { AppEnv } from "../types";

const BEARER = /^bearer\s/iu;

/** The API key of a request: `Authorization: Bearer ap_...` or `x-api-key`. Null when it has none. */
export function readApiKey(c: Context<AppEnv>): string | null {
  const header = c.req.header("authorization") ?? "";
  const bearer = BEARER.test(header) ? header.replace(BEARER, "").trim() : "";
  const key = bearer === "" ? (c.req.header("x-api-key") ?? "").trim() : bearer;
  return key === "" ? null : key;
}

import type { Context } from "hono";

import type { AppEnv } from "../types";

/** Scope the invitation cookie to the current transport. */

export const prefix = (c: Context<AppEnv>): string =>
  c.env.APP_URL.startsWith("https:") ? "__Host-ap_inv_" : "ap_inv_";

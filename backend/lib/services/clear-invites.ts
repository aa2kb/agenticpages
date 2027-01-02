import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { deleteCookie, getCookie } from "hono/cookie";

import { pageInvites } from "../../db/schema";
import type { AppEnv } from "../types";
import { prefix } from "./invitation-cookie";
import { pageSessionDigest } from "./page-session-digest";

/** Revoke invitation sessions and remove their cookies. */
export async function clearInvites(c: Context<AppEnv>): Promise<void> {
  for (const [name, secret] of Object.entries(getCookie(c))) {
    if (!name.startsWith(prefix(c)) || !/^st_[a-z0-9]{16}$/.test(name.slice(prefix(c).length))) {
      continue;
    }
    await c
      .get("db")
      .update(pageInvites)
      .set({ sessionHash: null })
      .where(eq(pageInvites.sessionHash, await pageSessionDigest(secret)));
    deleteCookie(c, name, { path: "/", secure: c.env.APP_URL.startsWith("https:") });
  }
}

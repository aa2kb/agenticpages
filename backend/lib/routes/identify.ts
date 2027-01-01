import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";

import { readers } from "../../db/schema";
import { verifyToken } from "../helpers/hash";
import { readerClaims } from "../helpers/token-claims";
import { displayName } from "../services/workspaces";
import type { AppEnv, Variables } from "../types";
import { readerCookieName } from "./reader-cookie";

export type Identity =
  | { kind: "user"; userId: string; email: string; name: string | null; platformAdmin: boolean }
  | {
      kind: "reader";
      inviteRole?: "view" | "comment";
      inviteSession?: string | undefined;
      epoch: number;
      expires: number;
      challenge?: string | undefined;
      userId: null;
      email: string;
      name: string | null;
      platformAdmin: false;
    }
  | { kind: "anonymous"; userId: null; email: null; name: null; platformAdmin: false };

const ANONYMOUS: Identity = {
  kind: "anonymous",
  userId: null,
  email: null,
  name: null,
  platformAdmin: false,
};

/** The signed-in user (API key or console session), else a verified reader (cookie on the app host), else nobody. */
export async function identify(c: Context<AppEnv>): Promise<Identity> {
  const vars: Partial<Variables> = c.var;
  const user = vars.user;
  if (user) {
    return {
      kind: "user",
      userId: user.id,
      email: user.email.toLowerCase(),
      name: displayName(user),
      platformAdmin: user.isAdmin,
    };
  }
  const key = c.env.TOKEN_ENCRYPTION_KEY;
  const value = getCookie(c, readerCookieName(c.env.APP_URL));
  if (!key || !value) return ANONYMOUS;
  const claims = await verifyToken(key, value, readerClaims);
  if (!claims || claims.exp < Date.now()) return ANONYMOUS;
  const [row] = await c
    .get("db")
    .select()
    .from(readers)
    .where(eq(readers.email, claims.em))
    .limit(1);
  if (!row || row.epoch !== claims.ep) return ANONYMOUS;
  return {
    kind: "reader",
    epoch: claims.ep,
    expires: claims.exp,
    challenge: claims.challenge,
    userId: null,
    email: row.email,
    name: row.name,
    platformAdmin: false,
  };
}

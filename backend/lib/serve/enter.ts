import type { z } from "zod";

import { viewerActivity } from "../../db/schema";
import { verifyToken } from "../helpers/hash";
import { newId } from "../helpers/ids";
import { paused } from "../helpers/read-only";
import { enterClaims } from "../helpers/token-claims";
import { validInviteSession, viewerCookie } from "./access";
import type { Delivery } from "./delivery";
import { BASE_HEADERS, plain } from "./plain";

function localDestination(url: URL): string {
  const wanted = url.searchParams.get("to") ?? "/";
  const to =
    wanted.startsWith("/") && !wanted.startsWith("//") && !wanted.includes("\\") ? wanted : "/";

  return to;
}
async function enterProof({ env, url }: Delivery): Promise<z.infer<typeof enterClaims> | null> {
  const token = url.searchParams.get("t");
  if (!env.TOKEN_ENCRYPTION_KEY || !token) return null;
  return verifyToken(env.TOKEN_ENCRYPTION_KEY, token, enterClaims);
}
/**
 * The page viewer's hand-off: the app checked who the reader is and that they may see this page, and signed a
 * two-minute token. Here it becomes this host's own viewer cookie, then the frame goes on to the page.
 */

export async function enter(delivery: Delivery): Promise<Response> {
  const { request, env, url, db, site } = delivery;
  if (request.method !== "GET") return plain(env, "method_not_allowed", { allow: "GET" });

  const claims = await enterProof(delivery);
  if (
    !claims ||
    claims.sid !== site.id ||
    claims.ep !== site.viewerEpoch ||
    claims.exp < Date.now()
  ) {
    return plain(env, "forbidden");
  }
  if (
    claims.inviteSession &&
    !(await validInviteSession(db, site, { email: claims.em, digest: claims.inviteSession }))
  ) {
    return plain(env, "forbidden");
  }

  const to = localDestination(url);
  if (!paused(env)) {
    await db.insert(viewerActivity).values({ id: newId("va"), email: claims.em, siteId: site.id });
  }
  return new Response(null, {
    status: 302,
    headers: {
      ...BASE_HEADERS,
      location: to,
      "cache-control": "no-store",
      "set-cookie": await viewerCookie(
        env,
        request,

        {
          site,
          email: claims.em,
          challenge: claims.challenge,
          inviteSession: claims.inviteSession,
        },
      ),
    },
  });
}

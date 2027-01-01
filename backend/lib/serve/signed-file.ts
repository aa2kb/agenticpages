import { and, eq } from "drizzle-orm";

import { versions } from "../../db/schema";
import { verifyToken } from "../helpers/hash";
import { fileClaims } from "../helpers/token-claims";
import type { Delivery } from "./delivery";
import { findFiles } from "./find-files";
import { plain } from "./plain";
import { respondWithFile } from "./respond-with-file";

/** A short-lived link to one file (for the PowerPoint viewer). The signature is the permission. */

export async function signedFile(delivery: Delivery): Promise<Response> {
  const { request, env, db, site, url } = delivery;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return plain(env, "method_not_allowed", { allow: "GET, HEAD" });
  }
  const token = url.searchParams.get("token");
  const claims =
    env.TOKEN_ENCRYPTION_KEY && token
      ? await verifyToken(env.TOKEN_ENCRYPTION_KEY, token, fileClaims)
      : null;
  if (!claims || claims.sid !== site.id) return plain(env, "forbidden");
  const [version] = await db
    .select()
    .from(versions)
    .where(and(eq(versions.siteId, site.id), eq(versions.version, claims.v)))
    .limit(1);

  if (!version) return plain(env, "not_found");
  const found = await findFiles(db, version.id, [claims.p]);
  const file = found.get(claims.p);
  if (!file) return plain(env, "not_found");

  return respondWithFile(delivery, file, {
    path: "",
    attachment: true,
    forcePrivate: true,
  });
}

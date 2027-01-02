import { and, eq } from "drizzle-orm";

import type { FileRow } from "../../db/schema";
import { versions } from "../../db/schema";
import { baseName } from "../helpers/base-name";
import { verifyToken } from "../helpers/hash";
import { inlineDisposition } from "../helpers/inline-disposition";
import { fileClaims } from "../helpers/token-claims";
import type { Delivery } from "./delivery";
import { findFiles } from "./find-files";
import { plain } from "./plain";
import { respondWithFile } from "./respond-with-file";

const NOINDEX = { "x-robots-tag": "noindex, nofollow" } as const;

/** The file that the token names, or why it is refused. Raising the page's viewer epoch ends every token at once. */
async function permittedFile({
  env,
  db,
  site,
  url,
}: Delivery): Promise<FileRow | "forbidden" | "not_found"> {
  const token = url.searchParams.get("token");
  const claims =
    env.TOKEN_ENCRYPTION_KEY && token
      ? await verifyToken(env.TOKEN_ENCRYPTION_KEY, token, fileClaims)
      : null;
  if (!claims || claims.sid !== site.id || claims.ep !== site.viewerEpoch) return "forbidden";
  const [version] = await db
    .select()
    .from(versions)
    .where(and(eq(versions.siteId, site.id), eq(versions.version, claims.v)))
    .limit(1);
  if (!version) return "not_found";
  const found = await findFiles(db, version.id, [claims.p]);
  return found.get(claims.p) ?? "not_found";
}

/** A short-lived link to one file (for the PowerPoint viewer). The signature is the permission. */
export async function signedFile(delivery: Delivery): Promise<Response> {
  const { request, env } = delivery;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return plain(env, "method_not_allowed", { allow: "GET, HEAD", ...NOINDEX });
  }
  const file = await permittedFile(delivery);
  if (typeof file === "string") return plain(env, file, NOINDEX);

  const response = await respondWithFile(delivery, file, { path: "", forcePrivate: true });
  const out = new Response(response.body, response);
  out.headers.set("cache-control", "private, no-store");
  out.headers.set("x-robots-tag", NOINDEX["x-robots-tag"]);
  if (response.status < 400) {
    out.headers.set("content-disposition", inlineDisposition(baseName(file.path)));
  }
  return out;
}

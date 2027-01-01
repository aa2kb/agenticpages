import { and, eq } from "drizzle-orm";

import type { FileRow, Site, Version } from "../../db/schema";
import { versions } from "../../db/schema";
import type { Db } from "../helpers/db";
import { decodePath } from "../helpers/decode-path";
import { isHiddenEntry } from "../helpers/paths";
import { readSitePath } from "../helpers/read-site-path";
import type { Delivery } from "./delivery";
import { findFiles } from "./find-files";
import { BASE_HEADERS, plain } from "./plain";
import { presentation } from "./presentation";
import { respondWithFile } from "./respond-with-file";

const candidatesFor = (trimmed: string, { trailingSlash }: { trailingSlash: boolean }): string[] =>
  trailingSlash ? [`${trimmed}/index.html`] : [trimmed, `${trimmed}.html`, `${trimmed}/index.html`];

async function activeVersion(db: Db, site: Site): Promise<Version | null> {
  if (site.activeVersion == null) return null;
  const [versionRow] = await db
    .select()
    .from(versions)
    .where(and(eq(versions.siteId, site.id), eq(versions.version, site.activeVersion)))
    .limit(1);
  return versionRow ?? null;
}

async function notFoundPage(
  delivery: Delivery,
  version: Version,
  reason: "missing_home" | "not_found" = "not_found",
): Promise<Response> {
  const { db, env } = delivery;
  const found = await findFiles(db, version.id, ["404.html"]);
  const custom = found.get("404.html");
  if (custom) return respondWithFile(delivery, custom, { status: 404, path: "" });
  return plain(env, reason);
}

async function fileAt(
  delivery: Delivery,
  version: Version,
  decoded: string,
): Promise<FileRow | Response | undefined> {
  const { url, db } = delivery;
  const trailing = decoded.endsWith("/");
  const trimmed = decoded.replaceAll(/^\/+|\/+$/g, "");

  let file: FileRow | undefined;
  if (trimmed) {
    const path = readSitePath(trimmed);
    // Dot-files never reach the bucket through an upload; refuse them here as well.
    if (path === null || isHiddenEntry(path)) {
      return notFoundPage(delivery, version);
    }
    const order = candidatesFor(path, { trailingSlash: trailing });
    const found = await findFiles(db, version.id, order);
    const hitPath = order.find((p) => found.has(p));
    file = hitPath ? found.get(hitPath) : undefined;
    // A folder asked for without the trailing slash: redirect, so relative links in its pages work.
    if (hitPath && !trailing && hitPath === `${path}/index.html`) {
      return new Response(null, {
        status: 301,
        headers: {
          ...BASE_HEADERS,
          location: `${url.pathname}/${url.search}`,
          "cache-control": "public, max-age=0, must-revalidate",
        },
      });
    }
  } else {
    const wanted = [version.defaultPage, "index.html"].filter((p): p is string => Boolean(p));
    const found = await findFiles(db, version.id, wanted);
    file = wanted.map((p) => found.get(p)).find(Boolean);
    if (file && /\.pptx?$/i.test(file.path)) return presentation(delivery, version, file);
  }

  return file;
}
/** Resolve a hosted page against its active version and apply directory and home page fallbacks. */

export async function serveContent(delivery: Delivery): Promise<Response> {
  const { db, site, url, env } = delivery;
  const version = await activeVersion(db, site);
  if (!version) return plain(env, "empty");

  const decoded = decodePath(url.pathname);
  if (decoded === null) return plain(env, "bad_request");

  const file = await fileAt(delivery, version, decoded);
  if (file instanceof Response) return file;
  const trimmed = decoded.replaceAll(/^\/+|\/+$/g, "");
  if (!file) return notFoundPage(delivery, version, trimmed ? "not_found" : "missing_home");
  return respondWithFile(delivery, file, { path: decoded || "/" });
}

import type { FileRow, Site } from "../../db/schema";
import { contentTypeFor, isHtml } from "../helpers/mime";
import { paused } from "../helpers/read-only";
import { recordHit } from "./analytics";
import { blobBody } from "./blob-body";
import type { Delivery } from "./delivery";
import { fileBytes } from "./file-bytes";
import { FRAME_TAG } from "./frame";
import { frameAncestors } from "./frame-ancestors";
import { injectSnippets } from "./inject";
import { BASE_HEADERS, plain } from "./plain";
import { readTracking } from "./read-tracking";

const MAX_INJECT_BYTES = 10 * 1024 * 1024;

const SANDBOX = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads";

type FileOptions = { status?: number; path: string; attachment?: boolean; forcePrivate?: boolean };

function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === "*") return true;
  return header.split(",").some((t) => t.trim().replace(/^W\//, "") === etag);
}

type Rendering = {
  status: number;
  type: string;
  html: boolean;
  tracking: { enabled: boolean; detail: boolean };
  measured: boolean;
  framed: boolean;
  injecting: boolean;
  isPublic: boolean;
};
function publicAsset(site: Site, opt: FileOptions): boolean {
  return site.accessLevel === "public" && !opt.forcePrivate;
}
async function rendering(
  { request, env, site }: Delivery,
  file: FileRow,
  opt: FileOptions,
): Promise<Rendering> {
  const status = opt.status ?? 200;
  const type = file.contentType || contentTypeFor(file.path);
  const html = isHtml(file.path) || type.startsWith("text/html");
  const tracking =
    !paused(env) && html && opt.path && status === 200
      ? await readTracking(env, site, request)
      : { enabled: false, detail: false };
  const measured = tracking.detail && !site.sandbox && file.size <= MAX_INJECT_BYTES;

  const { framed, injecting } = injection(request, file, { html, measured });
  const isPublic = publicAsset(site, opt);

  return { status, type, html, tracking, measured, framed, injecting, isPublic };
}
function injection(
  request: Request,
  file: FileRow,
  { html, measured }: { html: boolean; measured: boolean },
): { framed: boolean; injecting: boolean } {
  const framed = request.headers.get("sec-fetch-dest") === "iframe";
  const injecting = html && (framed || measured) && file.size <= MAX_INJECT_BYTES;

  return { framed, injecting };
}
function tagOf(site: Site, file: FileRow, { framed, measured, injecting }: Rendering): string {
  if (measured) return `"${file.hash}.m2.${site.activeVersion}.${Number(framed)}"`;
  return injecting ? `"${file.hash}.f1"` : `"${file.hash}"`;
}
function cachePolicy({ html, isPublic }: Rendering): string {
  if (!isPublic) return "private, no-cache";
  return html ? "public, no-cache" : "public, max-age=60, must-revalidate";
}
function fileHeaders(
  { site, env }: Delivery,
  file: FileRow,
  options: Rendering & { etag: string; opt: FileOptions },
): Headers {
  const { type, html, injecting, isPublic, etag, opt } = options;
  const headers = new Headers({
    ...BASE_HEADERS,
    "content-type": type,
    "accept-ranges": injecting ? "none" : "bytes",
  });

  headers.set("etag", etag);
  if (html) headers.set("vary", "sec-fetch-dest, sec-gpc, dnt");
  // HTML is always revalidated, so a new version or a rollback shows at once. Other files may be reused for a minute.
  // "no-cache" (not "max-age=0"): it also keeps the host app's page cache, which serves prerendered paths such as "/",
  // from storing a site's page and serving it after a publish or rollback.
  // Non-public sites are never stored by shared caches: that would hand their files to people who didn't sign in.

  headers.set("cache-control", cachePolicy(options));
  if (/\.pdf$/i.test(file.path)) headers.set("content-disposition", "inline");
  if (opt.attachment) headers.set("content-disposition", "inline");
  const csp = [site.sandbox ? SANDBOX : "", html && !isPublic ? frameAncestors(env) : ""]
    .filter(Boolean)
    .join("; ");
  if (csp) headers.set("content-security-policy", csp);

  return headers;
}
async function injectFrame(
  delivery: Delivery,
  file: FileRow,
  { headers, framed, measured, status }: Rendering & { headers: Headers },
): Promise<Response> {
  const { site, request, env } = delivery;
  const stream = await blobBody(delivery, file);
  if (!stream) return plain(env, "server_error");
  const tag = measured
    ? `<script defer src="/__ap/measure.js" data-version="${site.activeVersion}" data-file="${file.id}"></script>`
    : "";
  const text = injectSnippets(
    await new Response(stream).text(),
    (framed ? FRAME_TAG : "") + tag,
    "",
  );
  if (request.method === "HEAD") return new Response(null, { status, headers });
  return new Response(text, { status, headers });
}

/** Serve conditional requests, record eligible HTML views and choose the correct body representation. */

export async function respondWithFile(
  delivery: Delivery,
  file: FileRow,
  opt: FileOptions,
): Promise<Response> {
  const { env, ctx, site, request } = delivery;
  const options = await rendering(delivery, file, opt);
  const { html, status, injecting, tracking } = options;
  const etag = tagOf(site, file, options);
  const headers = fileHeaders(delivery, file, { ...options, etag, opt });
  if (status === 200 && etagMatches(request.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers });
  }

  if (status === 200 && html && opt.path && tracking.enabled && request.method === "GET") {
    recordHit(env, ctx, { request, siteId: site.id, path: opt.path });
  }

  if (injecting) return injectFrame(delivery, file, { ...options, headers });
  return fileBytes(delivery, file, { status, headers });
}

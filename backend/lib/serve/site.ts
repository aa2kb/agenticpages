/**
 * Serves workspace viewers, isolated source requests and verified customer domains. See docs/features/serving-and-access.md and docs/decisions/user-content-domain.md.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";

import { domains, files, sites, workspaces, versions, viewerActivity } from "../../db/schema";
import type { FileRow, Site, Version } from "../../db/schema";
import { createDb } from "../helpers/db";
import type { Db } from "../helpers/db";
import { decodePath } from "../helpers/decode-path";
import { HttpError } from "../helpers/errors";
import { signToken, verifyToken } from "../helpers/hash";
import type { HostKind } from "../helpers/hosts";
import { newId, randomSecret } from "../helpers/ids";
import { logFailure } from "../helpers/log-failure";
import { contentTypeFor, isHtml } from "../helpers/mime";
import { isHiddenEntry } from "../helpers/paths";
import { message, paused, retry, safeMethod } from "../helpers/read-only";
import { readSitePath } from "../helpers/read-site-path";
import { isReservedHost } from "../helpers/reserved";
import { hasVerifiedCertificate } from "../services/domains";
import { workspaceAddress, workspaceViewerUrl, labelProblem } from "../services/subdomains";
import type { Bindings } from "../types";
import { decide, validInviteSession, viewerCookie } from "./access";
import { recordHit } from "./analytics";
import { FRAME_TAG, frameScript } from "./frame";
import { handleGate } from "./gate";
import { injectSnippets } from "./inject";
import { collect, tracker } from "./measure";
import { readTracking } from "./read-tracking";
import { sourceAccess } from "./source";
import { errorPage, errorStatus, gatePage, presentationPage } from "./templates";
import type { ErrorKind } from "./templates";
import { viewerShell, usesSource } from "./viewer-shell";

type Ctx = Pick<ExecutionContext, "waitUntil">;
type UserHost = Extract<HostKind, { kind: "site" | "custom" }>;

const MAX_INJECT_BYTES = 10 * 1024 * 1024;
const MAX_CACHE_BYTES = 5 * 1024 * 1024;
const FILE_TOKEN_MINUTES = 60;

/** Headers on every response for user content. Never a Set-Cookie (only the gate endpoints set our own cookie). */
const BASE_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
} as const;
const SANDBOX = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads";

function plain(env: Bindings, kind: ErrorKind, extra: Record<string, string> = {}): Response {
  return new Response(errorPage(kind, env.PUBLIC_URL), {
    status: errorStatus(kind),
    headers: {
      ...BASE_HEADERS,
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      ...extra,
    },
  });
}

/** The site this host belongs to, or null. */
async function resolveSite(db: Db, host: UserHost, hostname: string): Promise<Site | null> {
  if (host.kind === "site") {
    if (isReservedHost(host.label)) return null;
    const [site] = await db
      .select()
      .from(sites)
      .where(
        and(eq(sites.subdomain, host.label), eq(sites.status, "active"), isNull(sites.archivedAt)),
      )
      .limit(1);
    if (site) return site;
  }
  const [row] = await db
    .select({
      site: sites,
      sslStatus: domains.sslStatus,
      verificationErrors: domains.verificationErrors,
    })
    .from(domains)
    .innerJoin(sites, eq(sites.id, domains.siteId))
    .where(
      and(
        eq(domains.hostname, hostname),
        eq(domains.dnsStatus, "active"),
        eq(domains.approvalStatus, "approved"), // rows left from the old approval step stay unserved
        eq(domains.deletedByUser, false),
        eq(sites.status, "active"),
        isNull(sites.archivedAt),
      ),
    )
    .limit(1);
  if (row && host.kind === "custom" && !hasVerifiedCertificate(row)) return null;
  return row?.site ?? null;
}

function redirectViewer(env: Bindings, site: Site, workspace: string | null | undefined, url: URL) {
  const root = workspaceViewerUrl(env, site.subdomain, workspace);
  if (!root || url.pathname.startsWith("//")) return plain(env, "not_found");
  const location = root + (url.pathname === "/" ? "" : url.pathname) + url.search;
  return new Response(null, {
    status: 302,
    headers: { ...BASE_HEADERS, location, "cache-control": "no-store" },
  });
}

export async function handleSiteRequest(
  request: globalThis.Request,
  env: Bindings,
  ctx: Ctx,
  host: UserHost,
): Promise<Response> {
  const url = new URL(request.url);
  if (paused(env) && !safeMethod(request.method)) {
    return Response.json(
      { error: { code: "read_only", message } },
      { status: 503, headers: retry },
    );
  }
  const db = createDb(env.DB);
  // Source hosts must never fall through to legacy customer domain routing.
  const sourceSuffix = `.source.${env.BASE_DOMAIN.toLowerCase()}`;
  if (url.hostname.endsWith(sourceSuffix)) {
    const label = url.hostname.slice(0, -sourceSuffix.length);
    if (!usesSource(env, label) || !label || label.includes(".") || isReservedHost(label)) {
      return plain(env, "not_found");
    }
    const [record] = await db
      .select({ site: sites, workspace: workspaces.workspaceSubdomain })
      .from(sites)
      .leftJoin(workspaces, eq(workspaces.id, sites.workspaceId))
      .where(and(eq(sites.subdomain, label), eq(sites.status, "active"), isNull(sites.archivedAt)))
      .limit(1);
    if (!record) return plain(env, "not_found");
    const source = record.site;
    const grant = await sourceAccess(request, db, env, source, record.workspace);
    if (!grant) {
      return plain(env, "not_found", {
        "x-robots-tag": "noindex",
        "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      });
    }
    if (grant instanceof Response) return grant;
    const system = url.pathname.startsWith("/__ap/");
    if (system && !["/__ap/frame.js", "/__ap/measure.js", "/__ap/measure"].includes(url.pathname)) {
      return plain(env, "not_found");
    }
    if (!system && !["GET", "HEAD"].includes(request.method)) {
      return plain(env, "method_not_allowed");
    }
    const res =
      url.pathname === "/__ap/measure"
        ? await collect(request, env, db, source, {
            em: grant.email,
            challenge:
              grant.credential && "readerEpoch" in grant.credential
                ? grant.credential.challenge
                : undefined,
          })
        : system
          ? await internal(request, env, db, source, url)
          : await serveContent(request, env, ctx, db, source, url);
    const out = new Response(res.body, res);
    out.headers.set("cache-control", "private, no-store");
    out.headers.set("x-robots-tag", "noindex, nofollow");
    const policy = (out.headers.get("content-security-policy") ?? "")
      .split(";")
      .filter((p) => p.trim() && !p.trim().startsWith("frame-ancestors"));
    policy.push(`frame-ancestors ${new URL(env.APP_URL).origin} https://${grant.parent} 'self'`);
    out.headers.set("content-security-policy", policy.join("; "));
    return out;
  }
  // Workspace hosts are viewer entry points only. Never serve files, cookies or gate endpoints here.
  const suffix = `.${env.BASE_DOMAIN.toLowerCase()}`;
  const workspaceMode = env.WORKSPACE_VIEWER === "1";
  if (workspaceMode && host.kind === "site") {
    const match = /^\/([^/]+)(\/.*)?$/.exec(url.pathname);
    if (
      url.protocol !== "https:" ||
      labelProblem(host.label, env) ||
      !match?.[1] ||
      labelProblem(match[1], env) ||
      match[2]?.startsWith("//") ||
      match[2]?.startsWith("/__ap/")
    ) {
      return plain(env, "not_found");
    }
    if (!["GET", "HEAD"].includes(request.method)) {
      return plain(env, "method_not_allowed", { allow: "GET, HEAD" });
    }
    const [page] = await db
      .select({ site: sites })
      .from(sites)
      .innerJoin(workspaces, eq(workspaces.id, sites.workspaceId))
      .where(
        and(
          eq(workspaces.workspaceSubdomain, host.label),
          eq(sites.subdomain, match[1]),
          eq(sites.status, "active"),
          isNull(sites.archivedAt),
        ),
      )
      .limit(1);
    if (!page) return plain(env, "not_found");
    // The app Worker validates the exact workspace and page before allowing this frame ancestor.
    if (request.method === "HEAD") {
      return new Response(null, {
        headers: {
          ...BASE_HEADERS,
          "cache-control": "private, no-store",
          "x-ap-viewer": page.site.subdomain,
        },
      });
    }
    return viewerShell(request, env, page.site);
  }
  if (host.kind === "custom" && host.hostname.endsWith(suffix)) {
    if (workspaceMode) return plain(env, "not_found");
    const parts = host.hostname.slice(0, -suffix.length).split(".");
    const [name, workspace] = parts;
    if (
      parts.length !== 2 ||
      !name ||
      !workspace ||
      labelProblem(name, env) ||
      labelProblem(workspace, env) ||
      url.pathname.startsWith("/__ap/") ||
      url.protocol !== "https:"
    ) {
      return plain(env, "not_found");
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return plain(env, "method_not_allowed", { allow: "GET, HEAD" });
    }
    const [row] = await db
      .select({ site: sites, workspace: workspaces })
      .from(workspaces)
      .innerJoin(sites, eq(sites.workspaceId, workspaces.id))
      .where(
        and(
          eq(workspaces.workspaceSubdomain, workspace),
          eq(sites.siteSubdomain, name),
          eq(sites.status, "active"),
          isNull(sites.archivedAt),
        ),
      )
      .limit(1);
    if (!row || !workspaceAddress(env, row.site, row.workspace).workspaceSiteReady) {
      return plain(env, "not_found");
    }
    return Response.redirect(
      `https://${row.site.subdomain}${suffix}${url.pathname}${url.search}`,
      302,
    );
  }
  const site = await resolveSite(db, host, url.hostname.toLowerCase());
  if (!site) return plain(env, "not_found");

  try {
    if (usesSource(env, site.subdomain)) {
      if (!["GET", "HEAD"].includes(request.method)) return plain(env, "method_not_allowed");
      if (url.pathname.startsWith("/__ap/")) return plain(env, "not_found");
      if (workspaceMode) {
        if (!site.workspaceId) return plain(env, "not_found");
        const [ws] = await db
          .select({ label: workspaces.workspaceSubdomain })
          .from(workspaces)
          .where(eq(workspaces.id, site.workspaceId))
          .limit(1);
        return redirectViewer(env, site, ws?.label, url);
      }
      if (url.hostname !== site.subdomain + suffix) {
        return Response.redirect(
          `https://${site.subdomain}${suffix}${url.pathname}${url.search}`,
          302,
        );
      }
      return viewerShell(request, env, site);
    }
    if (url.pathname.startsWith("/__ap/")) return await internal(request, env, db, site, url);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return plain(env, "method_not_allowed", { allow: "GET, HEAD" });
    }

    const decision = await decide(env, db, request, site);
    if (decision === "forbidden") return plain(env, "forbidden");
    if (decision === "unavailable") return plain(env, "server_error");
    if (decision === "sign_in") return signInResponse(request, env, site);

    return await serveContent(request, env, ctx, db, site, url);
  } catch (error) {
    if (error instanceof HttpError) {
      return plain(env, error.status === 400 ? "bad_request" : "server_error");
    }
    logFailure("site.serve", "error")(error);
    return plain(env, "server_error");
  }
}

/** Pages that are not public may only be framed by the app's page viewer. */
const frameAncestors = (env: Bindings) => `frame-ancestors 'self' ${new URL(env.APP_URL).origin}`;

function signInResponse(request: Request, env: Bindings, site: Site): Response {
  const wantsPage =
    request.method === "GET" && (request.headers.get("accept") ?? "").includes("text/html");
  if (!wantsPage) {
    return new Response(
      JSON.stringify({
        error: { code: "sign_in_required", message: "This page needs a verified email" },
      }),
      {
        status: 401,
        headers: {
          ...BASE_HEADERS,
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
      },
    );
  }
  const nonce = randomSecret(16);
  const html = gatePage({
    siteName: site.name,
    accessLevel: site.accessLevel === "gated" ? "gated" : "private",
    nonce,
    baseUrl: env.PUBLIC_URL,
  });
  return new Response(html, {
    status: 401,
    headers: {
      ...BASE_HEADERS,
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; ${frameAncestors(env)}`,
    },
  });
}

async function internal(
  request: Request,
  env: Bindings,
  db: Db,
  site: Site,
  url: URL,
): Promise<Response> {
  const rest = url.pathname.slice("/__ap/".length);
  if (rest.startsWith("gate/")) {
    return handleGate(rest.slice("gate/".length), { env, db, request, site });
  }
  if (rest === "measure") return collect(request, env, db, site);
  if (rest === "measure.js") {
    return new Response(tracker, {
      headers: {
        ...BASE_HEADERS,
        "content-type": "text/javascript",
        "cache-control": "public, max-age=300",
      },
    });
  }
  if (rest === "file") return signedFile(request, env, db, site, url);
  if (rest === "enter") return enter(request, env, db, site, url);
  if (rest === "frame.js") {
    return new Response(frameScript(new URL(env.APP_URL).origin), {
      headers: {
        ...BASE_HEADERS,
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "public, max-age=300",
      },
    });
  }
  return plain(env, "not_found");
}

type EnterClaims = {
  inviteSession?: string;
  challenge?: string;
  t: "enter";
  sid: string;
  em: string;
  ep: number;
  exp: number;
};

/**
 * The page viewer's hand-off: the app checked who the reader is and that they may see this page, and signed a
 * two-minute token. Here it becomes this host's own viewer cookie, then the frame goes on to the page.
 */
async function enter(
  request: Request,
  env: Bindings,
  db: Db,
  site: Site,
  url: URL,
): Promise<Response> {
  if (request.method !== "GET") return plain(env, "method_not_allowed", { allow: "GET" });
  const token = url.searchParams.get("t");
  const claims =
    env.TOKEN_ENCRYPTION_KEY && token
      ? await verifyToken<EnterClaims>(env.TOKEN_ENCRYPTION_KEY, token)
      : null;
  if (
    !claims ||
    claims.t !== "enter" ||
    claims.sid !== site.id ||
    claims.ep !== site.viewerEpoch ||
    claims.exp < Date.now()
  ) {
    return plain(env, "forbidden");
  }
  if (
    claims.inviteSession &&
    !(await validInviteSession(db, site, claims.em, claims.inviteSession))
  ) {
    return plain(env, "forbidden");
  }
  const wanted = url.searchParams.get("to") ?? "/";
  const to =
    wanted.startsWith("/") && !wanted.startsWith("//") && !wanted.includes("\\") ? wanted : "/";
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
        site,
        claims.em,
        claims.challenge,
        claims.inviteSession,
      ),
    },
  });
}

// ---------------------------------------------------------------- files

const candidatesFor = (trimmed: string, trailingSlash: boolean) =>
  trailingSlash ? [`${trimmed}/index.html`] : [trimmed, `${trimmed}.html`, `${trimmed}/index.html`];

async function activeVersion(db: Db, site: Site): Promise<Version | null> {
  if (site.activeVersion == null) return null;
  const [v] = await db
    .select()
    .from(versions)
    .where(and(eq(versions.siteId, site.id), eq(versions.version, site.activeVersion)))
    .limit(1);
  return v ?? null;
}

async function findFiles(
  db: Db,
  versionId: string,
  paths: string[],
): Promise<Map<string, FileRow>> {
  if (paths.length === 0) return new Map();
  const rows = await db
    .select()
    .from(files)
    .where(and(eq(files.versionId, versionId), inArray(files.path, paths)));
  return new Map(rows.map((r) => [r.path, r]));
}

async function serveContent(
  request: Request,
  env: Bindings,
  ctx: Ctx,
  db: Db,
  site: Site,
  url: URL,
): Promise<Response> {
  const version = await activeVersion(db, site);
  if (!version) return plain(env, "empty");

  const decoded = decodePath(url.pathname);
  if (decoded === null) return plain(env, "bad_request");
  const trailing = decoded.endsWith("/");
  const trimmed = decoded.replaceAll(/^\/+|\/+$/g, "");

  let file: FileRow | undefined;
  if (trimmed) {
    const path = readSitePath(trimmed);
    // Dot-files never reach the bucket through an upload; refuse them here as well.
    if (path === null || isHiddenEntry(path)) {
      return notFoundPage(request, env, ctx, db, site, version);
    }
    const order = candidatesFor(path, trailing);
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
    if (file && /\.pptx?$/i.test(file.path)) return presentation(env, site, version, file, url);
  }
  if (!file) return notFoundPage(request, env, ctx, db, site, version, !trimmed);
  return respondWithFile(request, env, ctx, site, file, { path: decoded || "/" });
}

async function notFoundPage(
  request: Request,
  env: Bindings,
  ctx: Ctx,
  db: Db,
  site: Site,
  version: Version,
  home = false,
): Promise<Response> {
  const found = await findFiles(db, version.id, ["404.html"]);
  const custom = found.get("404.html");
  if (custom) return respondWithFile(request, env, ctx, site, custom, { status: 404, path: "" });
  return plain(env, home ? "missing_home" : "not_found");
}

function presentation(
  env: Bindings,
  site: Site,
  version: Version,
  file: FileRow,
  url: URL,
): Promise<Response> | Response {
  if (!env.TOKEN_ENCRYPTION_KEY) return plain(env, "server_error");
  return (async () => {
    const token = await signToken(env.TOKEN_ENCRYPTION_KEY!, {
      t: "file",
      sid: site.id,
      v: version.version,
      p: file.path,
      exp: Date.now() + FILE_TOKEN_MINUTES * 60_000,
    });
    const fileUrl = `${url.origin}/__ap/file?token=${token}`;
    const html = presentationPage({
      title: site.name,
      embedUrl: `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(fileUrl)}`,
      downloadUrl: fileUrl,
    });
    return new Response(html, {
      headers: {
        ...BASE_HEADERS,
        "content-type": "text/html; charset=utf-8",
        "cache-control": "private, no-store",
        "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; frame-src https://view.officeapps.live.com; ${frameAncestors(env)}`,
      },
    });
  })();
}

/** A short-lived link to one file (for the PowerPoint viewer). The signature is the permission. */
async function signedFile(
  request: Request,
  env: Bindings,
  db: Db,
  site: Site,
  url: URL,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return plain(env, "method_not_allowed", { allow: "GET, HEAD" });
  }
  const token = url.searchParams.get("token");
  const claims =
    env.TOKEN_ENCRYPTION_KEY && token
      ? await verifyToken<{ t: string; sid: string; v: number; p: string; exp: number }>(
          env.TOKEN_ENCRYPTION_KEY,
          token,
        )
      : null;
  if (!claims || claims.t !== "file" || claims.sid !== site.id) return plain(env, "forbidden");
  const [version] = await db
    .select()
    .from(versions)
    .where(and(eq(versions.siteId, site.id), eq(versions.version, claims.v)))
    .limit(1);
  const file = version ? (await findFiles(db, version.id, [claims.p])).get(claims.p) : undefined;
  if (!file) return plain(env, "not_found");
  return respondWithFile(request, env, { waitUntil: () => {} }, site, file, {
    path: "",
    attachment: true,
    forcePrivate: true,
  });
}

// ---------------------------------------------------------------- responses

type FileOptions = { status?: number; path: string; attachment?: boolean; forcePrivate?: boolean };

const cacheStore = () =>
  (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;

/** Bytes of a blob. The Cache API keeps small ones near the edge: blobs are named by their hash, so they never go stale. */
async function blobBody(
  env: Bindings,
  ctx: Ctx,
  site: Site,
  file: FileRow,
): Promise<ReadableStream | null> {
  const key = `s/${site.id}/${file.hash}`;
  const cache = cacheStore();
  const cacheKey = `https://blobs.internal/${site.id}/${file.hash}`;
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit?.body) return hit.body;
  }
  const obj = await env.SITES.get(key);
  if (!obj) return null;
  if (!paused(env) && cache && file.size <= MAX_CACHE_BYTES) {
    const [a, b] = obj.body.tee();
    ctx.waitUntil(
      cache
        .put(
          cacheKey,
          new Response(b, {
            headers: {
              "cache-control": "public, max-age=31536000, immutable",
              "content-length": String(file.size),
            },
          }),
        )
        .catch(logFailure("site.cache_file")),
    );
    return a;
  }
  return obj.body;
}

type Range = { start: number; end: number } | "invalid" | null;

function parseRange(header: string | null, size: number): Range {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null; // ignore forms we don't support (multi-range)
  let start: number;
  let end: number;
  if (m[1] === "") {
    const n = Number(m[2]);
    if (n === 0) return "invalid";
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return "invalid";
  return { start, end };
}

function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === "*") return true;
  return header.split(",").some((t) => t.trim().replace(/^W\//, "") === etag);
}

async function respondWithFile(
  request: Request,
  env: Bindings,
  ctx: Ctx,
  site: Site,
  file: FileRow,
  opt: FileOptions,
): Promise<Response> {
  const status = opt.status ?? 200;
  const type = file.contentType || contentTypeFor(file.path);
  const html = isHtml(file.path) || type.startsWith("text/html");
  const tracking =
    !paused(env) && html && opt.path && status === 200
      ? await readTracking(env, site, request)
      : { enabled: false, detail: false };
  const measured = tracking.detail && !site.sandbox && file.size <= MAX_INJECT_BYTES;
  const framed = request.headers.get("sec-fetch-dest") === "iframe";
  const injecting = html && (framed || measured) && file.size <= MAX_INJECT_BYTES;
  const isPublic = site.accessLevel === "public" && !opt.forcePrivate;

  const headers = new Headers({
    ...BASE_HEADERS,
    "content-type": type,
    "accept-ranges": injecting ? "none" : "bytes",
  });
  headers.set(
    "etag",
    measured
      ? `"${file.hash}.m2.${site.activeVersion}.${Number(framed)}"`
      : injecting
        ? `"${file.hash}.f1"`
        : `"${file.hash}"`,
  );
  if (html) headers.set("vary", "sec-fetch-dest, sec-gpc, dnt");
  // HTML is always revalidated, so a new version or a rollback shows at once. Other files may be reused for a minute.
  // "no-cache" (not "max-age=0"): it also keeps the host app's page cache, which serves prerendered paths such as "/",
  // from storing a site's page and serving it after a publish or rollback.
  // Non-public sites are never stored by shared caches: that would hand their files to people who didn't sign in.
  headers.set(
    "cache-control",
    isPublic
      ? html
        ? "public, no-cache"
        : "public, max-age=60, must-revalidate"
      : "private, no-cache",
  );
  if (/\.pdf$/i.test(file.path)) headers.set("content-disposition", "inline");
  if (opt.attachment) headers.set("content-disposition", "inline");
  const csp = [site.sandbox ? SANDBOX : "", html && !isPublic ? frameAncestors(env) : ""]
    .filter(Boolean)
    .join("; ");
  if (csp) headers.set("content-security-policy", csp);

  if (status === 200 && etagMatches(request.headers.get("if-none-match"), headers.get("etag")!)) {
    return new Response(null, { status: 304, headers });
  }

  if (status === 200 && html && opt.path && tracking.enabled && request.method === "GET") {
    recordHit(env, ctx, request, site.id, opt.path);
  }

  if (injecting) {
    const stream = await blobBody(env, ctx, site, file);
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

  const range =
    status === 200 && request.headers.get("if-range") == null
      ? parseRange(request.headers.get("range"), file.size)
      : null;
  if (range === "invalid") {
    headers.set("content-range", `bytes */${file.size}`);
    return new Response(null, { status: 416, headers });
  }
  if (range) {
    headers.set("content-range", `bytes ${range.start}-${range.end}/${file.size}`);
    headers.set("content-length", String(range.end - range.start + 1));
    if (request.method === "HEAD") return new Response(null, { status: 206, headers });
    const obj = await env.SITES.get(`s/${site.id}/${file.hash}`, {
      range: { offset: range.start, length: range.end - range.start + 1 },
    });
    if (!obj) return plain(env, "server_error");
    return new Response(obj.body, { status: 206, headers });
  }
  headers.set("content-length", String(file.size));
  if (request.method === "HEAD") return new Response(null, { status, headers });
  const stream = await blobBody(env, ctx, site, file);
  if (!stream) return plain(env, "server_error");
  return new Response(stream, { status, headers });
}

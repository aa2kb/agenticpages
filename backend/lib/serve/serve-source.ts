import { and, eq, isNull } from "drizzle-orm";

import { sites, workspaces } from "../../db/schema";
import { isReservedHost } from "../helpers/reserved";
import type { Bindings } from "../types";
import type { Delivery, Hosting } from "./delivery";
import type { FrameGrant } from "./frame-grant";
import { internal } from "./internal";
import { isSignedFilePath } from "./is-signed-file-path";
import { collect } from "./measure";
import { plain } from "./plain";
import { serveContent } from "./serve-content";
import { signedFile } from "./signed-file";
import { sourceAccess } from "./source";
import { usesSource } from "./viewer-shell";

function protectFrame(res: Response, env: Bindings, grant: FrameGrant): Response {
  const out = new Response(res.body, res);
  out.headers.set("cache-control", "private, no-store");
  out.headers.set("x-robots-tag", "noindex, nofollow");
  const policy = (out.headers.get("content-security-policy") ?? "")
    .split(";")
    .filter((p) => p.trim() !== "" && !p.trim().startsWith("frame-ancestors"));
  policy.push(`frame-ancestors ${new URL(env.APP_URL).origin} https://${grant.parent} 'self'`);
  out.headers.set("content-security-policy", policy.join("; "));
  return out;
}

async function sourceResource(delivery: Delivery, grant: FrameGrant): Promise<Response> {
  const { url, request, site: source, env, db } = delivery;
  const system = url.pathname.startsWith("/__ap/");
  if (system && !["/__ap/frame.js", "/__ap/measure.js", "/__ap/measure"].includes(url.pathname)) {
    return plain(env, "not_found");
  }
  if (!system && !["GET", "HEAD"].includes(request.method)) {
    return plain(env, "method_not_allowed");
  }

  if (url.pathname === "/__ap/measure") {
    const challenge =
      grant.credential && "readerEpoch" in grant.credential
        ? grant.credential.challenge
        : undefined;
    return collect(request, env, { db, site: source, frame: { em: grant.email, challenge } });
  }
  if (system) return internal(delivery);
  return serveContent(delivery);
}
/**
 * The presentation file for Microsoft's viewer. Its server sends no cookie and no browser headers, so the
 * signature is the permission here. A refused signature gives nothing, so the caller answers like an unknown page.
 */
async function fileForViewer(delivery: Delivery): Promise<Response | undefined> {
  const { request, url } = delivery;
  if (!["GET", "HEAD"].includes(request.method) || !isSignedFilePath(url.pathname)) {
    return undefined;
  }
  const file = await signedFile(delivery);
  return file.status === 403 ? undefined : file;
}

/** Serve only authorized frame assets, signed files and measurement endpoints on the source origin. */
export async function serveSource(hosting: Hosting, label: string): Promise<Response> {
  const { request, env, db } = hosting;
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
  const file = await fileForViewer({ ...hosting, site: source });
  if (file) return file;
  const grant = await sourceAccess(request, db, { env, site: source, workspace: record.workspace });
  if (!grant) {
    return plain(env, "not_found", {
      "x-robots-tag": "noindex",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    });
  }
  if (grant instanceof Response) return grant;

  const response = await sourceResource({ ...hosting, site: source }, grant);
  return protectFrame(response, env, grant);
}

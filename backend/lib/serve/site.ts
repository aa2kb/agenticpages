/**
 * Serves workspace viewers, isolated source requests and verified customer domains. See docs/features/serving-and-access.md and docs/decisions/user-content-domain.md.
 */

import { createDb } from "../helpers/db";
import { HttpError } from "../helpers/errors";
import { logFailure } from "../helpers/log-failure";
import { message, paused, retry, safeMethod } from "../helpers/read-only";
import type { Bindings } from "../types";
import { decide } from "./access";
import type { Delivery, UserHost } from "./delivery";
import { internal } from "./internal";
import { nestedHost } from "./nested-host";
import { plain } from "./plain";
import { resolveSite } from "./resolve-site";
import { serveContent } from "./serve-content";
import { serveSource } from "./serve-source";
import { signInResponse } from "./sign-in-response";
import { viewerEntry } from "./viewer-entry";
import { usesSource } from "./viewer-shell";
import { workspaceEntry } from "./workspace-entry";

type Ctx = Pick<ExecutionContext, "waitUntil">;

async function serveResolved(delivery: Delivery, suffix: string): Promise<Response> {
  const { request, url, env, db, site } = delivery;
  try {
    if (usesSource(env, site.subdomain)) return await viewerEntry(delivery, suffix);
    if (url.pathname.startsWith("/__ap/")) return await internal(delivery);
    if (!["GET", "HEAD"].includes(request.method)) {
      return plain(env, "method_not_allowed", { allow: "GET, HEAD" });
    }

    const decision = await decide(env, db, { request, site });
    if (decision === "forbidden") return plain(env, "forbidden");
    if (decision === "unavailable") return plain(env, "server_error");
    if (decision === "sign_in") return signInResponse(request, env, site);

    return await serveContent(delivery);
  } catch (error) {
    if (error instanceof HttpError) {
      return plain(env, error.status === 400 ? "bad_request" : "server_error");
    }
    logFailure("site.serve", "error")(error);
    return plain(env, "server_error");
  }
}

/** Resolve a hosted site and serve the authorized page or asset. */
export async function handleSiteRequest(
  request: globalThis.Request,
  env: Bindings,

  { ctx, host }: { ctx: Ctx; host: UserHost },
): Promise<Response> {
  const url = new URL(request.url);
  if (paused(env) && !safeMethod(request.method)) {
    return Response.json(
      { error: { code: "read_only", message } },
      { status: 503, headers: retry },
    );
  }
  const db = createDb(env.DB);

  const hosting = { request, env, ctx, db, url };
  // Source hosts must never fall through to legacy customer domain routing.
  const sourceSuffix = `.source.${env.BASE_DOMAIN.toLowerCase()}`;
  if (url.hostname.endsWith(sourceSuffix)) {
    const label = url.hostname.slice(0, -sourceSuffix.length);

    return serveSource(hosting, label);
  }
  // Workspace hosts are viewer entry points only. Never serve files, cookies or gate endpoints here.
  const suffix = `.${env.BASE_DOMAIN.toLowerCase()}`;
  const workspaceMode = env.WORKSPACE_VIEWER === "1";
  if (workspaceMode && host.kind === "site") {
    return workspaceEntry(hosting, host);
  }
  if (host.kind === "custom" && host.hostname.endsWith(suffix)) {
    return nestedHost(hosting, host, suffix);
  }
  const site = await resolveSite(db, host, url.hostname.toLowerCase());
  if (!site) return plain(env, "not_found");

  return serveResolved({ ...hosting, site }, suffix);
}

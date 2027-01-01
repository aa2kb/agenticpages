import { consoleConfig } from "./console-config";
/**
 * The console (app.<base domain>): a static single-page app built by `pnpm build:console` into public/_console.
 * Every non-API GET or HEAD on the app host lands here:
 * - /_console/assets/* are hashed files, cached for a year;
 * - /config.json is the runtime config (public values only, read from env, never a secret);
 * - /robots.txt keeps crawlers out;
 * - /favicon.svg, /favicon.ico, /apple-touch-icon.png and /brand/* are the logo files from public/ (see docs/brand.md);
 * - any other path gets the SPA's index.html (the browser router picks the screen).
 * Every answer carries `x-robots-tag: noindex`. When the console was not built, the request falls through to Void.
 */
import { logFailure } from "./helpers/log-failure";
import type { Bindings } from "./types";

export const CONSOLE_BASE = "/_console/";
const NOINDEX = "noindex, nofollow";
/** Logo files written by scripts/brand-assets.ts into public/, shared with the apex host. */
export const BRAND_FILES = ["/favicon.svg", "/favicon.ico", "/apple-touch-icon.png"];
const isBrandFile = (path: string): boolean =>
  BRAND_FILES.includes(path) || /^\/brand\/[a-z-]+\.svg$/.test(path);

/** Public runtime config for the SPA. Only publishable values belong here. */
export type ConsoleConfig = {
  clerkPublishableKey: string;
  apiUrl: string;
  appUrl: string;
  publicUrl: string;
};

async function asset(env: Bindings, path: string, method: string): Promise<Response | null> {
  const res = await env.ASSETS.fetch(
    new Request(new URL(path, "https://assets.invalid"), {
      method: method === "HEAD" ? "HEAD" : "GET",
    }),
  );
  return res.ok ? res : null;
}

function withHeaders(res: Response, headers: Record<string, string>): Response {
  const out = new Response(res.body, res);
  for (const [key, value] of Object.entries(headers)) out.headers.set(key, value);
  return out;
}

/** The local dev server (scripts/dev.ts): plain http on *.localhost. Never true in production. */
function isLocalDev(url: URL): boolean {
  return (
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname.endsWith(".localhost"))
  );
}

/** In local dev, read the built index from Vite on plain localhost (the apex host there, so it does not come back here). */
async function devIndex(url: URL): Promise<Response | null> {
  try {
    const res = await fetch(`http://localhost:${url.port || "80"}${CONSOLE_BASE}index.html`);
    return res.ok ? res : null;
  } catch (error) {
    return logFailure("console.proxy_local")(error);
  }
}

const base = { "x-robots-tag": NOINDEX };

function consoleMetadata(request: Request, env: Bindings, path: string): Response | null {
  if (path === "/config.json") {
    return new Response(request.method === "HEAD" ? null : JSON.stringify(consoleConfig(env)), {
      headers: {
        ...base,
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
  if (path === "/robots.txt") {
    return new Response(request.method === "HEAD" ? null : "User-agent: *\nDisallow: /\n", {
      headers: {
        ...base,
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "public, max-age=3600",
      },
    });
  }

  return null;
}
async function consoleIcon(request: Request, env: Bindings, url: URL): Promise<Response | null> {
  const path = url.pathname;
  const found = await asset(env, path, request.method);
  if (!found && isLocalDev(url)) return null;
  if (!found || (found.headers.get("content-type") ?? "").includes("text/html")) {
    return new Response("Not found", {
      status: 404,
      headers: {
        ...base,
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
  return withHeaders(found, { ...base, "cache-control": "public, max-age=86400" });
}
async function consoleAsset(request: Request, env: Bindings, url: URL): Promise<Response | null> {
  const path = url.pathname;
  const hashed = path.startsWith(`${CONSOLE_BASE}assets/`);
  const found = await asset(env, path, request.method);
  // A missing hashed file must not come back as some HTML fallback page.
  const res =
    found && hashed && (found.headers.get("content-type") ?? "").includes("text/html")
      ? null
      : found;
  // Local dev: the Worker's assets binding does not see public/, so let Vite serve the file.
  if (!res && isLocalDev(url)) return null;
  if (!res) {
    return new Response("Not found", {
      status: 404,
      headers: {
        ...base,
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
  return withHeaders(res, {
    ...base,
    "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
  });
}
/** Serve console assets and routes on the application host. */
export async function handleConsoleRequest(
  request: Request,
  env: Bindings,
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  const metadata = consoleMetadata(request, env, path);
  if (metadata) return metadata;
  if (isBrandFile(path)) return consoleIcon(request, env, url);
  if (path.startsWith(CONSOLE_BASE)) return consoleAsset(request, env, url);
  // Workers static assets may redirect /index.html to the folder path, so ask for the folder first.
  const index =
    (await asset(env, CONSOLE_BASE, request.method)) ??
    (await asset(env, `${CONSOLE_BASE}index.html`, request.method)) ??
    (isLocalDev(url) ? await devIndex(url) : null);
  if (!index || !(index.headers.get("content-type") ?? "").includes("text/html")) return null;
  return withHeaders(index, {
    ...base,
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-cache",
  });
}

export { consoleConfig } from "./console-config";

import { logFailure } from "../helpers/log-failure";
import { contentTypeFor } from "../helpers/mime";

export type Route = {
  workspaceId: string;
  driveId: string;
  siteId: string;
  mode: "spa" | "static";
  visibility: "public";
  status: "active";
};
export type PublicEnv = { ROUTES: KVNamespace; SITES: R2Bucket };
export const prefixOf = (r: Route): string => [r.workspaceId, r.driveId, r.siteId, ""].join("/");
const bytes = (s: string): number => new TextEncoder().encode(s).length;
export function validRoute(r: Route | null): r is Route {
  return (
    r?.status === "active" &&
    r.visibility === "public" &&
    ["spa", "static"].includes(r.mode) &&
    [r.workspaceId, r.driveId, r.siteId].every(
      (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v),
    )
  );
}
export function validPath(prefix: string, path: string): boolean {
  return (
    bytes(prefix + path) <= 1024 &&
    path === path.normalize("NFC") &&
    path.split("/").every((p) => p.length > 0 && !p.startsWith(".") && !/[\\%?#\p{Cc}]/u.test(p)) &&
    !/^api(?:\/|$)/i.test(path)
  );
}
function resolve(prefix: string, pathname: string): string | null {
  try {
    const parts = pathname.slice(1).split("/");
    if (!parts.at(-1)) parts[parts.length - 1] = "index.html";
    const segments = parts.map((part) => decodeURIComponent(part));
    if (segments.some((part) => part.includes("/"))) return null;
    const path = segments.join("/");
    return validPath(prefix, path) ? path : null;
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }
}
const hasBody = (object: R2Object): object is R2ObjectBody => "body" in object;
const fail = (status: number) =>
  new Response(null, {
    status,
    headers: { "cache-control": "no-store", ...(status === 405 ? { allow: "GET, HEAD" } : {}) },
  });
export async function serve(request: Request, env: PublicEnv): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return fail(405);
  const url = new URL(request.url);
  try {
    const r = await env.ROUTES.get<Route>(`host:${url.hostname}`, { type: "json" });
    if (!validRoute(r)) return fail(404);
    const prefix = prefixOf(r);
    let path = resolve(prefix, url.pathname);
    if (!path) return fail(404);
    const head = request.method === "HEAD";
    const read = (p: string) => (head ? env.SITES.head(prefix + p) : env.SITES.get(prefix + p));
    let obj = await read(path);
    const html =
      request.headers.get("sec-fetch-mode") === "navigate" ||
      /(?:^|,)[ ]*text\/html(?:[ ;,]|$)/i.test(request.headers.get("accept") ?? "");
    if (
      !obj &&
      html &&
      r.mode === "spa" &&
      !url.pathname.includes(".") &&
      !path.replace(/\/index\.html$/, "").includes(".") &&
      !/^assets(?:\/|$)/i.test(path) &&
      path !== "index.html"
    ) {
      path = "index.html";
      obj = await read(path);
    }
    if (!obj) return fail(404);
    const immutable =
      path.startsWith("assets/") &&
      obj.customMetadata?.immutable === "1" &&
      !/\.html?$/i.test(path);
    return new Response(hasBody(obj) ? obj.body : null, {
      headers: {
        "content-length": String(obj.size),
        "content-type": contentTypeFor(path),
        "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      },
    });
  } catch (error) {
    logFailure("hosting.serve_file")(error);
    return fail(503);
  }
}
export default { fetch: serve };

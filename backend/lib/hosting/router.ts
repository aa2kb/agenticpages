import { logFailure } from "../helpers/log-failure";
import { contentTypeFor } from "../helpers/mime";
import { prefixOf } from "./prefix-of";
import { validPath } from "./valid-path";
import { validRoute } from "./valid-route";

export type PublicEnv = { ROUTES: KVNamespace; SITES: R2Bucket };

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
const fail = (status: number): Response =>
  new Response(null, {
    status,
    headers: { "cache-control": "no-store", ...(status === 405 ? { allow: "GET, HEAD" } : {}) },
  });

function navigation(request: Request, path: string, url: URL): boolean {
  const html =
    request.headers.get("sec-fetch-mode") === "navigate" ||
    /(?:^|,)[ ]*text\/html(?:[ ;,]|$)/i.test(request.headers.get("accept") ?? "");

  return (
    html &&
    !url.pathname.includes(".") &&
    !path.replace(/\/index\.html$/, "").includes(".") &&
    !/^assets(?:\/|$)/i.test(path) &&
    path !== "index.html"
  );
}
function assetResponse(storedObject: R2Object, path: string): Response {
  const immutable =
    path.startsWith("assets/") &&
    storedObject.customMetadata?.immutable === "1" &&
    !/\.html?$/i.test(path);
  return new Response(hasBody(storedObject) ? storedObject.body : null, {
    headers: {
      "content-length": String(storedObject.size),
      "content-type": contentTypeFor(path),
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}
/** Resolve the public hostname and serve its published files. */
export async function serve(request: Request, env: PublicEnv): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return fail(405);
  const url = new URL(request.url);
  try {
    const route = await env.ROUTES.get(`host:${url.hostname}`, { type: "json" });
    if (!validRoute(route)) return fail(404);
    const prefix = prefixOf(route);
    let path = resolve(prefix, url.pathname);
    if (!path) return fail(404);
    const head = request.method === "HEAD";

    const readAsset = async (assetPath: string): Promise<R2Object | null> =>
      head ? env.SITES.head(prefix + assetPath) : env.SITES.get(prefix + assetPath);

    let storedObject = await readAsset(path);

    if (!storedObject && route.mode === "spa" && navigation(request, path, url)) {
      path = "index.html";
      storedObject = await readAsset(path);
    }
    if (!storedObject) return fail(404);

    return assetResponse(storedObject, path);
  } catch (error) {
    logFailure("hosting.serve_file")(error);
    return fail(503);
  }
}

const router = { fetch: serve };
export default router;
export { prefixOf } from "./prefix-of";

export { validPath } from "./valid-path";
export { validRoute, type Route } from "./valid-route";

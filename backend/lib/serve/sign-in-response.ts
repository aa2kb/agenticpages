import type { Site } from "../../db/schema";
import { randomSecret } from "../helpers/ids";
import type { Bindings } from "../types";
import { frameAncestors } from "./frame-ancestors";
import { BASE_HEADERS } from "./plain";
import { gatePage } from "./templates";

/** Render an email challenge for navigation and a JSON error for other requests. */

export function signInResponse(request: Request, env: Bindings, site: Site): Response {
  const wantsPage =
    request.method === "GET" && (request.headers.get("accept") ?? "").includes("text/html");
  if (!wantsPage) {
    return Response.json(
      {
        error: { code: "sign_in_required", message: "This page needs a verified email" },
      },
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

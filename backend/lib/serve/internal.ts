import type { Delivery } from "./delivery";
import { enter } from "./enter";
import { frameScript } from "./frame";
import { handleGate } from "./gate";
import { isSignedFilePath } from "./is-signed-file-path";
import { collect, tracker } from "./measure";
import { BASE_HEADERS, plain } from "./plain";
import { signedFile } from "./signed-file";

/** Dispatch built-in endpoints for the resolved site. */

export async function internal(delivery: Delivery): Promise<Response> {
  const { request, url, env, db, site } = delivery;
  const rest = url.pathname.slice("/__ap/".length);
  if (rest.startsWith("gate/")) {
    return handleGate(rest.slice("gate/".length), { env, db, request, site });
  }
  if (rest === "measure") return collect(request, env, { db, site });
  if (rest === "measure.js") {
    return new Response(tracker, {
      headers: {
        ...BASE_HEADERS,
        "content-type": "text/javascript",
        "cache-control": "public, max-age=300",
      },
    });
  }
  if (isSignedFilePath(url.pathname)) return signedFile(delivery);
  if (rest === "enter") return enter(delivery);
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

import type { Context } from "hono";

import { buildTextHeaders } from "../../agent/build-text-headers";
import type { AppEnv } from "../../types";

/** Makes a handler that answers with a text of this type. */
export function serveText(
  type: string,
  buildText: (c: Context<AppEnv>) => Promise<string> | string,
): (c: Context<AppEnv>) => Promise<Response> {
  return async (c) => new Response(await buildText(c), { headers: buildTextHeaders(type) });
}

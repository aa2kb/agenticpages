import { z } from "@hono/zod-openapi";

import { logFailure } from "../helpers/log-failure";
import { unavailable } from "./identity-unavailable";

const TIMEOUT_MS = 5000;
const absent = z.object({ errors: z.tuple([z.object({ code: z.literal("resource_not_found") })]) });
// Only a specific individual lookup can confirm absence. Never pass a provider
// response, a URL containing a subject, or an exception from fetch to the logs.

/** Fetch Clerk data without forwarding credentials on redirects or logging sensitive details. */

export async function readClerk(
  secret: string,
  path: string,
  mode: "user" | "collection" = "collection",
): Promise<unknown> {
  const individual = mode === "user";
  try {
    const res = await fetch(`https://api.clerk.com/v1/${path}`, {
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "manual",
    });
    // Workers handle manual redirects without following a Location with our secret.
    if (res.status !== 200 && !(individual && res.status === 404)) throw unavailable();

    const data: unknown = await res.json();
    if (res.status === 404 && absent.safeParse(data).success) return null;
    if (res.status === 200 && Boolean(data)) return data;
  } catch (error) {
    logFailure("clerk.read")(error);
  }
  throw unavailable();
}

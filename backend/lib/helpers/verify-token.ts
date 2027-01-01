import type { ZodType } from "zod";

import { fromBase64Url } from "./from-base64-url";
import { hmacKey } from "./hmac-key";
import { logUnlessMalformed } from "./log-unless-malformed";
/** The payload of a token signed with `signToken`, or null when the signature or shape is wrong or `exp` (ms) passed. */
export async function verifyToken<T extends { exp: number }>(
  secret: string,
  token: string,
  claims: ZodType<T>,
): Promise<T | null> {
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  try {
    const signed = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret),
      fromBase64Url(mac),
      new TextEncoder().encode(body),
    );
    if (!signed) return null;
    const payload = claims.safeParse(JSON.parse(new TextDecoder().decode(fromBase64Url(body))));
    return payload.success && payload.data.exp >= Date.now() ? payload.data : null;
  } catch (error) {
    return logUnlessMalformed("token.verify")(error);
  }
}

import { hmacKey } from "./hmac-key";
import { toBase64Url } from "./to-base64-url";
/** Signs a JSON payload: `base64url(payload).base64url(hmac)`. */
export async function signToken(secret: string, payload: Record<string, unknown>): Promise<string> {
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const mac = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret),
    new TextEncoder().encode(body),
  );
  return `${body}.${toBase64Url(new Uint8Array(mac))}`;
}

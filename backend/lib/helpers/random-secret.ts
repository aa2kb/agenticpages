import { toBase64Url } from "./to-base64-url";
/** Opaque random secret, base64url (session cookies, connect codes). */
export function randomSecret(bytes = 32): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

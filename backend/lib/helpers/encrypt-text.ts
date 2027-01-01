import { fromBase64Url, toBase64Url } from "./ids";
/** AES-256-GCM helper for short-lived secrets (device-flow keys). Key is 32 bytes, base64. */
export async function encryptText(secret: string, plain: string): Promise<string> {
  const raw = fromBase64Url(secret.trim());
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plain),
  );
  return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(data))}`;
}

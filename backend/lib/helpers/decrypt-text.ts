import { fromBase64Url } from "./from-base64-url";
/** Decode the versioned device-flow secret and authenticate it before returning text. */
export async function decryptText(secret: string, payload: string): Promise<string> {
  const [version, iv, data] = payload.split(".");
  if (version !== "v1" || !iv || !data) throw new Error("Unsupported encrypted value");
  const key = await crypto.subtle.importKey("raw", fromBase64Url(secret.trim()), "AES-GCM", false, [
    "decrypt",
  ]);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64Url(iv) },
    key,
    fromBase64Url(data),
  );
  return new TextDecoder().decode(plain);
}

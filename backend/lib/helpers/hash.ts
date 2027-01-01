import { fromBase64Url, toBase64Url } from "./ids";
import { logUnlessMalformed } from "./log-unless-malformed";

const hex = (buf: ArrayBuffer) =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

export async function sha256Hex(value: string | Uint8Array | ArrayBuffer): Promise<string> {
  const data = typeof value === "string" ? new TextEncoder().encode(value) : value;
  return hex(await crypto.subtle.digest("SHA-256", data as BufferSource));
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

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

/** The payload of a token signed with `signToken`, or null when the signature is wrong or `exp` (ms) passed. */
export async function verifyToken<T extends { exp?: number }>(
  secret: string,
  token: string,
): Promise<T | null> {
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  try {
    const signed = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret),
      fromBase64Url(mac) as BufferSource,
      new TextEncoder().encode(body),
    );
    if (!signed) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as T;
    if (typeof payload.exp === "number" && payload.exp < Date.now()) return null;
    return payload;
  } catch (error) {
    return logUnlessMalformed("token.verify")(error);
  }
}

export function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

/** AES-256-GCM helper for short-lived secrets (device-flow keys). Key is 32 bytes, base64. */
export async function encryptText(secret: string, plain: string): Promise<string> {
  const raw = fromBase64Url(secret.trim());
  const key = await crypto.subtle.importKey("raw", raw as BufferSource, "AES-GCM", false, [
    "encrypt",
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plain),
  );
  return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(data))}`;
}

export async function decryptText(secret: string, payload: string): Promise<string> {
  const [version, iv, data] = payload.split(".");
  if (version !== "v1" || !iv || !data) throw new Error("Unsupported encrypted value");
  const key = await crypto.subtle.importKey(
    "raw",
    fromBase64Url(secret.trim()) as BufferSource,
    "AES-GCM",
    false,
    ["decrypt"],
  );
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64Url(iv) as BufferSource },
    key,
    fromBase64Url(data) as BufferSource,
  );
  return new TextDecoder().decode(plain);
}

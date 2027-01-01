const hex = (buf: ArrayBuffer): string =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

/** Hash UTF-8 text or binary content and return a lowercase SHA-256 digest. */
export async function sha256Hex(value: string | BufferSource): Promise<string> {
  const data = typeof value === "string" ? new TextEncoder().encode(value) : value;
  return hex(await crypto.subtle.digest("SHA-256", data));
}
export { verifyToken } from "./verify-token";
export { signToken } from "./sign-token";
export { encryptText } from "./encrypt-text";
export { decryptText } from "./decrypt-text";
export { timingSafeEqual } from "./timing-safe-equal";

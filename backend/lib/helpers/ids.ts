const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

/** Random lower-case alphanumeric string. */
export function randomId(length = 16): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

export type IdPrefix =
  | "us"
  | "st"
  | "vr"
  | "fl"
  | "ak"
  | "ap"
  | "cc"
  | "ds"
  | "sh"
  | "va"
  | "gc"
  | "dm"
  | "ws"
  | "wm"
  | "fd"
  | "fm"
  | "cm"
  | "rc"
  | "ac";

export function newId(prefix: IdPrefix): string {
  return `${prefix}_${randomId(16)}`;
}

export function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replaceAll("-", "+").replaceAll("_", "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Opaque random secret, base64url (session cookies, connect codes). */
export function randomSecret(bytes = 32): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

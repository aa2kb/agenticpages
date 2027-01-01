/** Restore standard base64 padding and decode a URL token to bytes. */
export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(binary, (character) => character.codePointAt(0) ?? 0);
}

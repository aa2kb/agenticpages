const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

/** Random lower-case alphanumeric string. */
export function randomId(length = 16): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

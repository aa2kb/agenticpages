/** Compare every byte when the two UTF-8 encodings have equal length. */
export function timingSafeEqual(left: string, right: string): boolean {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  if (leftBytes.length !== rightBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < leftBytes.length; i++) diff |= (leftBytes[i] ?? 0) ^ (rightBytes[i] ?? 0);
  return diff === 0;
}

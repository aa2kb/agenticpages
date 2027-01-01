const UINT32_RANGE = 4_294_967_296;
const CODE_RANGE = 1_000_000;
const DIGITS = 6;
const LIMIT = UINT32_RANGE - (UINT32_RANGE % CODE_RANGE);

/** Draw a uniform six-digit code for page and reader verification. */
export function randomCode(): string {
  const buffer = new Uint32Array(1);
  let value: number;
  do {
    crypto.getRandomValues(buffer);
    value = buffer[0] ?? UINT32_RANGE;
  } while (value >= LIMIT);
  return String(value % CODE_RANGE).padStart(DIGITS, "0");
}

/** Fail at a missing fixture, before its identifier can enter a later request. */
export function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing expected test value");
  return value;
}

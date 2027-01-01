/** Return the string value of an option when one was provided. */
export function stringFlag(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

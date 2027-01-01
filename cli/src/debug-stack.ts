/** Read a debug stack without assuming a thrown value was an Error. */
export function debugStack(error: unknown): string {
  return error instanceof Error ? (error.stack ?? "") : "";
}

/** Fail a write that was expected to return a row before its result can be used. */

export function requireRow<T>(row: T | null | undefined): T {
  if (row == null) throw new Error("Expected a database row");
  return row;
}

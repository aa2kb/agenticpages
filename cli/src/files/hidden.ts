/** Same rule as the server's `isHiddenEntry`: dot entries (except `.well-known`) and macOS zip leftovers. */
export function isHiddenEntry(path: string): boolean {
  return (
    path.startsWith("__MACOSX/") ||
    path.split("/").some((s) => s.startsWith(".") && s !== ".well-known")
  );
}

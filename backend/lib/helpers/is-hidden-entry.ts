/** True for entries that should never be uploaded from a folder or zip. */
export function isHiddenEntry(path: string): boolean {
  return (
    path.startsWith("__MACOSX/") ||
    path.split("/").some((s) => s.startsWith(".") && s !== ".well-known")
  );
}

/** Collect the top-level entries in the repository file list. */
export function rootItems(files: string[]): string[] {
  return [...new Set(files.map((file) => file.replace(/\/.*/, "")))].toSorted();
}

/** The last part of a file path: the name of the file itself. */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** True for the address of a signed file, with or without one name after it. The name never chooses the file. */
export function isSignedFilePath(pathname: string): boolean {
  return /^\/__ap\/file(?:\/[^/]+)?$/.test(pathname);
}

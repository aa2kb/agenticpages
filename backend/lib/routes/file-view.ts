/** Return the public metadata of one stored file. */

export const fileView = (file: {
  path: string;
  size: number;
  contentType: string;
  hash: string;
}): { path: string; size: number; contentType: string; hash: string } => ({
  path: file.path,
  size: file.size,
  contentType: file.contentType,
  hash: file.hash,
});

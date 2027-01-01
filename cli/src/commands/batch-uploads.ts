import { MAX_FILES_PER_REQUEST, MAX_REQUEST_BYTES } from "../files";
/** Splits uploads into requests under the server's per-request limits. A lone .zip goes alone (the server unpacks it). */
export function batchUploads<T extends { name: string; size: number }>(uploads: T[]): T[][] {
  if (uploads.length === 1 && /\.zip$/i.test(uploads[0]?.name ?? "")) return [uploads];
  const batches: T[][] = [];
  let current: T[] = [];
  let size = 0;
  for (const upload of uploads) {
    if (
      current.length > 0 &&
      (current.length >= MAX_FILES_PER_REQUEST ||
        size + upload.size > MAX_REQUEST_BYTES - 1024 * 1024)
    ) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(upload);
    size += upload.size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

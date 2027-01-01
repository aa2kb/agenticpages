import { MAX_FILE_BYTES, tooLarge } from "./upload-limits";

/** Reject uploads that exceed the file size limit. */
export function assertFileSize(path: string, size: number): void {
  if (size > MAX_FILE_BYTES) {
    throw tooLarge(`${path} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`, "file_too_large");
  }
}

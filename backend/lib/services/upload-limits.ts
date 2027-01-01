import { HttpError } from "../helpers/errors";
import type { PlainBytes } from "../helpers/to-plain-bytes";

export const MAX_FILES_PER_REQUEST = 100;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** Memory in a Worker is 128 MB, so one request carries at most this much. Bigger sites upload file by file. */
export const MAX_REQUEST_BYTES = 64 * 1024 * 1024;
export const MAX_FILES_PER_VERSION = 5000;

export type Incoming = {
  path: string;
  bytes: PlainBytes;
  contentType?: string | undefined;
};
export type StoredFile = { path: string; size: number; contentType: string; hash: string };

/** Describe a rejected upload that exceeds a storage or request limit. */

export const tooLarge = (message: string, code: string): HttpError =>
  new HttpError(413, code, message);

import { unzipSync } from "fflate";

import { HttpError, badRequest } from "../helpers/errors";
import { isHiddenEntry, normalizePath } from "../helpers/paths";
import { toPlainBytes } from "../helpers/to-plain-bytes";
import { assertFileSize } from "./assert-file-size";
import { MAX_FILES_PER_REQUEST, MAX_REQUEST_BYTES, tooLarge } from "./upload-limits";
import type { Incoming } from "./upload-limits";

const ZIP_TYPE_SHIFT = 28;
/** The files inside a zip. Hidden entries and `__MACOSX/` are skipped; a single top folder is removed. */
export function extractZip(zip: Uint8Array): { files: Incoming[]; skipped: string[] } {
  const skipped: string[] = [];
  const seen = new Set<string>();
  let count = 0;
  let total = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zip, {
      filter: (info) => {
        if (info.attrs >>> ZIP_TYPE_SHIFT === 10) {
          throw badRequest("Archive links are not supported", "invalid_zip");
        }
        if (info.name.endsWith("/")) return false;
        const path = normalizePath(info.name).normalize("NFC");
        if (seen.has(path)) throw badRequest("Repeated archive entry", "invalid_zip");
        seen.add(path);
        if (isHiddenEntry(info.name)) {
          skipped.push(info.name);
          return false;
        }
        assertFileSize(info.name, info.originalSize);
        total += info.originalSize;
        if (++count > MAX_FILES_PER_REQUEST) {
          throw tooLarge(`A zip can hold up to ${MAX_FILES_PER_REQUEST} files`, "too_many_files");
        }
        if (total > MAX_REQUEST_BYTES) {
          throw tooLarge(
            `The zip unpacks to more than ${MAX_REQUEST_BYTES / 1024 / 1024} MB`,
            "upload_too_large",
          );
        }
        return true;
      },
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw badRequest("This zip file can't be read", "invalid_zip");
  }
  let list = Object.entries(entries).map(([name, bytes]) => ({
    path: normalizePath(name),
    bytes: toPlainBytes(bytes),
  }));
  const tops = new Set(list.map((f) => f.path.split("/")[0]));
  if (list.length > 0 && tops.size === 1 && list.every((f) => f.path.includes("/"))) {
    list = list.map((f) => ({ ...f, path: f.path.slice(f.path.indexOf("/") + 1) }));
  }
  return { files: list, skipped };
}

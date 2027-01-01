import { isRecord } from "../../helpers/is-record";
import { stopTool } from "./stop-tool";

/** A file to publish. */
type PublishFile = { readonly bytes: Uint8Array<ArrayBuffer>; readonly path: string };

const MEGABYTE = 1_048_576;
/** One request carries at most this much file content (matches MAX_REQUEST_BYTES in services/files.ts). */
const MAX_MEGABYTES = 64;
const TOO_LARGE = 413;

/** Files per `publish_site` call. A bigger site is published in several steps with `version`. */
export const PUBLISH_MAX_FILES = 100;

function decodeBase64(path: string, content: string): Uint8Array<ArrayBuffer> {
  try {
    return Uint8Array.from(atob(content), (character) => character.codePointAt(0) ?? 0);
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    return stopTool("invalid_request", `${path}: content is not valid base64`);
  }
}

function readFile(item: unknown): PublishFile {
  if (!isRecord(item) || typeof item.path !== "string" || typeof item.content !== "string") {
    return stopTool("invalid_request", "Each file needs a string `path` and a string `content`");
  }
  const { content, encoding, path } = item;
  if (encoding === "base64") return { bytes: decodeBase64(path, content), path };
  if (encoding !== undefined && encoding !== null && encoding !== "utf8") {
    return stopTool("invalid_request", `${path}: encoding must be "utf8" or "base64"`);
  }
  return { bytes: new TextEncoder().encode(content), path };
}

/** Reads the `files` argument of `publish_site`, and stops the tool when it is not valid. */
export function readPublishFiles(input: unknown): readonly PublishFile[] {
  if (!Array.isArray(input) || input.length === 0) {
    return stopTool(
      "invalid_request",
      "`files` must be a non-empty list of {path, content, encoding}",
    );
  }
  if (input.length > PUBLISH_MAX_FILES) {
    return stopTool(
      "too_many_files",
      `publish_site takes up to ${PUBLISH_MAX_FILES} files at a time. Pass \`version\` to add more files to the same version`,
    );
  }
  let total = 0;
  return input.map((item: unknown) => {
    const file = readFile(item);
    total += file.bytes.byteLength;
    if (total > MAX_MEGABYTES * MEGABYTE) {
      return stopTool(
        "upload_too_large",
        `Files add up to more than ${MAX_MEGABYTES} MB. Publish in smaller steps`,
        TOO_LARGE,
      );
    }
    return file;
  });
}

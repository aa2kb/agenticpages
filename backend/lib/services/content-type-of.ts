import { contentTypeFor } from "../helpers/mime";

/** Content type from the file name; a client hint only fills in names we don't know. */
export function contentTypeOf(path: string, hint?: string | null): string {
  const known = contentTypeFor(path);
  if (known !== "application/octet-stream") return known;
  const mediaType = hint?.split(";")[0]?.trim().toLowerCase();
  return mediaType && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mediaType) ? mediaType : known;
}

import { HttpError } from "./errors";
import type { PlainBytes } from "./to-plain-bytes";

const BYTES_PER_MB = 1_048_576;

/** The bytes of a request body. A body over the limit is refused with this error code. */
export async function readBodyBytes(
  request: Request,
  limit: number,
  code: string,
): Promise<PlainBytes> {
  const refusal = `The upload is larger than ${String(Math.floor(limit / BYTES_PER_MB))} MB`;
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > limit) throw new HttpError(413, code, refusal);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > limit) throw new HttpError(413, code, refusal);
  return bytes;
}

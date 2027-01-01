import type { FileRow } from "../../db/schema";
import { blobBody } from "./blob-body";
import type { Delivery } from "./delivery";
import { plain } from "./plain";

type Range = { start: number; end: number } | "invalid" | null;

function parseRange(header: string | null, size: number): Range {
  if (!header) return null;
  const rangeMatch = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!rangeMatch || (rangeMatch[1] === "" && rangeMatch[2] === "")) return null; // ignore forms we don't support (multi-range)
  let start: number;
  let end: number;
  if (rangeMatch[1] === "") {
    const suffixLength = Number(rangeMatch[2]);
    if (suffixLength === 0) return "invalid";
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(rangeMatch[1]);
    end = rangeMatch[2] === "" ? size - 1 : Math.min(Number(rangeMatch[2]), size - 1);
  }
  if (start >= size || start > end) return "invalid";
  return { start, end };
}

/** Read a complete file or a single requested byte range with matching response headers. */

export async function fileBytes(
  delivery: Delivery,
  file: FileRow,
  { status, headers }: { status: number; headers: Headers },
): Promise<Response> {
  const { request, env, site } = delivery;
  const range =
    status === 200 && request.headers.get("if-range") == null
      ? parseRange(request.headers.get("range"), file.size)
      : null;
  if (range === "invalid") {
    headers.set("content-range", `bytes */${file.size}`);
    return new Response(null, { status: 416, headers });
  }
  if (range) {
    headers.set("content-range", `bytes ${range.start}-${range.end}/${file.size}`);
    headers.set("content-length", String(range.end - range.start + 1));
    if (request.method === "HEAD") return new Response(null, { status: 206, headers });
    const storedObject = await env.SITES.get(`s/${site.id}/${file.hash}`, {
      range: { offset: range.start, length: range.end - range.start + 1 },
    });
    if (!storedObject) return plain(env, "server_error");
    return new Response(storedObject.body, { status: 206, headers });
  }
  headers.set("content-length", String(file.size));
  if (request.method === "HEAD") return new Response(null, { status, headers });
  const stream = await blobBody(delivery, file);
  if (!stream) return plain(env, "server_error");
  return new Response(stream, { status, headers });
}

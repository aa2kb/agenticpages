import type { FileRow, Version } from "../../db/schema";
import { signToken } from "../helpers/hash";
import type { Delivery } from "./delivery";
import { frameAncestors } from "./frame-ancestors";
import { BASE_HEADERS, plain } from "./plain";
import { presentationPage } from "./templates";

const FILE_TOKEN_MINUTES = 60;

const MINUTE = 60_000;
/** Sign a short-lived file URL for an embedded presentation. */

export async function presentation(
  { env, site, url }: Delivery,
  version: Version,
  file: FileRow,
): Promise<Response> {
  const signingKey = env.TOKEN_ENCRYPTION_KEY;
  if (!signingKey) return plain(env, "server_error");

  const token = await signToken(signingKey, {
    t: "file",
    sid: site.id,
    v: version.version,
    p: file.path,
    exp: Date.now() + FILE_TOKEN_MINUTES * MINUTE,
  });
  const fileUrl = `${url.origin}/__ap/file?token=${token}`;
  const html = presentationPage({
    title: site.name,
    embedUrl: `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(fileUrl)}`,
    downloadUrl: fileUrl,
  });
  return new Response(html, {
    headers: {
      ...BASE_HEADERS,
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; frame-src https://view.officeapps.live.com; ${frameAncestors(env)}`,
    },
  });
}

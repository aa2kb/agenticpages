import { publishReplies } from "../replies/publish";
import type { Ctx } from "../types";
import { collect } from "./collect";
import type { Hashed } from "./collect";
import { findSite } from "./find-site";
import type { Site } from "./find-site";

export type DryRunResult = {
  dryRun: true;
  /** The site that would get the new version, or null when publish would create one. */
  site: { id: string; name: string; url: string } | null;
  createSite: { name: string; subdomain: string | null } | null;
  /** The version the files were compared with (the live one, else the newest), or null. */
  comparedWith: number | null;
  files: number;
  bytes: number;
  /** Files whose bytes the site does not have in the compared version: at most this many are uploaded. */
  upload: number;
  uploadBytes: number;
  unchanged: number;
  defaultPage: string | null;
  activate: boolean;
  skipped: number;
  ignored: string[];
  /** False when no API key was found: only the local checks ran. */
  checkedWithServer: boolean;
  paths: {
    path: string;
    size: number;
    sha256: string;
    status: "new" | "changed" | "unchanged";
  }[];
};
function fileStatus(file: Hashed, known: Map<string, string>): "new" | "changed" | "unchanged" {
  if (known.get(file.path) === file.sha256) return "unchanged";
  return known.has(file.path) ? "changed" : "new";
}
async function priorManifest(
  ctx: Ctx,
  site: Site | null,
): Promise<{ known: Map<string, string>; comparedWith: number | null }> {
  const known = new Map<string, string>();
  if (!site) return { known, comparedWith: null };
  const listed = await ctx.api.request("GET", `/api/sites/${site.id}/versions`, {
    check: publishReplies.versions,
  });
  let comparedWith = listed.activeVersion;
  if (comparedWith === null || comparedWith <= 0) {
    comparedWith = null;
    for (const entry of listed.versions) {
      if (entry.version > (comparedWith ?? 0)) comparedWith = entry.version;
    }
  }
  if (comparedWith !== null) {
    const res = await ctx.api.request(
      "GET",
      `/api/sites/${site.id}/versions/${comparedWith}/files`,
      { check: publishReplies.files },
    );
    for (const file of res.files) known.set(file.path, file.hash);
  }
  return { known, comparedWith };
}
/** `publish --dry-run`: what publish would do, from local files and read-only API calls. */
export async function dryRun(ctx: Ctx): Promise<DryRunResult> {
  const local = await collect(ctx);
  const checkedWithServer = ctx.api.hasKey;
  const found = checkedWithServer ? await findSite(ctx, local.root) : null;
  if (!checkedWithServer) ctx.out.info("Not signed in: checked the files only, not the site.");
  const site = found?.site ?? null;
  const { known, comparedWith } = await priorManifest(ctx, site);
  const hashes = new Set(known.values());
  const paths = local.files.map((file) => ({
    path: file.path,
    size: file.size,
    sha256: file.sha256,
    status: fileStatus(file, known),
  }));
  const toUpload = local.files.filter((f) => !hashes.has(f.sha256));
  return {
    dryRun: true,
    site: site ? { id: site.id, name: site.name, url: site.url } : null,
    createSite: found && !site ? { name: found.name, subdomain: found.subdomain } : null,
    comparedWith,
    files: local.files.length,
    bytes: local.files.reduce((n, f) => n + f.size, 0),
    upload: toUpload.length,
    uploadBytes: toUpload.reduce((n, f) => n + f.size, 0),
    unchanged: paths.filter((p) => p.status === "unchanged").length,
    defaultPage: local.defaultPage,
    activate: ctx.bool("activate") !== false,
    skipped: local.skipped,
    ignored: local.ignored,
    checkedWithServer,
    paths,
  };
}

import { collect } from "./publishing/collect";
import type { Hashed } from "./publishing/collect";
import { createTarget } from "./publishing/create-target";
import { finalizeVersion } from "./publishing/finalize-version";
import { findSite } from "./publishing/find-site";
import { uploadMissing } from "./publishing/upload-missing";
import type { Result } from "./replies/check";
import { publishReplies } from "./replies/publish";
import { CliError } from "./types";
import type { Ctx } from "./types";

type Version = Result<typeof publishReplies.version>["version"];
export type PublishResult = {
  site: { id: string; name: string; url: string };
  created: boolean;
  version: Version;
  files: number;
  uploaded: number;
  reused: number;
  skipped: number;
  ignored: number;
  bytes: number;
  activated: boolean;
  url: string;
};

async function missingFiles(ctx: Ctx, base: string, files: Hashed[]): Promise<Hashed[]> {
  const manifest = await ctx.api.request("POST", `${base}/manifest`, {
    check: publishReplies.manifest,
    json: { files: files.map((f) => ({ path: f.path, sha256: f.sha256, size: f.size })) },
  });
  const byPath = new Map(files.map((f) => [f.path, f]));
  return manifest.missing.map((m) => byPath.get(m.path)).filter((f): f is Hashed => Boolean(f));
}
function addRetryHint(error: unknown, siteId: string, versionNumber: number | null): void {
  if (error instanceof CliError) {
    const where = `Site ${siteId}${versionNumber === null ? "" : `, version ${versionNumber} (not live)`}.`;
    error.hint = [
      error.hint,
      where,
      `Run the same command with \`--site ${siteId}\` to try again; files already stored are not uploaded twice.`,
    ]
      .filter(Boolean)
      .join(" ");
  }
}

/**
 * Publishes a folder as a new version. Safe to run again after a failure: the server keeps every file it received
 * (by SHA-256), so a rerun uploads only what is still missing.
 */
export async function publish(ctx: Ctx): Promise<PublishResult> {
  const local = await collect(ctx);
  const found = await findSite(ctx, local.root);
  const created = found.site === null;
  const site = found.site ?? (await createTarget(ctx, found));
  if (created) {
    ctx.out.info(`Created site ${site.name} (${site.id}) at ${site.url}`);
  }

  // Everything below can fail half way. Say which site and version were left behind.
  let versionNumber: number | null = null;
  try {
    // Empty start: the new version is exactly the folder, not the folder plus the old files.
    const made = await ctx.api.request("POST", `/api/sites/${site.id}/versions`, {
      check: publishReplies.version,
      query: { empty: true },
    });
    versionNumber = made.version.version;
    const base = `/api/sites/${site.id}/versions/${versionNumber}`;

    const missing = await missingFiles(ctx, base, local.files);
    await uploadMissing(ctx, base, { missing, fileCount: local.files.length });
    const activated = await finalizeVersion(ctx, site.id, versionNumber);
    const listed = await ctx.api.request("GET", `/api/sites/${site.id}/versions`, {
      check: publishReplies.result,
    });
    const version = listed.versions.find((v) => v.version === versionNumber) ?? made.version;
    return {
      site: { id: site.id, name: site.name, url: site.url },
      created,
      version,
      files: local.files.length,
      uploaded: missing.length,
      reused: local.files.length - missing.length,
      skipped: local.skipped,
      ignored: local.ignored.length,
      bytes: local.files.reduce((n, f) => n + f.size, 0),
      activated,
      url: site.url,
    };
  } catch (error) {
    ctx.out.progressDone();
    addRetryHint(error, site.id, versionNumber);
    throw error;
  }
}

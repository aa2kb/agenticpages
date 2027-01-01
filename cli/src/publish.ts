import { readFile, stat } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";

import { errorFromResponse, resolveSite } from "./client";
import {
  IGNORE_FILE,
  MAX_FILES_PER_REQUEST,
  MAX_FILES_PER_VERSION,
  MAX_FILE_BYTES,
  detectDefaultPage,
  pool,
  sha256File,
  walk,
} from "./files";
import type { LocalFile } from "./files";
import { bytes } from "./output";
import { CliError, UsageError } from "./types";
import type { Ctx } from "./types";

type Version = {
  id: string;
  version: number;
  defaultPage: string | null;
  fileCount: number;
  totalSize: number;
  active: boolean;
};
type Site = {
  id: string;
  name: string;
  subdomain: string;
  host: string;
  url: string;
  activeVersion: number | null;
};
type Hashed = LocalFile & { sha256: string };

/** A name publish may turn into a new site: the subdomain rule, never an id (st_...). */
const NEW_SITE_NAME = /^(?!st_)[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/;
const CONCURRENCY = 6;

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

type Collected = {
  root: string;
  files: Hashed[];
  skipped: number;
  ignored: string[];
  defaultPage: string | null;
};

/** Walks, checks limits and hashes the folder. Nothing leaves the machine. */
async function collect(ctx: Ctx): Promise<Collected> {
  const target = resolve(ctx.io.cwd, ctx.arg("dir"));
  const info = await stat(target).catch(() => null);
  if (!info) throw new UsageError(`${ctx.arg("dir")} does not exist`);
  const root = info.isDirectory() ? target : dirname(target);
  const found = info.isDirectory()
    ? await walk(root)
    : {
        files: [{ path: basename(target), abs: target, size: info.size }],
        skipped: 0,
        ignored: [],
        ignoreFile: false,
      };
  if (found.ignoreFile) {
    ctx.out.info(
      `Using ${IGNORE_FILE}: ${found.ignored.length} entr${found.ignored.length === 1 ? "y" : "ies"} left out.`,
    );
  }
  if (found.files.length === 0) {
    throw new CliError(`There are no files to publish in ${ctx.arg("dir")}`, {
      code: "no_files",
      hint: `Hidden files, node_modules, .git and entries in ${IGNORE_FILE} are skipped.`,
    });
  }
  if (found.files.length > MAX_FILES_PER_VERSION) {
    throw new CliError(
      `A version holds up to ${MAX_FILES_PER_VERSION} files; ${ctx.arg("dir")} has ${found.files.length}`,
      {
        code: "too_many_files",
        status: 413,
        exit: 1,
        hint: `Leave files out with ${IGNORE_FILE}.`,
      },
    );
  }
  const tooBig = found.files.filter((f) => f.size > MAX_FILE_BYTES);
  if (tooBig.length > 0) {
    throw new CliError(
      `Files over ${MAX_FILE_BYTES / 1024 / 1024} MB can't be hosted: ${tooBig
        .slice(0, 3)
        .map((f) => f.path)
        .join(", ")}`,
      { code: "file_too_large", status: 413, exit: 1, hint: `Leave them out with ${IGNORE_FILE}.` },
    );
  }
  const paths = found.files.map((f) => f.path);
  const wanted = ctx.str("default-page");
  if (wanted !== undefined && !paths.includes(wanted)) {
    throw new UsageError(`--default-page ${wanted} is not one of the files being published`);
  }

  ctx.out.info(`Hashing ${found.files.length} file${found.files.length === 1 ? "" : "s"} ...`);
  const files: Hashed[] = Array.from({ length: found.files.length });
  let done = 0;
  await pool(found.files, 8, async (f, i) => {
    files[i] = { ...f, sha256: await sha256File(f.abs) };
    ctx.out.progress(`Hashing ${++done}/${found.files.length} files`);
  });
  ctx.out.progressDone();
  return {
    root,
    files,
    skipped: found.skipped,
    ignored: found.ignored,
    defaultPage: wanted ?? detectDefaultPage(paths),
  };
}

/** The site named by --site, or null with the name and address publish would create it with. Changes nothing. */
async function findSite(
  ctx: Ctx,
  root: string,
): Promise<{ site: Site | null; name: string; subdomain: string | null }> {
  const siteRef = ctx.str("site");
  if (siteRef && ctx.has("subdomain")) {
    throw new UsageError(
      "Use either --site or --subdomain",
      "--site <name> updates that site, or creates it at <name> when you have no site of that name.",
    );
  }
  if (siteRef) {
    try {
      const id = await resolveSite(ctx.api, siteRef);
      return {
        site: (await ctx.api.request<{ site: Site }>("GET", `/api/sites/${id}`)).site,
        name: siteRef,
        subdomain: siteRef,
      };
    } catch (error) {
      // Only a plain name can become a new site; an id (st_...) or an address must already exist.
      if (!(
        error instanceof CliError &&
        error.code === "not_found" &&
        NEW_SITE_NAME.test(siteRef)
      )) {
        throw error;
      }
    }
  }
  const name = (ctx.str("name") ?? siteRef ?? basename(root)).trim() || "site";
  const subdomain = siteRef ?? ctx.str("subdomain") ?? null;
  // An explicit --name or --subdomain that already names one of your sites updates it, so the same command
  // can be run again. The folder name alone never picks an existing site: two "dist" folders must not collide.
  const explicit = siteRef ? undefined : (ctx.str("subdomain") ?? ctx.str("name"))?.trim();
  if (explicit) {
    const id = await resolveSite(ctx.api, explicit).catch((error) => {
      if (error instanceof CliError && error.code === "not_found") return null;
      throw error;
    });
    if (id) {
      return {
        site: (await ctx.api.request<{ site: Site }>("GET", `/api/sites/${id}`)).site,
        name,
        subdomain,
      };
    }
  }
  return { site: null, name, subdomain };
}

/** `publish --dry-run`: what publish would do, from local files and read-only API calls. */
export async function dryRun(ctx: Ctx): Promise<DryRunResult> {
  const c = await collect(ctx);
  const checkedWithServer = ctx.api.hasKey;
  let found: Awaited<ReturnType<typeof findSite>> | null = null;
  let comparedWith: number | null = null;
  const known = new Map<string, string>();
  if (checkedWithServer) {
    found = await findSite(ctx, c.root);
    if (found.site) {
      const listed = await ctx.api.request<{ versions: Version[]; activeVersion: number | null }>(
        "GET",
        `/api/sites/${found.site.id}/versions`,
      );
      const published = listed.versions.filter((v) => v.version > 0);
      comparedWith =
        listed.activeVersion && listed.activeVersion > 0
          ? listed.activeVersion
          : (published.sort((a, b) => b.version - a.version)[0]?.version ?? null);
      if (comparedWith !== null) {
        const res = await ctx.api.request<{ files: { path: string; hash: string }[] }>(
          "GET",
          `/api/sites/${found.site.id}/versions/${comparedWith}/files`,
        );
        for (const f of res.files) known.set(f.path, f.hash);
      }
    }
  } else ctx.out.info("Not signed in: checked the files only, not the site.");
  const hashes = new Set(known.values());
  const paths = c.files.map((f) => ({
    path: f.path,
    size: f.size,
    sha256: f.sha256,
    status:
      known.get(f.path) === f.sha256
        ? ("unchanged" as const)
        : known.has(f.path)
          ? ("changed" as const)
          : ("new" as const),
  }));
  const toUpload = c.files.filter((f) => !hashes.has(f.sha256));
  const site = found?.site ?? null;
  return {
    dryRun: true,
    site: site ? { id: site.id, name: site.name, url: site.url } : null,
    createSite: found && !site ? { name: found.name, subdomain: found.subdomain } : null,
    comparedWith,
    files: c.files.length,
    bytes: c.files.reduce((n, f) => n + f.size, 0),
    upload: toUpload.length,
    uploadBytes: toUpload.reduce((n, f) => n + f.size, 0),
    unchanged: paths.filter((p) => p.status === "unchanged").length,
    defaultPage: c.defaultPage,
    activate: ctx.bool("activate") !== false,
    skipped: c.skipped,
    ignored: c.ignored,
    checkedWithServer,
    paths,
  };
}

/**
 * Publishes a folder as a new version. Safe to run again after a failure: the server keeps every file it received
 * (by SHA-256), so a rerun uploads only what is still missing.
 */
export async function publish(ctx: Ctx): Promise<PublishResult> {
  const c = await collect(ctx);
  const found = await findSite(ctx, c.root);
  let site = found.site;
  let created = false;
  if (!site) {
    try {
      site = (
        await ctx.api.request<{ site: Site }>("POST", "/api/sites", {
          json: {
            name: found.name,
            ...(found.subdomain ? { subdomain: found.subdomain } : {}),
            accessLevel: ctx.str("access"),
            folderId: ctx.str("folder"),
            kind: ctx.str("kind"),
            source: ctx.str("source") ?? "cli",
            workspaceId: ctx.str("workspace"),
          },
        })
      ).site;
    } catch (error) {
      if (error instanceof CliError && error.code === "name_taken") {
        throw new CliError(error.message, {
          code: error.code,
          status: error.status,
          hint: "That address belongs to another site. To update a site of yours, pass its id or address with --site. To make a new one, pick another name.",
        });
      }
      throw error;
    }
    created = true;
    ctx.out.info(`Created site ${site.name} (${site.id}) at ${site.url}`);
  }

  // Everything below can fail half way. Say which site and version were left behind.
  let versionNumber: number | null = null;
  try {
    // Empty start: the new version is exactly the folder, not the folder plus the old files.
    const made = await ctx.api.request<{ version: Version }>(
      "POST",
      `/api/sites/${site.id}/versions`,
      { query: { empty: true } },
    );
    versionNumber = made.version.version;
    const base = `/api/sites/${site.id}/versions/${versionNumber}`;

    const manifest = await ctx.api.request<{
      registered: string[];
      missing: { path: string; sha256: string; size: number }[];
    }>("POST", `${base}/manifest`, {
      json: { files: c.files.map((f) => ({ path: f.path, sha256: f.sha256, size: f.size })) },
    });
    const byPath = new Map(c.files.map((f) => [f.path, f]));
    const missing = manifest.missing
      .map((m) => byPath.get(m.path))
      .filter((f): f is Hashed => Boolean(f));

    if (missing.length > 0) {
      const total = missing.reduce((n, f) => n + f.size, 0);
      ctx.out.info(`Uploading ${missing.length} of ${c.files.length} files (${bytes(total)}) ...`);
      const links = new Map<string, string>();
      for (let i = 0; i < missing.length; i += MAX_FILES_PER_REQUEST) {
        const chunk = missing.slice(i, i + MAX_FILES_PER_REQUEST);
        // Asking for links twice is harmless, so this POST may be retried.
        const signed = await ctx.api.request<{ urls: { path: string; url: string }[] }>(
          "POST",
          `${base}/presign`,
          { json: { files: chunk.map((f) => ({ path: f.path })) }, idempotent: true },
        );
        for (const u of signed.urls) links.set(u.path, u.url);
      }
      let done = 0;
      let sent = 0;
      const failures: CliError[] = [];
      await pool(missing, CONCURRENCY, async (file) => {
        try {
          const url = links.get(file.path);
          if (!url) throw new CliError("The server gave no upload link", { code: "no_upload_url" });
          // Only send the signed link. The client retries this PUT independently.
          const res = await ctx.api.external(url, {
            method: "PUT",
            headers: { "x-content-sha256": file.sha256 },
            body: await readFile(file.abs),
          });
          if (!res.ok) throw await errorFromResponse(res);
          await res.arrayBuffer().catch(() => null);
          sent += file.size;
        } catch (error) {
          // Keep this worker available for the next file. Never activate an incomplete draft.
          const message = error instanceof Error ? error.message : "Upload interrupted";
          failures.push(
            new CliError(`Uploading ${file.path} failed: ${message}`, {
              code: error instanceof CliError ? error.code : "upload_failed",
              status: error instanceof CliError ? error.status : null,
              hint: error instanceof CliError ? error.hint : null,
              exit: 1,
            }),
          );
        }
        ctx.out.progress(
          `Uploading ${++done}/${missing.length} files, ${bytes(sent)} of ${bytes(total)}`,
        );
      });
      if (failures.length > 0) {
        const first = failures[0]!;
        const messages = failures.slice(0, 5).map((e) => e.message);
        if (failures.length > 5) messages.push(`${failures.length - 5} more files failed.`);
        first.message = messages.join("\n");
        throw first;
      }
      ctx.out.progressDone();
    }

    const defaultPage = ctx.str("default-page");
    if (defaultPage) {
      await ctx.api.request("PUT", `${base}/default-page`, { json: { defaultPage } });
    }

    let activated = false;
    if (ctx.bool("activate") !== false) {
      await ctx.api.request("PUT", `/api/sites/${site.id}/active-version`, {
        json: { version: versionNumber },
      });
      activated = true;
    }
    const listed = await ctx.api.request<{ versions: Version[] }>(
      "GET",
      `/api/sites/${site.id}/versions`,
    );
    const version = listed.versions.find((v) => v.version === versionNumber) ?? made.version;
    return {
      site: { id: site.id, name: site.name, url: site.url },
      created,
      version,
      files: c.files.length,
      uploaded: missing.length,
      reused: c.files.length - missing.length,
      skipped: c.skipped,
      ignored: c.ignored.length,
      bytes: c.files.reduce((n, f) => n + f.size, 0),
      activated,
      url: site.url,
    };
  } catch (error) {
    ctx.out.progressDone();
    if (error instanceof CliError) {
      const where = `Site ${site.id}${versionNumber === null ? "" : `, version ${versionNumber} (not live)`}.`;
      error.hint = [
        error.hint,
        where,
        `Run the same command with \`--site ${site.id}\` to try again; files already stored are not uploaded twice.`,
      ]
        .filter(Boolean)
        .join(" ");
    }
    throw error;
  }
}

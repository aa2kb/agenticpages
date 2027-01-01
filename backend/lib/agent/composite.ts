/**
 * Hand-written MCP tools that do several API calls in a row. Every step goes through the same in-process API
 * as a REST call, so keys, permissions, limits and errors do not differ.
 */
import { ToolFailure } from "./mcp";
import type { ApiCall, ApiResult, Tool } from "./tools";

/** One request carries at most this many bytes of file content (matches MAX_REQUEST_BYTES in services/files.ts). */
export const PUBLISH_MAX_BYTES = 64 * 1024 * 1024;
/** Files per `publish_site` call. A bigger site is published in several steps with `version`. */
export const PUBLISH_MAX_FILES = 100;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** Runs a call and throws the API's own answer when it fails. */
async function ok(call: ApiCall, req: Parameters<ApiCall>[0]): Promise<unknown> {
  const res = await call(req);
  if (res.status >= 400) throw new ToolFailure(res);
  return res.data;
}

const fail = (code: string, message: string, status = 400): never => {
  throw new ToolFailure({ status, data: { error: { code, message } } });
};

const siteOf = (data: unknown): Obj =>
  isObj(data) && isObj(data.site) ? data.site : isObj(data) ? data : {};

/** A site id is used as it is; a name or subdomain is looked up in the caller's own sites. */
async function resolveSite(call: ApiCall, ref: string): Promise<Obj | null> {
  if (ref.startsWith("st_")) {
    return siteOf(await ok(call, { method: "GET", path: `/api/sites/${encodeURIComponent(ref)}` }));
  }
  const wanted = ref.trim().toLowerCase();
  for (let page = 1; page <= 20; page++) {
    const data = await ok(call, { method: "GET", path: "/api/sites", query: { page, limit: 100 } });
    const sites = isObj(data) && Array.isArray(data.sites) ? data.sites.filter(isObj) : [];
    const hit = sites.find(
      (s) => str(s.subdomain)?.toLowerCase() === wanted || str(s.name)?.toLowerCase() === wanted,
    );
    if (hit) return hit;
    const pages = isObj(data) && isObj(data.page) ? Number(data.page.pages ?? 1) : 1;
    if (page >= pages) break;
  }
  return null;
}

async function needSite(call: ApiCall, ref: unknown): Promise<Obj> {
  if (typeof ref !== "string" || !ref.trim()) {
    return fail(
      "invalid_request",
      "`site` is required: a site id (st_...), its address label or its name",
    );
  }
  const site = await resolveSite(call, ref);
  if (!site || !str(site.id)) {
    return fail(
      "not_found",
      `No site "${ref}" found for this key. Use list_sites to see your sites`,
      404,
    );
  }
  return site;
}

const versionNumber = (data: unknown): number | null => {
  const v = isObj(data) && "version" in data ? data.version : data;
  if (typeof v === "number") return v;
  if (isObj(v) && typeof v.version === "number") return v.version;
  return null;
};

const versionList = (data: unknown): Obj[] =>
  isObj(data) && Array.isArray(data.versions)
    ? data.versions.filter(isObj)
    : Array.isArray(data)
      ? data.filter(isObj)
      : [];

const SITE_PROP = {
  type: "string",
  description:
    "The site: its id (st_...), its public ID (the first path segment on the workspace host) or its name.",
};

type FileArg = { path: string; content: string; encoding: "utf8" | "base64" };

function decodeFile({ path, content, encoding }: FileArg): Uint8Array {
  if ((encoding ?? "utf8") === "utf8") return new TextEncoder().encode(content);
  if (encoding !== "base64") {
    return fail("invalid_request", `${path}: encoding must be "utf8" or "base64"`);
  }
  try {
    return Uint8Array.from(atob(content), (ch) => ch.charCodeAt(0));
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    return fail("invalid_request", `${path}: content is not valid base64`);
  }
}

function parseFiles(raw: unknown): { path: string; bytes: Uint8Array }[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return fail("invalid_request", "`files` must be a non-empty list of {path, content, encoding}");
  }
  if (raw.length > PUBLISH_MAX_FILES) {
    return fail(
      "too_many_files",
      `publish_site takes up to ${PUBLISH_MAX_FILES} files at a time. Pass \`version\` to add more files to the same version`,
    );
  }
  const out: { path: string; bytes: Uint8Array }[] = [];
  let total = 0;
  for (const item of raw) {
    if (!isObj(item) || typeof item.path !== "string" || typeof item.content !== "string") {
      return fail("invalid_request", "Each file needs a string `path` and a string `content`");
    }
    const f = item as unknown as FileArg;
    const bytes = decodeFile(f);
    total += bytes.byteLength;
    if (total > PUBLISH_MAX_BYTES) {
      return fail(
        "upload_too_large",
        `Files add up to more than ${PUBLISH_MAX_BYTES / 1024 / 1024} MB. Publish in smaller steps`,
        413,
      );
    }
    out.push({ path: f.path, bytes });
  }
  return out;
}

const encodePath = (p: string) => p.split("/").map(encodeURIComponent).join("/");

const publishSite: Tool = {
  name: "publish_site",
  description:
    "Publish files as a website. Creates the site when it does not exist, makes a new version with exactly these files, and makes it live. " +
    "Returns the live URL. Use it for a whole site; for single changes use the other tools.",
  inputSchema: {
    type: "object",
    properties: {
      site: {
        ...SITE_PROP,
        description:
          "Site id (st_...), address label or name. A name that does not exist yet is created (see `create`).",
      },
      files: {
        type: "array",
        minItems: 1,
        maxItems: PUBLISH_MAX_FILES,
        description: "The site's files. Paths are relative, like `index.html` or `css/site.css`.",
        items: {
          type: "object",
          properties: {
            path: { type: "string" },
            content: {
              type: "string",
              description: "The file content as text, or base64 for binary files.",
            },
            encoding: { type: "string", enum: ["utf8", "base64"], description: "Default utf8." },
          },
          required: ["path", "content"],
        },
      },
      description: {
        type: "string",
        description: "Short description, used only when the site is created.",
      },
      create: {
        type: "boolean",
        description: "Create the site when it does not exist. Default true.",
      },
      activate: { type: "boolean", description: "Make the new version live. Default true." },
      defaultPage: {
        type: "string",
        description: "The file shown at the site root. Default: index.html or the first page.",
      },
      version: {
        type: "integer",
        minimum: 0,
        description:
          "Add the files to this existing version instead of making a new one. Use it to publish a big site in several calls.",
      },
    },
    required: ["site", "files"],
  },
  annotations: { title: "Publish a site", destructiveHint: false, idempotentHint: false },
  async run(args, call) {
    const files = parseFiles(args.files);
    const ref = args.site;
    if (typeof ref !== "string" || !ref.trim()) {
      return fail("invalid_request", "`site` is required");
    }
    let site = await resolveSite(call, ref).catch((error: unknown) => {
      if (!ref.startsWith("st_") && error instanceof ToolFailure && error.result.status === 404) {
        return null;
      }
      throw error;
    });
    let created = false;
    if (!site) {
      if (ref.startsWith("st_")) {
        return fail("not_found", `No site "${ref}" found for this key`, 404);
      }
      if (args.create === false) {
        return fail(
          "not_found",
          `No site "${ref}" found for this key and \`create\` is false`,
          404,
        );
      }
      const body: Obj = { name: ref.trim(), subdomain: ref.trim().toLowerCase() };
      if (typeof args.description === "string") body.description = args.description;
      site = siteOf(await ok(call, { method: "POST", path: "/api/sites", json: body }));
      created = true;
    }
    const id = str(site.id)!;
    const base = `/api/sites/${encodeURIComponent(id)}`;

    let n: number;
    if (typeof args.version === "number") {
      n = args.version;
    } else {
      const v = versionNumber(
        await ok(call, { method: "POST", path: `${base}/versions`, query: { empty: "true" } }),
      );
      if (v === null) return fail("internal_error", "The API did not return a version number", 502);
      n = v;
    }

    for (const f of files) {
      await ok(call, {
        method: "PUT",
        path: `${base}/versions/${n}/files/${encodePath(f.path)}`,
        body: f.bytes as unknown as BodyInit,
        headers: { "content-type": "application/octet-stream" },
      });
    }
    if (typeof args.defaultPage === "string") {
      await ok(call, {
        method: "PUT",
        path: `${base}/versions/${n}/default-page`,
        json: { defaultPage: args.defaultPage },
      });
    }

    const activate = args.activate !== false;
    let live = false;
    if (activate) {
      await ok(call, { method: "PUT", path: `${base}/active-version`, json: { version: n } });
      live = true;
    }
    const fresh = siteOf(await ok(call, { method: "GET", path: base }));
    return {
      status: 200,
      data: {
        site: {
          id,
          name: fresh.name ?? site.name,
          url: fresh.url ?? site.url,
          host: fresh.host ?? site.host,
        },
        created,
        version: n,
        files: files.length,
        active: live,
        url: fresh.url ?? site.url ?? null,
      },
    };
  },
};

const listSites: Tool = {
  name: "list_sites",
  description: "List your sites with their address, URL, who can view them and the live version.",
  inputSchema: {
    type: "object",
    properties: {
      page: { type: "integer", minimum: 1 },
      limit: { type: "integer", minimum: 1, maximum: 100 },
    },
  },
  annotations: { title: "List sites", readOnlyHint: true },
  run: async (args, call) => {
    const query: Record<string, unknown> = {};
    if (args.page !== undefined) query.page = args.page;
    if (args.limit !== undefined) query.limit = args.limit;
    return call({ method: "GET", path: "/api/sites", query });
  },
};

const getSite: Tool = {
  name: "get_site",
  description: "Get one site and its versions.",
  inputSchema: { type: "object", properties: { site: SITE_PROP }, required: ["site"] },
  annotations: { title: "Get a site", readOnlyHint: true },
  async run(args, call) {
    const site = await needSite(call, args.site);
    const id = encodeURIComponent(str(site.id)!);
    const full = siteOf(await ok(call, { method: "GET", path: `/api/sites/${id}` }));
    const versions = versionList(
      await ok(call, { method: "GET", path: `/api/sites/${id}/versions` }),
    );
    return { status: 200, data: { site: full, versions } };
  },
};

const rollbackSite: Tool = {
  name: "rollback_site",
  description:
    "Make an older version live again. Without `version` it goes back to the version before the live one.",
  inputSchema: {
    type: "object",
    properties: {
      site: SITE_PROP,
      version: { type: "integer", minimum: 0, description: "The version number to make live." },
    },
    required: ["site"],
  },
  annotations: { title: "Roll back a site", destructiveHint: false, idempotentHint: true },
  async run(args, call) {
    const site = await needSite(call, args.site);
    const id = encodeURIComponent(str(site.id)!);
    let target = typeof args.version === "number" ? args.version : null;
    if (target === null) {
      const list = versionList(
        await ok(call, { method: "GET", path: `/api/sites/${id}/versions` }),
      );
      const active = list.find((v) => v.active === true)?.version ?? site.activeVersion;
      const older = list
        .map((v) => v.version)
        .filter(
          (v): v is number => typeof v === "number" && (typeof active !== "number" || v < active),
        )
        .sort((a, b) => b - a);
      if (older.length === 0) {
        return fail("no_older_version", "There is no older version to go back to", 409);
      }
      target = older[0]!;
    }
    await ok(call, {
      method: "PUT",
      path: `/api/sites/${id}/active-version`,
      json: { version: target },
    });
    return {
      status: 200,
      data: { site: { id: site.id, url: site.url ?? null }, activeVersion: target },
    };
  },
};

const setSiteAccess: Tool = {
  name: "set_site_access",
  description:
    "Choose who can view a site: public (anyone), gated (anyone who verifies their email with a code) or private (only listed emails). " +
    "Changing the level signs current viewers out. Pass `emails` to allow people on a private site.",
  inputSchema: {
    type: "object",
    properties: {
      site: SITE_PROP,
      accessLevel: { type: "string", enum: ["public", "gated", "private"] },
      emails: {
        type: "array",
        items: { type: "string" },
        description: "Emails to add to the site's private list.",
      },
    },
    required: ["site", "accessLevel"],
  },
  annotations: { title: "Set site access", destructiveHint: false, idempotentHint: true },
  async run(args, call) {
    const site = await needSite(call, args.site);
    const id = encodeURIComponent(str(site.id)!);
    const updated = siteOf(
      await ok(call, {
        method: "PATCH",
        path: `/api/sites/${id}/access`,
        json: { accessLevel: args.accessLevel },
      }),
    );
    const added: string[] = [];
    if (Array.isArray(args.emails)) {
      for (const email of args.emails) {
        if (typeof email !== "string") continue;
        await ok(call, { method: "POST", path: `/api/sites/${id}/shares`, json: { email } });
        added.push(email);
      }
    }
    return { status: 200, data: { site: updated, shared: added } };
  },
};

const addDomain: Tool = {
  name: "add_domain",
  description:
    "Add an address to a site. Give `name` for an extra address on the platform domain, or `fqdn` for a customer domain like www.example.com. " +
    "A customer domain returns the DNS records to create. It goes live once the user adds them; there is no approval step.",
  inputSchema: {
    type: "object",
    properties: {
      site: SITE_PROP,
      name: { type: "string", description: "A name on the platform domain, for example `docs`." },
      domain: {
        type: "string",
        description: "With `name`: which platform domain to use. Default: the main one.",
      },
      fqdn: {
        type: "string",
        description: "A full customer hostname, for example `www.example.com`.",
      },
    },
    required: ["site"],
  },
  annotations: { title: "Add a domain", destructiveHint: false },
  async run(args, call) {
    const hasName = typeof args.name === "string" && args.name.length > 0;
    const hasFqdn = typeof args.fqdn === "string" && args.fqdn.length > 0;
    if (hasName === hasFqdn) return fail("invalid_request", "Give exactly one of `name` or `fqdn`");
    const site = await needSite(call, args.site);
    const id = encodeURIComponent(str(site.id)!);
    const json: Obj = hasFqdn ? { fqdn: args.fqdn } : { name: args.name };
    if (!hasFqdn && typeof args.domain === "string") json.domain = args.domain;
    return call({ method: "POST", path: `/api/sites/${id}/domains`, json });
  },
};

/** The hand-written tools. They win over a generated tool of the same name. */
export const COMPOSITE_TOOLS: Tool[] = [
  publishSite,
  listSites,
  getSite,
  rollbackSite,
  setSiteAccess,
  addDomain,
];

export type { ApiResult };

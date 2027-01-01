import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, desc, eq } from "drizzle-orm";

import { files, versions } from "../../db/schema";
import { transaction } from "../helpers/db";
import { conflict, notFound } from "../helpers/errors";
import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { requireRow } from "../helpers/require-row";
import { OptionalPageQuery, PageMetaSchema, pageOf } from "../helpers/schemas";
import { publishBuild } from "../hosting/publish";
import { requireSiteAccess } from "../services/sites";
import { VersionSchema, versionView } from "../services/siteviews";
import { createVersion, getVersion } from "../services/versions";
import type { AppEnv } from "../types";

const siteParam = z.object({ id: idParam("id") });
const versionParam = siteParam.extend({
  version: z.coerce
    .number()
    .int()
    .min(0)
    .openapi({ param: { name: "version", in: "path" }, example: 1 }),
});

const create = defineOp({
  method: "post",
  path: "/api/sites/{id}/versions",
  operationId: "createVersion",
  summary: "Create a new version",
  description:
    "Starts with the files and default page of the newest version, so you only upload what changed. Pass `empty=true` to start with nothing. The new version is not live until you activate it.",
  tags: ["Versions"],
  access: "user",
  cli: "versions create",
  cliExample: "agenticpages versions create st_a1b2c3d4e5f6g7h8 --empty",
  request: {
    params: siteParam,
    query: z.object({
      baseVersion: z.coerce
        .number()
        .int()
        .min(0)
        .optional()
        .openapi({ description: "Copy this live revision for a file edit." }),
      empty: z.enum(["true", "false"]).optional().openapi({ description: "Start with no files." }),
    }),
  },
  responses: { 201: jsonResponse(z.object({ version: VersionSchema }), "Created") },
});

const list = defineOp({
  method: "get",
  path: "/api/sites/{id}/versions",
  operationId: "listVersions",
  summary: "List versions, newest first",
  tags: ["Versions"],
  access: "user",
  cli: "versions list",
  cliExample: "agenticpages versions list st_a1b2c3d4e5f6g7h8",
  request: { params: siteParam, query: OptionalPageQuery },
  responses: {
    200: jsonResponse(
      z.object({
        versions: z.array(VersionSchema),
        activeVersion: z.number().int().nullable(),
        page: PageMetaSchema,
      }),
    ),
  },
});

const activate = defineOp({
  method: "put",
  path: "/api/sites/{id}/active-version",
  operationId: "setActiveVersion",
  summary: "Make a version live",
  description:
    "Also the way to roll back: activate an older version. The CLI's `versions rollback` activates the version before the live one.",
  tags: ["Versions"],
  access: "user",
  cli: "versions activate",
  cliExample: "agenticpages versions activate st_a1b2c3d4e5f6g7h8 3",
  request: {
    params: siteParam,
    body: jsonBody(
      z.object({
        expectedActive: z
          .number()
          .int()
          .min(0)
          .optional()
          .openapi({ description: "Reject edits if the live site changed." }),
        version: z.number().int().min(0).openapi({ example: 3 }),
      }),
    ),
  },
  responses: {
    200: jsonResponse(z.object({ activeVersion: z.number().int(), version: VersionSchema })),
  },
});

const defaultPage = defineOp({
  method: "put",
  path: "/api/sites/{id}/versions/{version}/default-page",
  operationId: "setDefaultPage",
  summary: "Choose the page shown at the site's root",
  description: "The file must exist in that version.",
  tags: ["Versions"],
  access: "user",
  cli: "versions default-page",
  cliExample: "agenticpages versions default-page st_a1b2c3d4e5f6g7h8 3 about.html",
  request: {
    params: versionParam,
    body: jsonBody(
      z.object({ defaultPage: z.string().min(1).max(1024).openapi({ example: "index.html" }) }),
    ),
  },
  responses: { 200: jsonResponse(z.object({ version: VersionSchema })) },
});

function registerActivation(api: OpenAPIHono<AppEnv>): void {
  api.openapi(activate, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id);
    const { version, expectedActive } = c.req.valid("json");
    if (expectedActive !== undefined && expectedActive !== site.activeVersion) {
      throw conflict("Site changed. Refresh before publishing.");
    }
    const build = await getVersion(c.get("db"), site.id, version);
    const published = await publishBuild(c.env, {
      site,
      version: build,
      userId: c.get("user").id,
      expectedActive,
    });
    if (!published) {
      await transaction(c.env.DB, async (client) => {
        const result = await client.query(
          "UPDATE sites SET active_version=$1, updated_at=$2 WHERE id=$3 AND ($4::integer IS NULL OR active_version=$4)",
          [version, Date.now(), site.id, expectedActive ?? null],
        );
        if (result.rowCount === null || result.rowCount === 0) {
          throw conflict("Site changed. Refresh before publishing.");
        }
        await client.query("UPDATE versions SET draft_base=NULL WHERE id=$1", [build.id]);
      });
    }
    return c.json({ activeVersion: version, version: versionView(build, version) }, 200);
  });

  api.openapi(defaultPage, async (c) => {
    const { id, version } = c.req.valid("param");
    const site = await requireSiteAccess(c, id);
    const build = await getVersion(c.get("db"), site.id, version);
    const path = c.req.valid("json").defaultPage.replace(/^\/+/, "");
    const [file] = await c
      .get("db")
      .select({ id: files.id })
      .from(files)
      .where(and(eq(files.versionId, build.id), eq(files.path, path)))
      .limit(1);
    if (!file) throw notFound(`${path} isn't in version ${version}`);
    const [row] = await c
      .get("db")
      .update(versions)
      .set({ defaultPage: path })
      .where(eq(versions.id, build.id))
      .returning();
    return c.json({ version: versionView(requireRow(row), site.activeVersion) }, 200);
  });
}

/** Register version creation, listing, activation and default-page selection. */

export function registerVersions(api: OpenAPIHono<AppEnv>): void {
  api.openapi(create, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id);
    const { empty, baseVersion } = c.req.valid("query");
    if (baseVersion !== undefined && site.activeVersion !== baseVersion) {
      throw conflict("Site changed. Refresh before editing.");
    }

    const created = await createVersion(c.get("db"), site, {
      createdBy: c.get("user").id,
      empty: empty === "true",
      baseVersion,
    });
    return c.json({ version: versionView(created, site.activeVersion) }, 201);
  });

  api.openapi(list, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id);
    const rows = await c
      .get("db")
      .select()
      .from(versions)
      .where(eq(versions.siteId, site.id))
      .orderBy(desc(versions.version));
    const { items, page } = pageOf(rows, c.req.valid("query"));
    return c.json(
      {
        versions: items.map((v) => versionView(v, site.activeVersion)),
        activeVersion: site.activeVersion,
        page,
      },
      200,
    );
  });

  registerActivation(api);
}

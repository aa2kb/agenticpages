import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, sql } from "drizzle-orm";
import type { Context } from "hono";

import { domains, files, versions } from "../../db/schema";
import type { Site, Version, Domain } from "../../db/schema";
import { getSite } from "../contracts/site-settings";
import type { Db } from "../helpers/db";
import { notFound } from "../helpers/errors";
import { hasVerifiedCertificate } from "../services/domains";
import { inheritedFrom } from "../services/inherited-from";
import type { InheritedFrom } from "../services/inherited-from";
import type { AccessCtx } from "../services/permissions";
import { requirePage } from "../services/sites";
import { siteView } from "../services/siteviews";
import { workspaceAddress } from "../services/subdomains";
import type { AppEnv } from "../types";

async function activeDetails(
  c: Context<AppEnv>,
  site: Site,
): Promise<{ version: Version; custom: Domain | null; hasHomePage: number } | undefined> {
  // Keep this on the detail read. Match the live version only, including the
  // index.html fallback used by serveContent. Never expose a file listing.
  const [live] =
    site.activeVersion === null
      ? []
      : await c
          .get("db")
          .select({
            version: versions,
            custom: domains,
            hasHomePage: sql<number>`exists (select 1 from ${files} where ${files.versionId} = ${versions.id}
          and ${files.path} in (${versions.defaultPage}, 'index.html'))`,
          })
          .from(versions)
          .leftJoin(
            domains,
            and(
              eq(domains.siteId, versions.siteId),
              eq(domains.type, "custom"),
              eq(domains.deletedByUser, false),
              eq(domains.approvalStatus, "approved"),
              eq(domains.dnsStatus, "active"),
            ),
          )
          .where(and(eq(versions.siteId, site.id), eq(versions.version, site.activeVersion)))
          .limit(1);

  return live;
}
function chooseAddress(
  c: Context<AppEnv>,
  custom: Domain | null | undefined,
  { nested, url }: { nested: ReturnType<typeof workspaceAddress>; url: string },
): string | null {
  if (c.env.WORKSPACE_VIEWER === "1") return nested.workspaceSiteUrl;
  if (custom && hasVerifiedCertificate(custom)) return `https://${custom.hostname}`;
  return nested.workspaceSiteReady ? nested.workspaceSiteUrl : url;
}
async function sharedThrough(
  db: Db,
  access: AccessCtx,
  folderId: string | null,
): Promise<InheritedFrom | null> {
  const found = await inheritedFrom(db, access, [folderId]);
  return found.get(folderId ?? "") ?? null;
}
function hasActiveFiles(version: Version | undefined): boolean {
  return (version?.fileCount ?? 0) > 0;
}
/** Register site details, including home page availability and the active address. */
export function registerSiteDetails(api: OpenAPIHono<AppEnv>): void {
  api.openapi(getSite, async (c) => {
    const id = c.req.valid("param").id;
    // Fixed paths are registered first. Other non-site paths keep the endpoint 404.
    if (!id.startsWith("st_")) throw notFound("No such endpoint");
    const { site, workspace, role, access } = await requirePage(c, id, "view");
    const [live, inherited] = await Promise.all([
      activeDetails(c, site),
      sharedThrough(c.get("db"), access, site.folderId),
    ]);
    const view = siteView(c.env, site, {
      currentVersion: live?.version ?? null,
      workspace: workspace?.workspaceSubdomain,
    });
    const custom = live?.custom;
    const nested = workspaceAddress(c.env, site, workspace);
    const address = chooseAddress(c, custom, { nested, url: view.url });
    const activeDomainUrl = hasActiveFiles(live?.version) && !site.archivedAt ? address : null;
    return c.json(
      {
        site: {
          ...view,
          ...nested,
          role,
          inheritedFrom: inherited,
          activeDomainUrl,
          hasHomePage: Boolean(live?.hasHomePage),
        },
      },
      200,
    );
  });
}

/** Public shapes of sites and versions (OpenAPI schemas and the functions that build them). */
import { z } from "@hono/zod-openapi";

import type { Site, Version } from "../../db/schema";
import { notFound } from "../helpers/errors";
import type { Bindings } from "../types";
import { siteUrl } from "./sites";
import { workspaceViewerUrl } from "./subdomains";

export const AccessLevelSchema = z
  .enum(["public", "gated", "private", "workspace", "domain"])
  .openapi("AccessLevel", {
    description:
      "public: anyone with the link. gated: anyone who verifies an email. private: invited people, folder members, the owner and workspace administrators. Administrators have read-only access to other Personal Drives. workspace: every workspace member. domain: everyone with a verified email at the workspace's domain.",
  });
export const PageKindSchema = z
  .enum(["page", "presentation", "website", "app"])
  .openapi("PageKind", { description: "page: a single HTML page. app: a mini app." });

export const VersionSchema = z
  .object({
    id: z.string().openapi({ example: "vr_a1b2c3d4e5f6g7h8" }),
    siteId: z.string().openapi({ example: "st_a1b2c3d4e5f6g7h8" }),
    version: z.number().int().openapi({
      example: 3,
      description: "Version number. 0 is the empty version every site starts with.",
    }),
    defaultPage: z
      .string()
      .nullable()
      .openapi({ example: "index.html", description: "File served at `/`." }),
    fileCount: z.number().int(),
    totalSize: z.number().int().openapi({ description: "Bytes" }),
    active: z.boolean().openapi({ description: "True when this is the version visitors see." }),
    createdBy: z.string(),
    createdAt: z.iso.datetime(),
  })
  .openapi("Version");

export const SiteSchema = z
  .object({
    id: z.string().openapi({ example: "st_a1b2c3d4e5f6g7h8" }),
    ownerId: z.string(),
    name: z.string().openapi({ example: "My portfolio" }),
    description: z.string().nullable(),
    subdomain: z.string().openapi({ example: "my-portfolio" }),
    siteSubdomain: z.string().optional(),
    workspaceSubdomain: z.string().nullable().optional(),
    workspaceSiteUrl: z.url().nullable().optional().openapi({
      description: "Workspace viewer address. Use activeDomainUrl to open a published page.",
    }),
    workspaceSiteReady: z
      .boolean()
      .optional()
      .openapi({ description: "Verified workspace HTTPS coverage." }),
    subdomainChangeAllowedAt: z.iso.datetime().nullable().optional(),
    host: z.string().openapi({ example: "acme.agenticpages.dev" }),
    url: z.url().openapi({ example: "https://acme.agenticpages.dev/my-portfolio" }),
    status: z.enum(["active", "deleted"]),
    accessLevel: AccessLevelSchema,
    headerEnabled: z.boolean(),
    role: z
      .enum(["view", "comment", "edit", "manage"])
      .optional()
      .openapi({ description: "Your effective role on a site detail read." }),
    commentsEnabled: z.boolean(),
    audienceRole: z.enum(["view", "comment"]).openapi({
      description:
        "What the page's audience may do (everyone but invited people, who have their own role).",
    }),
    commentVisibility: z
      .enum(["all", "own"])
      .nullable()
      .openapi({ description: "Null follows the workspace setting." }),
    workspaceId: z.string().nullable(),
    folderId: z.string().nullable(),
    kind: PageKindSchema,
    source: z.string().nullable().openapi({
      example: "claude",
      description: "Where the page was made (claude, chatgpt, html, cli...).",
    }),
    activeDomainUrl: z.url().nullable().optional().openapi({
      description:
        "Browser address on GET /sites/{id}. The workspace viewer URL on hosted deployments. Null for empty or archived sites.",
    }),
    hasHomePage: z.boolean().optional().openapi({
      description:
        "On GET /sites/{id}, the live version contains its selected default file or a root index.html.",
    }),
    viewerUrl: z.url().openapi({
      example: "https://acme.agenticpages.dev/my-portfolio",
      description: "Opens the page in the viewer with comments.",
    }),
    archivedAt: z.iso.datetime().nullable(),
    activeVersion: z.number().int().nullable(),
    analyticsEnabled: z.boolean(),
    sandbox: z
      .boolean()
      .openapi({ description: "Serve the site's pages with a sandboxed Content-Security-Policy." }),
    headEnabled: z.boolean(),
    bodyEnabled: z.boolean(),
    analytics: z.object({
      visitors: z.number().int().nullable(),
      pageviews: z.number().int().nullable(),
      sessions: z.number().int().nullable(),
      avgSessionDuration: z.string().nullable(),
      bounceRate: z.string().nullable(),
      syncedAt: z.iso.datetime().nullable(),
    }),
    currentVersion: VersionSchema.nullable()
      .optional()
      .openapi({ description: "The active version (only on single-site responses)." }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("Site");

/** Serialize a version with its activation state. */
export const versionView = (
  version: Version,
  activeVersion: number | null,
): {
  id: string;
  siteId: string;
  version: number;
  defaultPage: string | null;
  fileCount: number;
  totalSize: number;
  active: boolean;
  createdBy: string;
  createdAt: string;
} => ({
  id: version.id,
  siteId: version.siteId,
  version: version.version,
  defaultPage: version.defaultPage,
  fileCount: version.fileCount,
  totalSize: version.totalSize,
  active: version.version === activeVersion,
  createdBy: version.createdBy,
  createdAt: version.createdAt.toISOString(),
});

/** Construct the viewer link for a site and workspace. */
export function viewerUrl(
  env: Pick<Bindings, "BASE_DOMAIN" | "WORKSPACE_VIEWER">,
  site: Pick<Site, "subdomain">,
  workspace?: string | null,
): string {
  if (env.WORKSPACE_VIEWER !== "1") return siteUrl(env, site);
  const url = workspaceViewerUrl(env, site.subdomain, workspace);
  if (!url) throw notFound("No such page");
  return url;
}

/** Serialize site settings, addresses and version details. */
export function siteView(
  env: Pick<Bindings, "BASE_DOMAIN" | "WORKSPACE_VIEWER">,
  site: Site,
  currentVersion?: Version | null,
  workspace?: string | null,
) {
  const url = viewerUrl(env, site, workspace);
  return {
    id: site.id,
    ownerId: site.ownerId,
    name: site.name,
    description: site.description,
    subdomain: site.subdomain,
    host: new URL(url).hostname,
    url,
    status: site.status,
    accessLevel: site.accessLevel,
    headerEnabled: site.headerEnabled,
    commentsEnabled: site.commentsEnabled,
    audienceRole: site.audienceRole,
    commentVisibility: site.commentVisibility,
    workspaceId: site.workspaceId,
    folderId: site.folderId,
    kind: site.kind,
    source: site.source,
    viewerUrl: url,
    archivedAt: site.archivedAt?.toISOString() ?? null,
    activeVersion: site.activeVersion,
    analyticsEnabled: site.analyticsEnabled,
    sandbox: site.sandbox,
    headEnabled: site.headEnabled,
    bodyEnabled: site.bodyEnabled,
    analytics: {
      visitors: site.analyticsVisitors,
      pageviews: site.analyticsPageviews,
      sessions: site.analyticsSessions,
      avgSessionDuration: site.analyticsAvgSessionDuration,
      bounceRate: site.analyticsBounceRate,
      syncedAt: site.analyticsSyncedAt?.toISOString() ?? null,
    },
    ...(currentVersion === undefined
      ? {}
      : {
          currentVersion: currentVersion ? versionView(currentVersion, site.activeVersion) : null,
        }),
    createdAt: site.createdAt.toISOString(),
    updatedAt: site.updatedAt.toISOString(),
  };
}

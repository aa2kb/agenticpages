import { eq } from "drizzle-orm";
import type { Context } from "hono";

import { users } from "../../db/schema";
import type { Site, Workspace } from "../../db/schema";
import type { PageView } from "../contracts/viewer";
import { notFound } from "../helpers/errors";
import { usesSource } from "../serve/viewer-shell";
import { atLeast, pageRole } from "../services/permissions";
import type { PageRole } from "../services/permissions";
import { siteUrl } from "../services/sites";
import { viewerUrl } from "../services/siteviews";
import { workspaceViewerUrl } from "../services/subdomains";
import { visibleCommentCounts } from "../services/visible-comment-counts";
import { displayName } from "../services/workspaces";
import type { AppEnv } from "../types";
import { commentVisibilityFor } from "./comment-visibility";
import { emailFor } from "./email-for";
import type { Reader } from "./email-for";
import { frameAddress } from "./frame-address";
import type { Identity } from "./identify";
import { whoOf } from "./who-of";
import { workspaceOf } from "./workspace-of";

function viewerHeader(site: Site, ws: Workspace | null): PageView["header"] {
  if (!ws) {
    return {
      workspaceName: null,
      showName: true,
      label: null,
      notice: null,
      enabled: site.headerEnabled,
      logo: null,
      background: null,
      text: null,
      accent: null,
    };
  }
  return {
    workspaceName: ws.name,
    showName: ws.headerShowName,
    label: ws.headerLabel,
    notice: ws.headerNotice,
    enabled: site.headerEnabled,
    logo: ws.headerLogo,
    background: ws.headerBackground,
    text: ws.headerText,
    accent: ws.headerAccent,
  };
}
function readerAccess(role: PageRole, who: Identity): PageView["access"] {
  if (atLeast(role, "view")) return "allow";
  return who.kind === "anonymous" ? "sign_in" : "forbidden";
}
function viewerPath(path: string): string {
  return path.startsWith("/") && !path.startsWith("//") ? path : "/";
}
async function openThreads(
  c: Context<AppEnv>,
  site: Site,
  { who, role }: { who: Identity; role: PageRole },
): Promise<number> {
  if (!atLeast(role, "view")) return 0;
  const editors = atLeast(role, "edit") ? [site.id] : [];
  const invited = whoOf(who).inviteRole !== undefined;
  const reader = { editors, email: who.email, invited };
  const counts = await visibleCommentCounts(c.env.DB, reader, { ids: [site.id] });
  return counts(site.id).openThreads;
}
type PageOwner = NonNullable<PageView["page"]>["owner"];

function pageOwner(viewer: Reader, owner: typeof users.$inferSelect | undefined): PageOwner {
  return { name: displayName(owner), email: owner ? emailFor(viewer, owner.email) : "" };
}

function viewerPage(
  c: Context<AppEnv>,
  site: Site,
  { root, ws, owner }: { root: string | null; ws: Workspace | null; owner: PageOwner },
): PageView["page"] {
  return {
    id: site.id,
    name: site.name,
    subdomain: site.subdomain,
    kind: site.kind,
    url: root ?? siteUrl(c.env, site),
    viewerUrl: viewerUrl(c.env, site, ws?.workspaceSubdomain),
    owner,
    updatedAt: site.updatedAt.toISOString(),
    version: site.activeVersion,
  };
}
function commentsEnabled(site: Site, ws: Workspace | null): boolean {
  return site.commentsEnabled && (ws?.commentsEnabled ?? true);
}
/** Assemble the page frame and viewer controls for this identity. */

export async function viewFor(
  c: Context<AppEnv>,
  site: Site,
  { who, path, proof }: { who: Identity; path: string; proof: string | undefined },
): Promise<PageView & { ws: Workspace | null }> {
  const db = c.get("db");
  const ws = await workspaceOf(db, site);
  const root = workspaceViewerUrl(c.env, site.subdomain, ws?.workspaceSubdomain);
  if (c.env.WORKSPACE_VIEWER === "1" && !root) throw notFound("No such page");
  const role: PageRole = await pageRole(db, site, { ...whoOf(who), loadedWorkspace: ws });
  const allowed = atLeast(role, "view");

  const access = readerAccess(role, who);
  const frameUrl = allowed
    ? await frameAddress(c, site, { who, root, to: viewerPath(path), proof })
    : null;
  const enabled = commentsEnabled(site, ws);
  const [[owner], count] = await Promise.all([
    allowed ? db.select().from(users).where(eq(users.id, site.ownerId)).limit(1) : [],
    openThreads(c, site, { who, role }),
  ]);
  return {
    access,
    role,
    me: { kind: who.kind, email: who.email, name: who.name },

    page: allowed
      ? viewerPage(c, site, { root, ws, owner: pageOwner({ who, role }, owner) })
      : null,
    ...(usesSource(c.env, site.subdomain) ? { domainViewer: true } : {}),
    frameUrl,

    header: viewerHeader(site, ws),
    comments: {
      enabled,
      visibility: commentVisibilityFor(site, ws),
      canComment: enabled && who.kind !== "anonymous" && atLeast(role, "comment"),
      canSeeInternal: atLeast(role, "edit"),
      count,
    },
    ws,
  };
}

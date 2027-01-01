import { and, eq, sql } from "drizzle-orm";
import type { Context } from "hono";

import { siteShares, workspaceMembers, workspaces } from "../../db/schema";
import type { Site, Workspace } from "../../db/schema";
import type { delivery } from "../contracts/share-links";
import { MAX_SHARES_PER_SITE } from "../contracts/share-links";
import type { Db } from "../helpers/db";
import { conflict, forbidden } from "../helpers/errors";
import { newId } from "../helpers/ids";
import type { z } from "../helpers/openapi";
import { sendPageLink } from "../services/page-invites";
import { emailDomain } from "../services/permissions";
import { visibleMember, logActivity } from "../services/workspaces";
import type { AppEnv } from "../types";
import { toShare } from "./share-view";

type ShareRequest = {
  email: string;
  role: "view" | "comment";
  delivery: "resend" | "notify" | "silent";
};
type Tracking = "off" | "basic" | "detailed";
async function requireInternalAddress(db: Db, ws: Workspace, email: string): Promise<void> {
  const [member] = await db
    .select({ id: workspaceMembers.id })
    .from(workspaceMembers)
    .where(
      and(
        visibleMember,
        eq(workspaceMembers.workspaceId, ws.id),
        eq(workspaceMembers.email, email),
        eq(workspaceMembers.status, "active"),
      ),
    )
    .limit(1);
  const sameDomain = ws.domainVerifiedAt && ws.domain === emailDomain(email);
  if (!member && !sameDomain) {
    throw forbidden(
      `Client access is off in this workspace: only members${ws.domainVerifiedAt ? ` and @${ws.domain} addresses` : ""} can be invited`,
    );
  }
}
async function invitationPolicy(db: Db, site: Site, email: string): Promise<Tracking> {
  let tracking: "off" | "basic" | "detailed" = "off";
  if (site.workspaceId) {
    const [ws] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, site.workspaceId))
      .limit(1);
    if (!ws) throw forbidden();
    if (ws.analyticsEnabled && site.analyticsEnabled) {
      tracking = ws.detailedAnalytics ? "detailed" : "basic";
    }
    if (!ws.clientAccess) {
      await requireInternalAddress(db, ws, email);
    }
  }

  return tracking;
}
async function reserveShare(
  c: Context<AppEnv>,
  site: Site,
  { email, role, delivery }: ShareRequest,
): Promise<typeof siteShares.$inferSelect> {
  const db = c.get("db");
  const user = c.get("user");

  // Serialize invitations for the same site so concurrent managers respect the cap.
  const id = newId("sh");
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM sites WHERE id=${site.id} FOR UPDATE`);
    await tx.execute(sql`insert into site_shares (id,site_id,email,role,invited_by,created_at)
      select ${id},${site.id},${email},${role},${user.email},${Date.now()}
      where (select count(*) from site_shares where site_id=${site.id}) < ${MAX_SHARES_PER_SITE}
      on conflict(site_id,email) do nothing`);
  });
  const [row] = await db
    .select()
    .from(siteShares)
    .where(and(eq(siteShares.siteId, site.id), eq(siteShares.email, email)));
  if (!row) {
    throw conflict(
      `A site can be shared with up to ${MAX_SHARES_PER_SITE} emails`,
      "too_many_shares",
    );
  }
  if (row.id !== id && delivery !== "resend") {
    throw conflict(`${email} already has access`, "already_shared");
  }
  if (row.id === id) {
    await logActivity(db, site.workspaceId, {
      actorEmail: user.email,
      action: `invited ${email} to a page (${role})`,
      targetType: "page",
      targetId: site.id,
      targetName: site.name,
    });
  }

  return row;
}
/** Save the share before sending an optional invitation and report delivery separately. */

export async function invite(
  c: Context<AppEnv>,
  site: Site,
  request: ShareRequest,
): Promise<{
  email: string;
  status: z.infer<typeof delivery>;
  share: ReturnType<typeof toShare>;
  reason: string | null;
}> {
  const { email } = request;
  const tracking = await invitationPolicy(c.get("db"), site, email);
  const row = await reserveShare(c, site, request);
  let status: z.infer<typeof delivery> = "skipped";
  if (request.delivery !== "silent") {
    status = (await sendPageLink(c, site, { share: row, tracking })) ? "sent" : "failed";
  }
  return {
    email,
    status,
    share: toShare(row),
    reason: status === "failed" ? "Access saved. Email could not be sent. Try again later." : null,
  };
}

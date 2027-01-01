import { and, desc, eq, gt, inArray, isNull, lt, or } from "drizzle-orm";

import { pageVisits, readers, users, workspaceMembers } from "../../db/schema";
import type { Site } from "../../db/schema";
import type { Db } from "../helpers/db";
import { visibleMember, displayName } from "../services/workspaces";

type ReaderInfo = { names: Map<string, string | null>; team: Set<string> };
async function readerInfo(db: Db, site: Site, emails: string[]): Promise<ReaderInfo> {
  const [guests, accounts, members] = await Promise.all([
    db
      .select({ email: readers.email, name: readers.name })
      .from(readers)
      .where(inArray(readers.email, emails)),
    db
      .select({ email: users.email, firstName: users.firstName, lastName: users.lastName })
      .from(users)
      .where(and(isNull(users.deletedAt), inArray(users.email, emails))),
    site.workspaceId
      ? db
          .select({ email: workspaceMembers.email })
          .from(workspaceMembers)
          .where(
            and(
              visibleMember,
              eq(workspaceMembers.workspaceId, site.workspaceId),
              inArray(workspaceMembers.email, emails),
            ),
          )
      : [],
  ]);
  const names = new Map(guests.map((r) => [r.email, r.name]));
  for (const account of accounts) names.set(account.email.toLowerCase(), displayName(account));
  const team = new Set(members.map((m) => m.email.toLowerCase()));

  return { names, team };
}
// Limit the visit rows before looking up identities. Several account records can share an email.
export type ReaderPosition = { lastAt: Date; email: string };

/** List recent readers in cursor order and attach their display names. */

export async function recentReaders(
  db: Db,
  site: Site,

  { limit, resume }: { limit: number; resume?: ReaderPosition | undefined },
): Promise<{ email: string; name: string | null; team: boolean; views: number; lastAt: string }[]> {
  const after =
    resume &&
    or(
      lt(pageVisits.lastAt, resume.lastAt),
      and(eq(pageVisits.lastAt, resume.lastAt), gt(pageVisits.email, resume.email)),
    );
  const visits = await db
    .select({ email: pageVisits.email, views: pageVisits.views, lastAt: pageVisits.lastAt })
    .from(pageVisits)
    .where(and(eq(pageVisits.siteId, site.id), after))
    .orderBy(desc(pageVisits.lastAt), pageVisits.email)
    .limit(limit);
  if (visits.length === 0) return [];
  const emails = visits.map((v) => v.email);

  const { names, team } = await readerInfo(db, site, emails);
  return visits.map((visit) => ({
    email: visit.email,
    name: names.get(visit.email.toLowerCase()) ?? null,
    team: team.has(visit.email.toLowerCase()),
    views: visit.views,
    lastAt: visit.lastAt.toISOString(),
  }));
}

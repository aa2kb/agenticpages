import type { Site } from "../../db/schema";
import type { VisitorRecords } from "./visitor-records";

type Actor = { id: string; email: string };
export type VisitorTotal = {
  email: string;
  /** Who invited them, oldest invitation first, by user ID or email. */
  inviters: string[];
  invited: boolean;
  /** Used the personal link or opened a page with a verified email. */
  opened: boolean;
  sites: Map<string, boolean>;
  pages: Set<string>;
  views: number;
  comments: number;
  last: Date | null;
  first: Date | null;
  lastSite: string | null;
  commented: boolean;
};

type Totals = Map<string, VisitorTotal>;
type Scope = { team: Set<string>; byId: Map<string, Site>; actor: Actor };
function visitorStats(acc: Totals, email: string): VisitorTotal {
  const emailKey = email.toLowerCase();
  let visitor = acc.get(emailKey);
  if (!visitor) {
    acc.set(
      emailKey,
      (visitor = {
        email: emailKey,
        inviters: [],
        invited: false,
        opened: false,
        sites: new Map(),
        pages: new Set(),
        views: 0,
        comments: 0,
        last: null,
        first: null,
        lastSite: null,
        commented: false,
      }),
    );
  }
  return visitor;
}

function addShares(
  acc: Totals,
  shares: VisitorRecords["shares"],
  { byId, team, actor }: Scope,
): void {
  for (const share of shares) {
    if (!byId.has(share.siteId) || team.has(share.email.toLowerCase())) continue;
    const visitor = visitorStats(acc, share.email);
    visitor.sites.set(
      share.siteId,
      share.invitedBy === actor.id || share.invitedBy?.toLowerCase() === actor.email.toLowerCase(),
    );
    visitor.invited = true;
    visitor.opened ||= share.usedAt !== null;
    if (share.invitedBy !== null) visitor.inviters.push(share.invitedBy);
  }
}
function addVisits(acc: Totals, visits: VisitorRecords["visits"], { byId, team }: Scope): void {
  for (const visit of visits) {
    if (!byId.has(visit.siteId) || team.has(visit.email.toLowerCase())) continue;
    const visitor = visitorStats(acc, visit.email);
    if (!visitor.sites.has(visit.siteId)) visitor.sites.set(visit.siteId, false);
    visitor.pages.add(visit.siteId);
    visitor.views += visit.views;
    if (!visitor.last || visit.lastAt > visitor.last) {
      visitor.last = visit.lastAt;
      visitor.lastSite = visit.siteId;
    }
    if (!visitor.first || visit.firstAt < visitor.first) visitor.first = visit.firstAt;
  }
}
function addMarks(acc: Totals, marks: VisitorRecords["marks"], { byId, team }: Scope): void {
  for (const { siteId, email, at } of marks) {
    if (!byId.has(siteId) || team.has(email)) continue;
    const visitor = visitorStats(acc, email);
    if (!visitor.sites.has(siteId)) visitor.sites.set(siteId, false);
    visitor.opened = true;
    if (at && (!visitor.first || at < visitor.first)) visitor.first = at;
  }
}
function addComments(acc: Totals, cms: VisitorRecords["cms"], { byId, team }: Scope): void {
  for (const cm of cms) {
    if (!byId.has(cm.siteId) || team.has(cm.email)) continue;
    const visitor = visitorStats(acc, cm.email);
    if (!visitor.sites.has(cm.siteId)) visitor.sites.set(cm.siteId, false);
    visitor.comments++;
    visitor.commented = true;
    if (!visitor.last || cm.createdAt > visitor.last) {
      visitor.last = cm.createdAt;
      visitor.lastSite = cm.siteId;
    }
    if (!visitor.first || cm.createdAt < visitor.first) visitor.first = cm.createdAt;
  }
}
/** Combine invitations, page visits and comments while excluding team identities. */

export function visitorTotals(records: VisitorRecords, scope: Scope): Totals {
  const acc: Totals = new Map();
  addShares(acc, records.shares, scope);
  addVisits(acc, records.visits, scope);
  addMarks(acc, records.marks, scope);
  addComments(acc, records.cms, scope);
  return acc;
}

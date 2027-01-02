import { check } from "./check";

const isSite = check.object({
  role: check.optional(check.text),
  inheritedFrom: check.optional(
    check.nullable(check.object({ name: check.text, kind: check.text, memberCount: check.number })),
  ),
  headerEnabled: check.boolean,
  commentsEnabled: check.boolean,
  workspaceSiteUrl: check.optional(check.nullable(check.text)),
  workspaceSiteReady: check.optional(check.boolean),
  subdomainChangeAllowedAt: check.optional(check.nullable(check.text)),
  activeDomainUrl: check.optional(check.nullable(check.text)),
  hasHomePage: check.optional(check.boolean),
  id: check.text,
  name: check.text,
  description: check.nullable(check.text),
  subdomain: check.text,
  host: check.text,
  url: check.text,
  viewerUrl: check.text,
  accessLevel: check.text,
  activeVersion: check.nullable(check.number),
  analyticsEnabled: check.boolean,
  sandbox: check.boolean,
  kind: check.text,
  source: check.nullable(check.text),
  archivedAt: check.nullable(check.text),
  createdAt: check.text,
  updatedAt: check.text,
});
export const isPage = check.object({
  total: check.number,
  page: check.number,
  limit: check.number,
  pages: check.number,
});
/** Fields used by site commands. Additional fields pass through unchanged. */
export const siteReplies = {
  siteDetail: check.object({ site: isSite }),
  sitesList: check.object({ sites: check.list(isSite), page: isPage }),
  acknowledgement: check.record,
  sitesLinks: check.object({
    links: check.list(
      check.object({
        name: check.text,
        url: check.text,
        accessLevel: check.text,
        ownerEmail: check.text,
        viewerCount: check.number,
      }),
    ),
    page: isPage,
  }),
  sharesList: check.object({
    shares: check.list(
      check.object({ id: check.text, email: check.text, role: check.text, createdAt: check.text }),
    ),
  }),
  sharesSend: check.object({
    results: check.list(
      check.object({ email: check.text, status: check.text, reason: check.nullable(check.text) }),
    ),
  }),
  sharesAdd: check.object({
    delivery: check.text,
    share: check.object({ id: check.text, email: check.text, role: check.text }),
  }),
  sharesRole: check.object({ share: check.object({ email: check.text, role: check.text }) }),
  viewersList: check.object({
    viewers: check.list(
      check.object({
        email: check.text,
        siteCount: check.number,
        lastSite: check.object({ host: check.text }),
        lastVerifiedAt: check.text,
      }),
    ),
    page: isPage,
  }),
} as const;

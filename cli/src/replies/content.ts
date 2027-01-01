import { check } from "./check";

const isVersion = check.object({
  id: check.text,
  version: check.number,
  defaultPage: check.nullable(check.text),
  fileCount: check.number,
  totalSize: check.number,
  active: check.boolean,
  createdAt: check.text,
});
const isDomain = check.object({
  id: check.text,
  hostname: check.text,
  type: check.text,
  dnsStatus: check.text,
  approvalStatus: check.text,
  sslStatus: check.nullable(check.text),
  dnsRecords: check.list(check.object({ type: check.text, name: check.text, value: check.text })),
  verificationErrors: check.list(check.text),
  createdAt: check.text,
});
/** Fields used by content commands. Additional fields pass through unchanged. */
export const contentReplies = {
  upload: check.object({
    version: isVersion,
    files: check.list(
      check.object({
        path: check.text,
        size: check.number,
        contentType: check.text,
        hash: check.text,
      }),
    ),
    skipped: check.list(check.text),
  }),
  versionDetail: check.object({ version: isVersion }),
  versionsList: check.object({
    versions: check.list(isVersion),
    activeVersion: check.nullable(check.number),
  }),
  versionsActivate: check.object({ activeVersion: check.number }),
  filesList: check.object({
    version: isVersion,
    files: check.list(
      check.object({
        path: check.text,
        size: check.number,
        contentType: check.text,
        createdAt: check.text,
        modifiedAt: check.text,
      }),
    ),
  }),
  bytes: check.bytes,
  domainsAvailable: check.object({ domains: check.list(check.text) }),
  domainsReserved: check.object({ reserved: check.list(check.text), rules: check.text }),
  domainsList: check.object({
    domains: check.list(isDomain),
    cnameTarget: check.text,
    maxDomains: check.number,
  }),
  domainsAdd: check.object({ domain: isDomain, cnameTarget: check.text }),
  domainsVerify: check.object({ domains: check.list(isDomain) }),
  analyticsWeekly: check.object({
    enabled: check.boolean,
    weeks: check.list(
      check.object({
        weekStart: check.text,
        visitors: check.nullable(check.number),
        pageviews: check.nullable(check.number),
        sessions: check.nullable(check.number),
      }),
    ),
    summary: check.object({ syncedAt: check.nullable(check.text) }),
  }),
} as const;

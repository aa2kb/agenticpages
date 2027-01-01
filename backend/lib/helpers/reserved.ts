/**
 * Host labels that are never a user site (docs/decisions/user-content-domain.md). Besides this list, every name
 * that already has a DNS record on the zone is refused at runtime through `RESERVED_EXTRA` (set at deploy).
 */
const HOST_LABELS: readonly string[] = [
  "app",
  "source",
  "www",
  "docs",
  "api",
  "clerk",
  "accounts",
  "mail",
  "status",
  "admin",
  "blog",
  "edge",
  "cdn",
  "static",
  "assets",
  "auth",
  "login",
  "signin",
  "sign-in",
  "signup",
  "sign-up",
  "console",
  "dashboard",
  "dev",
  "staging",
  "prod",
  "production",
  "test",
  "demo",
  "help",
  "support",
  "about",
  "abuse",
  "security",
  "privacy",
  "terms",
  "legal",
  "billing",
  "pay",
  "payments",
  "root",
  "system",
  "ftp",
  "smtp",
  "imap",
  "pop",
  "ns",
  "ns1",
  "ns2",
  "mx",
  "webmail",
  "autodiscover",
  "cpanel",
  "git",
  "github",
  "gitlab",
  "download",
  "downloads",
  "install",
  "cli",
  "mcp",
  "skill",
  "skills",
  "llms",
  "cname",
  "tls",
  "ssl",
  "agenticpages",
  "agentic",
  "pages",
  "hosting",
  "publish",
  "sites",
  "site",
  "web",
  "official",
  "team",
  "staff",
  "postmaster",
  "hostmaster",
  "webmaster",
  "noreply",
  "no-reply",
  "newsletter",
  "email",
  "emails",
  "e",
  "m",
  "cf",
  "cloudflare",
];

// Additional allocation rules are separate from routing. Adding a name here must
// never take an existing workspace or page offline.
const allocation = [
  // Identity, enrolment and approval
  "account account-settings activate activation access access-control acl approve approvals authorize authorization",
  "authenticator authentication authn authz callback callbacks change-password check-email claim client clients",
  "confirm confirmation consent credentials device devices enroll enrollment forgot forgot-password identity idp invite invites invitation invitations",
  "join link-account log-in log-out logout magic-link mfa my-account oauth oauth2 oidc onboarding otp passkey passkeys password passwords",
  "profile profiles recover recovery register registration reset reset-password revoke saml scim session sessions settings signout sign-out",
  "single-sign-on sso token tokens two-factor two-step user users validate verification verify verify-email welcome 2fa",
  // DNS, email and network infrastructure
  "acme-challenge autoconfig autodiscovery bounce bounces catchall cert certs certificate certificates dkim dmarc dns dnssec domain domains",
  "email-smtp exchange forward gateway gateways hosts imap4 imaps incoming inbound ipv4 ipv6 ldap local localhost loopback mailer mailing mailing-list",
  "mailbox mailboxes mailgun mailin mailout mailserver mta mta-sts nameserver nameservers network ntp outgoing outbound owa pop3 pop3s postoffice",
  "proxy relay reverse-proxy router routes sftp smtps spam spf ssh sslvpn submission tunnel vpn webdisk webftp webmin webserver whois wpad zone zones",
  // Product, support, system administration and operations
  "administrator administrators admins analytics announcements appstore apps audit audit-log audit-logs backups beta bug bugs changelog",
  "chat comments community compliance contact contact-us control control-panel cookies copyright customer customers data-protection developer developers",
  "diagnostics directory disclaimer documentation drives editor embed enterprise faq feedback file files forum forums getting-started guide governance",
  "health healthcheck help-center helpdesk home homepage incident incidents internal intranet issue issues knowledge knowledge-base licenses log logs",
  "maintenance manage management manager members metrics moderation monitor monitoring notifications notify operations ops organization organizations",
  "partners permissions policies policy portal preferences press pricing privacy-policy product products public-api publish-api publisher releases report-abuse",
  "resources roadmap robots roles rss safety sales search service services sitemap solutions staff-only statistics stats store subscribe support-center",
  "support-team system-status telemetry terms-of-service tickets tos tracking training trust unsubscribe uptime usage visitor visitors workspace workspaces",
  // Deployment, development, APIs and storage
  "agent agents api-docs api-keys apikey apikeys artifacts auth-api backend build builds bucket buckets cache caches canary ci cicd cluster config",
  "aws azure gcp v1 v2 v3 configuration containers cors database databases debug deploy deployment deployments developer-api docker environments events export exports frontend",
  "graphql hooks image images import imports index integrations jobs keys kubernetes labs live-api media mobile node objects openapi origin package",
  "packages pipeline pipelines playground previews queue queues raw redirect registry release-assets rest rpc sandbox sdk server servers sockets staging-api",
  "static-assets storage stream swagger sync testing test-api tools trace traces upload uploads version versions viewer webhooks webhook websocket workers",
  // Billing and transactional messages
  "bank banks card cards checkout credit credits donation finance fraud invoice invoices orders payment payment-methods plans purchase purchases",
  "receipt receipts refund refunds renew renewal secure secure-login security-alert subscription subscriptions transaction transactions wallet",
].flatMap((group) => group.split(" "));
for (const base of [
  "api",
  "api-v",
  "cdn",
  "dns",
  "mail",
  "mx",
  "ns",
  "smtp",
  "static",
  "web",
  "www",
]) {
  for (let i = 1; i <= 10; i++) allocation.push(base + i);
}
export const RESERVED_LABELS = [...new Set([...HOST_LABELS, ...allocation])].sort();
const reserved: ReadonlySet<string> = new Set(RESERVED_LABELS);

const PREFIXES = ["clkmail", "clk-", "clk.", "xn--"];

/** Names taken at deploy time (`RESERVED_EXTRA`, comma separated): labels that already have DNS records. */
export const reservedExtra = (env: object): string[] =>
  ((env as { RESERVED_EXTRA?: string }).RESERVED_EXTRA ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

export function isReservedHost(label: string, extra: readonly string[] = []): boolean {
  const l = label.toLowerCase();
  return HOST_LABELS.includes(l) || extra.includes(l) || PREFIXES.some((p) => l.startsWith(p));
}

/** Why a site name can't be used, or null. 3-63 chars, a-z 0-9 and hyphen, not first/last hyphen. */
export function routingProblem(label: string, extra: readonly string[] = []): string | null {
  if (!/^[a-z0-9]([a-z0-9-]{1,61})[a-z0-9]$/.test(label)) {
    return "Use 3 to 63 lowercase letters, numbers or hyphens, not starting or ending with a hyphen";
  }
  if (label.includes("--")) return "Don't use two hyphens in a row";
  if (isReservedHost(label, extra)) return "This name is reserved";
  return null;
}

export function isReservedLabel(label: string, extra: readonly string[] = []): boolean {
  return reserved.has(label.toLowerCase()) || isReservedHost(label, extra);
}

/** Check new claims against every reserved name, including deploy-specific DNS labels. */
export function siteNameProblem(label: string, extra: readonly string[] = []): string | null {
  return routingProblem(label, extra) ?? (reserved.has(label) ? "This name is reserved" : null);
}

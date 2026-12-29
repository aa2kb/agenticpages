/**
 * Host labels that are never a user site (docs/decisions/user-content-domain.md). Besides this list, every name
 * that already has a DNS record on the zone is refused at runtime through `RESERVED_EXTRA` (set at deploy).
 */
export const RESERVED_LABELS: readonly string[] = [
  "app", "source", "www", "docs", "api", "clerk", "accounts", "mail", "status", "admin", "blog", "edge", "cdn", "static", "assets",
  "auth", "login", "signin", "sign-in", "signup", "sign-up", "console", "dashboard", "dev", "staging", "prod", "production",
  "test", "demo", "help", "support", "about", "abuse", "security", "privacy", "terms", "legal", "billing", "pay", "payments",
  "root", "system", "ftp", "smtp", "imap", "pop", "ns", "ns1", "ns2", "mx", "webmail", "autodiscover", "cpanel", "git",
  "github", "gitlab", "download", "downloads", "install", "cli", "mcp", "skill", "skills", "llms", "cname", "tls", "ssl",
  "agenticpages", "agentic", "pages", "hosting", "publish", "sites", "site", "web", "official", "team", "staff", "postmaster",
  "hostmaster", "webmaster", "noreply", "no-reply", "newsletter", "email", "emails", "e", "m", "cf", "cloudflare",
];

const PREFIXES = ["clkmail", "clk-", "clk.", "xn--"];

/** Names taken at deploy time (`RESERVED_EXTRA`, comma separated): labels that already have DNS records. */
export const reservedExtra = (env: object) => ((env as { RESERVED_EXTRA?: string }).RESERVED_EXTRA ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

export function isReservedLabel(label: string, extra: readonly string[] = []): boolean {
  const l = label.toLowerCase();
  return RESERVED_LABELS.includes(l) || extra.includes(l) || PREFIXES.some((p) => l.startsWith(p));
}

/** Why a site name can't be used, or null. 3-63 chars, a-z 0-9 and hyphen, not first/last hyphen. */
export function siteNameProblem(label: string, extra: readonly string[] = []): string | null {
  if (!/^[a-z0-9]([a-z0-9-]{1,61})[a-z0-9]$/.test(label)) {
    return "Use 3 to 63 lowercase letters, numbers or hyphens, not starting or ending with a hyphen";
  }
  if (label.includes("--")) return "Don't use two hyphens in a row";
  if (isReservedLabel(label, extra)) return "This name is reserved";
  return null;
}

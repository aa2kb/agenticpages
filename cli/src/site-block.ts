import { details, when } from "./output";
import type { Result } from "./replies/check";
import type { siteReplies } from "./replies/site";
import type { Ctx } from "./types";

/** A site in the list and detail API responses. */
export type Site = Result<typeof siteReplies.siteDetail>["site"];

function addressRows(site: Site): Parameters<typeof details>[0] {
  const rows: Parameters<typeof details>[0] = [
    ["id", site.id],
    ["name", site.name],
    ["type", site.kind],
    ["open", site.activeDomainUrl ?? site.viewerUrl],
    ["url", site.url],
    ["access", site.accessLevel],
  ];
  if (site.inheritedFrom) {
    const { name, kind, memberCount } = site.inheritedFrom;
    rows.push(["shared through", `${kind} ${name} (${memberCount} people)`]);
  }
  if (site.workspaceSiteUrl) {
    rows.push(
      [site.workspaceSiteReady ? "workspace address" : "address preview", site.workspaceSiteUrl],
      ["next rename", site.subdomainChangeAllowedAt ?? "now"],
    );
  }
  if (site.hasHomePage === false && site.activeDomainUrl) {
    rows.push(["home page", "Missing. Set a default page or publish index.html."]);
  }
  if (site.archivedAt) rows.push(["archived", when(site.archivedAt)]);
  return rows;
}

/** Render site settings in the same order for creation, lookup and updates. */
export function siteBlock(site: Site, ctx: Ctx): string {
  return details(
    [
      ...addressRows(site),
      ["live version", site.activeVersion ?? "none"],
      ["your role", site.role ?? "-"],
      ["page header", site.headerEnabled ? "on" : "off"],
      ["description", site.description ?? "-"],
      ["analytics", site.analyticsEnabled ? "on" : "off"],
      ["sandbox", site.sandbox ? "on" : "off"],
      ["created", when(site.createdAt)],
      ["updated", when(site.updatedAt)],
    ],
    ctx.out.style,
  );
}

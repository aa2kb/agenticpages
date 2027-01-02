import { details } from "../output";
import type { Result } from "../replies/check";
import { contentReplies } from "../replies/content";
import { siteReplies } from "../replies/site";
import { UsageError } from "../types";
import type { Command, Ctx } from "../types";
import { sid } from "./site-id";
import { siteArg, siteWorkspace, enc } from "./site-options";

type Domain = Result<typeof contentReplies.domainsAdd>["domain"];
const domainBlock = (domain: Domain, ctx: Ctx): string => {
  // Only a request left from the old approval step (never served; remove it and add it again) shows this line.
  const old: [string, string][] =
    domain.approvalStatus === "approved"
      ? []
      : [["approval", `${domain.approvalStatus} (not served; remove and add it again)`]];
  const lines = [
    details(
      [
        ["id", domain.id],
        ["hostname", domain.hostname],
        ["type", domain.type],
        ["dns", domain.dnsStatus],
        ...old,
        ["ssl", domain.sslStatus ?? "-"],
      ],
      ctx.out.style,
    ),
  ];
  if (domain.dnsRecords.length > 0) {
    lines.push(
      `${ctx.out.style.dim("DNS records to add:")}\n${domain.dnsRecords.map((r) => `  ${r.type.padEnd(5)} ${r.name} -> ${r.value}`).join("\n")}`,
    );
  }
  if (domain.verificationErrors.length > 0) {
    lines.push(ctx.out.style.yellow(domain.verificationErrors.map((e) => `  ! ${e}`).join("\n")));
  }
  return lines.join("\n");
};

export const domainsCommands: Command[] = [
  {
    path: "domains available",
    summary: "List the domains a site name can live under.",
    ops: ["listAvailableDomains"],
    args: [],
    flags: [],
    examples: ["agenticpages domains available"],
    async run(ctx) {
      const res = await ctx.api.request("GET", "/api/sites/available-domains", {
        check: contentReplies.domainsAvailable,
      });
      ctx.out.data(
        res,
        () => res.domains.join("\n"),
        () => res.domains.join("\n"),
      );
    },
  },
  {
    path: "domains reserved",
    summary: "List the names that can't be used for a site.",
    ops: ["listReservedSubdomains"],
    args: [],
    flags: [],
    examples: ["agenticpages domains reserved"],
    async run(ctx) {
      const res = await ctx.api.request("GET", "/api/sites/reserved-subdomains", {
        check: contentReplies.domainsReserved,
      });
      ctx.out.data(
        res,
        () => `${res.rules}\n\n${res.reserved.join(", ")}`,
        () => res.reserved.join("\n"),
      );
    },
  },
  {
    path: "domains list",
    summary: "List a site's domains.",
    ops: ["listSiteDomains"],
    args: [siteArg],
    flags: [siteWorkspace],
    examples: ["agenticpages domains list my-portfolio"],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/sites/${await sid(ctx)}/domains`, {
        check: contentReplies.domainsList,
      });
      ctx.out.data(
        res,
        () =>
          [
            res.domains.length > 0
              ? res.domains.map((d) => domainBlock(d, ctx)).join("\n\n")
              : ctx.out.style.dim("No domains yet."),
            ctx.out.style.dim(
              `Point custom domains (CNAME) at ${res.cnameTarget}. Up to ${res.maxDomains} per site.`,
            ),
          ].join("\n\n"),
        () => res.domains.map((d) => d.hostname).join("\n"),
      );
    },
  },
  {
    path: "domains add",
    summary: "Add a domain to a site: a name on our domain, or your own domain.",
    ops: ["addSiteDomain"],
    args: [siteArg],
    flags: [
      siteWorkspace,
      {
        name: "name",
        type: "string",
        value: "<label>",
        description: "A name on one of our domains, e.g. docs.",
      },
      {
        name: "domain",
        type: "string",
        value: "<domain>",
        description: "Which of our domains (see `domains available`). Default: the main one.",
      },
      {
        name: "fqdn",
        type: "string",
        value: "<host>",
        description: "Your own domain, e.g. docs.example.com.",
      },
    ],
    examples: [
      "agenticpages domains add my-portfolio --fqdn docs.example.com",
      "agenticpages domains add my-portfolio --name docs",
    ],
    async run(ctx) {
      if (!ctx.has("name") && !ctx.has("fqdn")) {
        throw new UsageError("Pass --name (our domain) or --fqdn (your own domain)");
      }
      if (ctx.has("fqdn") && (ctx.has("name") || ctx.has("domain"))) {
        throw new UsageError("--fqdn can't be combined with --name or --domain");
      }
      const res = await ctx.api.request("POST", `/api/sites/${await sid(ctx)}/domains`, {
        check: contentReplies.domainsAdd,
        json: { name: ctx.str("name"), domain: ctx.str("domain"), fqdn: ctx.str("fqdn") },
      });
      ctx.out.data(
        res,
        () =>
          `Added ${res.domain.hostname}.\n\n${domainBlock(res.domain, ctx)}\n\n${ctx.out.style.dim(`Custom domains: CNAME to ${res.cnameTarget}, then run \`agenticpages domains verify\`.`)}`,
        () => res.domain.id,
      );
    },
  },
  {
    path: "domains verify",
    summary: "Check a site's domains now.",
    ops: ["verifySiteDomains"],
    args: [siteArg],
    flags: [siteWorkspace],
    examples: ["agenticpages domains verify my-portfolio"],
    async run(ctx) {
      const res = await ctx.api.request("POST", `/api/sites/${await sid(ctx)}/domains/verify`, {
        check: contentReplies.domainsVerify,
      });
      ctx.out.data(
        res,
        () =>
          res.domains.length > 0
            ? res.domains.map((d) => domainBlock(d, ctx)).join("\n\n")
            : ctx.out.style.dim("No domains to check."),
        () => res.domains.map((d) => `${d.hostname} ${d.dnsStatus}`).join("\n"),
      );
    },
  },
  {
    path: "domains remove",
    summary: "Remove a domain from a site.",
    ops: ["removeSiteDomain"],
    args: [
      siteArg,
      { name: "domain", required: true, description: "Domain id (dm_...) from `domains list`." },
    ],
    flags: [siteWorkspace],
    examples: [
      "agenticpages domains remove my-portfolio dm_a1b2c3d4e5f6g7h8",
      "agenticpages domains remove my-portfolio dm_a1b2c3d4e5f6g7h8 --yes",
    ],
    async run(ctx) {
      const id = await sid(ctx);
      await ctx.confirm(
        `Remove ${ctx.arg("domain")} from ${ctx.arg("site")}? It stops serving the site.`,
      );
      const res = await ctx.api.request(
        "DELETE",
        `/api/sites/${id}/domains/${enc(ctx.arg("domain"))}`,
        { check: siteReplies.acknowledgement },
      );
      ctx.out.data(res, () => "Removed.");
    },
  },
];

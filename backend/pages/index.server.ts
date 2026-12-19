import { defineHead } from "void";
import { faqLd, organizationLd, seoHead, softwareLd } from "@site/seo/head";

export const prerender = true;

// Title, description and canonical are live and ranking: do not change them (docs/seo.md).
export const head = defineHead(() =>
  seoHead({
    title: "AgenticPages: open-source agentic hosting on Cloudflare",
    description:
      "Publish static sites with one command. Agents and people deploy to their own address on Cloudflare, with instant rollback.",
    path: "/",
    jsonLd: [organizationLd, softwareLd, faqLd],
  }),
);

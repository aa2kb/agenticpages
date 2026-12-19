import { defineHead } from "void";
import { breadcrumbLd, seoHead } from "@site/seo/head";

export const prerender = true;

export const head = defineHead(() =>
  seoHead({
    title: "Blog: AgenticPages",
    description:
      "Practical guides on publishing static sites from AI agents and the command line: CLI, API, MCP, versions, rollback and access control.",
    path: "/blog",
    jsonLd: [
      breadcrumbLd([
        { name: "Home", path: "/" },
        { name: "Blog", path: "/blog" },
      ]),
    ],
  }),
);

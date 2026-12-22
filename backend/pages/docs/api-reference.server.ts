import { defineHead } from "void";
import { breadcrumbLd, seoHead } from "@site/seo/head";

export const prerender = true;

export const head = defineHead(() =>
  seoHead({
    title: "API Reference | AgenticPages docs",
    description:
      "REST API reference for AgenticPages: sites, versions, access, domains, keys and analytics, with the matching CLI command for every operation.",
    path: "/docs/api-reference",
    jsonLd: [
      breadcrumbLd([
        { name: "Home", path: "/" },
        { name: "Docs", path: "/docs" },
        { name: "API Reference", path: "/docs/api-reference" },
      ]),
    ],
  }),
);

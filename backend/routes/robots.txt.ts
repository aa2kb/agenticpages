import { defineHandler } from "void";
import { SITE_URL } from "@site/seo/head";

export const GET = defineHandler(
  () =>
    new Response(`User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`, {
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
    }),
);

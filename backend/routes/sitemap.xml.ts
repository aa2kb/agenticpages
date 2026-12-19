import { defineHandler } from "void";
import { SITE_URL } from "@site/seo/head";
import { posts } from "@site/blog/posts";
import { allDocUrls } from "@site/docs/source";

/** Every public, indexable page on the apex domain (docs/seo.md). */
export const GET = defineHandler(() => {
  const latest = posts.map((p) => p.date).sort().at(-1);
  const entries: { loc: string; lastmod?: string }[] = [
    { loc: "/" },
    { loc: "/blog", lastmod: latest },
    ...posts.map((p) => ({ loc: `/blog/${p.slug}`, lastmod: p.date })),
    ...allDocUrls().map((loc) => ({ loc })),
    { loc: "/docs/api-reference" },
  ];
  const body =
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    entries
      .map((e) => `  <url><loc>${SITE_URL}${e.loc}</loc>${e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : ""}</url>`)
      .join("\n") +
    `\n</urlset>\n`;
  return new Response(body, {
    headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
});

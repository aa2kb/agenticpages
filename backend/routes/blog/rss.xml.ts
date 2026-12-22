import { defineHandler } from "void";
import { SITE_URL } from "@site/seo/head";
import { posts } from "@site/blog/posts";
import { rssFeed } from "../../lib/helpers/rss";

/** The blog's RSS feed, linked from the blog pages' head (docs/seo.md). */
export const GET = defineHandler(() => {
  const body = rssFeed(
    {
      siteUrl: SITE_URL,
      title: "AgenticPages blog",
      description:
        "Practical guides on publishing static sites from AI agents and the command line: CLI, API, MCP, versions, rollback and access control.",
    },
    posts,
  );
  return new Response(body, {
    headers: { "content-type": "application/rss+xml; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
});

import { describe, expect, it } from "vitest";
import { rssFeed } from "../lib/helpers/rss";

const channel = { siteUrl: "https://example.test", title: "Blog & notes", description: "Guides <for> agents" };
const item = (slug: string, date: string, title = slug) => ({ slug, title, description: `About ${title}`, category: "Guides", date });

describe("blog RSS feed", () => {
  it("lists posts newest first with canonical links, guids and RFC 822 dates", () => {
    const xml = rssFeed(channel, [item("old", "2026-12-01"), item("new", "2026-12-20")]);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"')).toBe(true);
    expect(xml.indexOf("/blog/new<")).toBeLessThan(xml.indexOf("/blog/old<"));
    expect(xml).toContain("<link>https://example.test/blog/new</link>");
    expect(xml).toContain('<guid isPermaLink="true">https://example.test/blog/new</guid>');
    expect(xml).toContain("<pubDate>Sun, 20 Dec 2026 00:00:00 GMT</pubDate>");
    expect(xml).toContain("<lastBuildDate>Sun, 20 Dec 2026 00:00:00 GMT</lastBuildDate>");
    expect(xml).toContain('<atom:link href="https://example.test/blog/rss.xml" rel="self" type="application/rss+xml"/>');
    expect(xml.match(/<item>/g)).toHaveLength(2);
  });

  it("escapes text so titles cannot break the XML", () => {
    const xml = rssFeed(channel, [item("x", "2026-12-20", `Q&A: <script> "quotes" 'apos'`)]);
    expect(xml).toContain("<title>Blog &amp; notes</title>");
    expect(xml).toContain("<description>Guides &lt;for&gt; agents</description>");
    expect(xml).toContain("<title>Q&amp;A: &lt;script&gt; &quot;quotes&quot; &apos;apos&apos;</title>");
    expect(xml).not.toContain("<script>");
  });

  it("is a valid empty channel without posts", () => {
    const xml = rssFeed(channel, []);
    expect(xml).not.toContain("<item>");
    expect(xml).not.toContain("lastBuildDate");
    expect(xml).toContain("</channel>\n</rss>\n");
  });
});

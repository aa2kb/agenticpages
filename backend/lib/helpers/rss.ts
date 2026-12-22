/** RSS 2.0 feed for the public blog (`/blog/rss.xml`, docs/seo.md). Pure, so it is unit-tested without the site. */

export type FeedItem = { slug: string; title: string; description: string; category: string; date: string };
export type FeedChannel = { siteUrl: string; title: string; description: string };

const escapeXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** `YYYY-MM-DD` to an RFC 822 date at midnight UTC, as RSS requires. */
const rfc822 = (date: string) => new Date(`${date}T00:00:00Z`).toUTCString();

export function rssFeed(channel: FeedChannel, items: FeedItem[]): string {
  const sorted = [...items].sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
  const blog = `${channel.siteUrl}/blog`;
  const entries = sorted.map((p) => {
    const url = `${blog}/${p.slug}`;
    return [
      "    <item>",
      `      <title>${escapeXml(p.title)}</title>`,
      `      <link>${url}</link>`,
      `      <guid isPermaLink="true">${url}</guid>`,
      `      <description>${escapeXml(p.description)}</description>`,
      `      <category>${escapeXml(p.category)}</category>`,
      `      <pubDate>${rfc822(p.date)}</pubDate>`,
      "    </item>",
    ].join("\n");
  });
  const head = [
    `    <title>${escapeXml(channel.title)}</title>`,
    `    <link>${blog}</link>`,
    `    <description>${escapeXml(channel.description)}</description>`,
    "    <language>en</language>",
    `    <atom:link href="${blog}/rss.xml" rel="self" type="application/rss+xml"/>`,
    ...(sorted[0] ? [`    <lastBuildDate>${rfc822(sorted[0].date)}</lastBuildDate>`] : []),
  ];
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n  <channel>\n` +
    [...head, ...entries].join("\n") +
    `\n  </channel>\n</rss>\n`
  );
}

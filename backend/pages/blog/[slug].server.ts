import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";
import type { PageParams } from "void/routes";
import { getPost, posts } from "@site/blog/posts";
import { SITE_NAME, SITE_URL, breadcrumbLd, seoHead } from "@site/seo/head";

export const prerender = true;

export type Props = InferProps<typeof loader>;

export const loader = defineHandler((c) => {
  const { slug } = c.req.param() as PageParams<"/blog/[slug]">;
  if (!getPost(slug)) return c.notFound();
  return { slug };
});

export async function getPrerenderPaths(): Promise<PageParams<"/blog/[slug]">[]> {
  return posts.map((p) => ({ slug: p.slug }));
}

export const head = defineHead<Props>((_c, props) => {
  const post = getPost(props.slug)!;
  const path = `/blog/${post.slug}`;
  const seo = seoHead({
    title: `${post.title} | AgenticPages`,
    description: post.description,
    path,
    type: "article",
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        headline: post.title,
        description: post.description,
        datePublished: post.date,
        dateModified: post.date,
        author: { "@type": "Organization", name: post.author === "The AgenticPages team" ? SITE_NAME : post.author, url: SITE_URL },
        publisher: { "@type": "Organization", name: SITE_NAME, url: SITE_URL },
        mainEntityOfPage: `${SITE_URL}${path}`,
        url: `${SITE_URL}${path}`,
      },
      breadcrumbLd([
        { name: "Home", path: "/" },
        { name: "Blog", path: "/blog" },
        { name: post.title, path },
      ]),
    ],
  });
  seo.meta.push({ property: "article:published_time", content: post.date });
  seo.link.push({ rel: "alternate", type: "application/rss+xml", href: `${SITE_URL}/blog/rss.xml` });
  return seo;
});

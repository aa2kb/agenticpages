import "@site/site.css";
import { BlogPostView } from "@site/pages/blog-post";
import type { Props } from "./[slug].server";

export default function BlogPost({ slug }: Props) {
  return <BlogPostView slug={slug} />;
}

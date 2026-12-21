import { defineHead } from "void";

import { HTML_ATTRS, ICON_LINKS, VIEWPORT_META } from "@site/seo/head";

export const head = defineHead(() => ({
  title: "Page not found | AgenticPages",
  meta: [
    VIEWPORT_META,
    { name: "description", content: "This page does not exist. Go back to the AgenticPages home page or the docs." },
    { name: "robots", content: "noindex" },
  ],
  link: ICON_LINKS,
  htmlAttrs: HTML_ATTRS,
}));

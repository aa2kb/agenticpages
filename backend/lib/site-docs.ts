/**
 * Types of what the docs page files (pages/) import from the private landing repo (landing/site/). The real modules
 * are only there at build time in the main repo; these types let this repo and the console typecheck without them.
 * Keep in step with those files.
 */
declare module "@site/docs/doc-server" {
  import type { HeadConfig } from "void";

  export function loadDoc(
    c: { notFound: () => unknown },
    slug: string[],
  ): Promise<Record<string, unknown> | Response>;
  export function docHead(slug: string[]): HeadConfig;
  export function allDocUrls(): string[];
}

declare module "@site/docs/doc-page" {
  import type { ReactElement } from "react";

  export function DocPageView(props: Record<string, unknown>): ReactElement;
}

declare module "@site/docs/api-reference" {
  import type { ReactElement } from "react";

  export function ApiReferenceView(): ReactElement;
}

declare module "@site/views/not-found" {
  import type { ReactElement } from "react";

  export function NotFoundView(): ReactElement;
}

declare module "@site/seo/head" {
  import type { HeadConfig } from "void";

  export const VIEWPORT_META: { name: string; content: string };
  export const HTML_ATTRS: { lang: string };
  export const ICON_LINKS: { rel: string; href: string; type?: string; sizes?: string }[];
  export function breadcrumbLd(items: { name: string; path: string }[]): Record<string, unknown>;
  export function seoHead(input: {
    title: string;
    description: string;
    path: string;
    jsonLd?: Record<string, unknown>[];
  }): HeadConfig;
}

declare module "@site/site.css";
declare module "@site/docs/docs.css";

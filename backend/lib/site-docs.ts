/**
 * Types of the docs loaders the docs page files (pages/docs/) import from the private landing repo
 * (landing/site/docs/doc-server.ts). The real module is only there at build time in the main repo; these types let this
 * repo and the console typecheck the generated route types without it. Keep in step with that file.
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

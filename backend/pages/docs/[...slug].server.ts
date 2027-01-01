import "../../lib/site-docs";
import { allDocUrls, docHead, loadDoc } from "@site/docs/doc-server";
import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";
import type { PageParams } from "void/routes";

export const prerender = true;

export type Props = InferProps<typeof loader>;

const slugOf = (c: { req: { param: () => Record<string, string> } }): string[] =>
  (c.req.param().slug ?? "").split("/").filter(Boolean);

export const loader = defineHandler(async (c) => loadDoc(c, slugOf(c)));

/** List documentation paths for static rendering. */
export function getPrerenderPaths(): PageParams<"/docs/[...slug]">[] {
  return allDocUrls()
    .filter((u) => u !== "/docs")
    .map((u) => ({ slug: u.replace(/^\/docs\//, "") }));
}

export const head = defineHead((c) => docHead(slugOf(c)));

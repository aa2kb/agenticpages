/// <reference path="../../lib/site-docs.d.ts" />
import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";
import type { PageParams } from "void/routes";
import { allDocUrls, docHead, loadDoc } from "@site/docs/doc-server";

export const prerender = true;

export type Props = InferProps<typeof loader>;

const slugOf = (c: { req: { param(): Record<string, string> } }) =>
  (c.req.param().slug ?? "").split("/").filter(Boolean);

export const loader = defineHandler((c) => loadDoc(c, slugOf(c)));

export async function getPrerenderPaths(): Promise<PageParams<"/docs/[...slug]">[]> {
  return allDocUrls()
    .filter((u) => u !== "/docs")
    .map((u) => ({ slug: u.replace(/^\/docs\//, "") }));
}

export const head = defineHead<Props>((c) => docHead(slugOf(c)));

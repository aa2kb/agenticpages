import "../../lib/site-docs";
import { docHead, loadDoc } from "@site/docs/doc-server";
import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";

export const prerender = true;

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => loadDoc(c, []));

export const head = defineHead(() => docHead([]));

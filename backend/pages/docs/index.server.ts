/// <reference path="../../lib/site-docs.d.ts" />
import { defineHandler, defineHead } from "void";
import type { InferProps } from "void";
import { docHead, loadDoc } from "@site/docs/doc-server";

export const prerender = true;

export type Props = InferProps<typeof loader>;

export const loader = defineHandler((c) => loadDoc(c, []));

export const head = defineHead(() => docHead([]));

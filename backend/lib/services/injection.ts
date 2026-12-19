/**
 * Snippets a site owner adds to every page: one at the start of <head>, one at the end of <body>.
 * This file checks the HTML (so a typo cannot break every page) and does the splice the server uses while serving.
 */
import { and, asc, eq } from "drizzle-orm";
import { files, versions, type Site } from "../../db/schema";
import type { Db } from "../helpers/db";
import { badRequest } from "../helpers/errors";

export const MAX_SNIPPET_BYTES = 64 * 1024;

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);

/** Problems with a snippet as short messages. An empty list means it is fine. */
export function validateSnippet(html: string): string[] {
  const errors: string[] = [];
  if (new TextEncoder().encode(html).length > MAX_SNIPPET_BYTES) errors.push(`Too large: the limit is ${MAX_SNIPPET_BYTES / 1024} KB`);

  const stack: string[] = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) break;
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      if (end === -1) {
        errors.push("Unclosed comment");
        break;
      }
      i = end + 3;
      continue;
    }
    if (html[lt + 1] === "!" || html[lt + 1] === "?") {
      const end = html.indexOf(">", lt);
      i = end === -1 ? html.length : end + 1;
      continue;
    }
    const match = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/.exec(html.slice(lt, lt + 80));
    if (!match) {
      i = lt + 1; // a lone "<" in text
      continue;
    }
    const closing = match[1] === "/";
    const name = match[2]!.toLowerCase();
    const end = findTagEnd(html, lt + match[0].length);
    if (end === -1) {
      errors.push(`Unclosed tag: <${name}`);
      break;
    }
    const selfClosing = html[end - 1] === "/";
    i = end + 1;
    if (closing) {
      const top = stack[stack.length - 1];
      if (VOID_TAGS.has(name)) continue;
      if (top === name) stack.pop();
      else if (stack.length === 0 || !stack.includes(name)) errors.push(`Unexpected closing tag: </${name}>`);
      else {
        errors.push(`Mismatched closing tag: expected </${top}>, found </${name}>`);
        while (stack.length && stack[stack.length - 1] !== name) stack.pop();
        stack.pop();
      }
      continue;
    }
    if (VOID_TAGS.has(name) || selfClosing) continue;
    if (RAW_TEXT.has(name)) {
      const close = html.toLowerCase().indexOf(`</${name}`, i);
      if (close === -1) {
        errors.push(`Unclosed tag: <${name}>`);
        break;
      }
      const closeEnd = html.indexOf(">", close);
      i = closeEnd === -1 ? html.length : closeEnd + 1;
      continue;
    }
    stack.push(name);
  }
  for (const name of stack.reverse()) errors.push(`Unclosed tag: <${name}>`);
  return [...new Set(errors)].slice(0, 10);
}

/** Index of the ">" that ends the tag, skipping quoted attribute values. -1 when it never ends. */
function findTagEnd(html: string, from: number): number {
  let quote: string | null = null;
  for (let i = from; i < html.length; i++) {
    const ch = html[i]!;
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ">") return i;
  }
  return -1;
}

export type InjectionSettings = { headEnabled: boolean; bodyEnabled: boolean; headContent: string; bodyContent: string };

export const injectionView = (s: InjectionSettings) => ({
  settings: { headEnabled: s.headEnabled, bodyEnabled: s.bodyEnabled },
  headContent: s.headContent,
  bodyContent: s.bodyContent,
});

/** A 400 when an enabled-or-not, non-empty snippet is not valid HTML. */
export function assertSnippets(head: string, body: string) {
  for (const [label, text] of [["head", head], ["body", body]] as const) {
    if (!text.trim()) continue;
    const errors = validateSnippet(text);
    if (errors.length) throw badRequest(`Invalid ${label} HTML: ${errors.join(", ")}`, "invalid_html");
  }
}

/**
 * Puts the owner's snippets into a page: head content right after the opening <head> tag, body content right before
 * </body>. A page without those tags is left alone for that snippet, and an empty snippet adds nothing.
 */
export function injectSnippets(html: string, s: InjectionSettings): string {
  let out = html;
  if (s.headEnabled && s.headContent.trim()) {
    out = out.replace(/<head(\s[^>]*)?>/i, (tag) => `${tag}\n<!-- ap-inject:head:start -->\n${s.headContent}\n<!-- ap-inject:head:end -->`);
  }
  if (s.bodyEnabled && s.bodyContent.trim()) {
    const at = out.search(/<\/body\s*>/i);
    if (at !== -1) out = `${out.slice(0, at)}<!-- ap-inject:body:start -->\n${s.bodyContent}\n<!-- ap-inject:body:end -->\n${out.slice(at)}`;
  }
  return out;
}

export const isHtmlPath = (path: string) => /\.html?$/i.test(path);

/** The active version's HTML files (the ones snippets apply to), or a 400 when nothing is published yet. */
export async function activeHtmlFiles(db: Db, site: Site) {
  if (site.activeVersion == null) throw badRequest("Publish a version first", "no_active_version");
  const rows = await db
    .select({ path: files.path, size: files.size, contentType: files.contentType })
    .from(files)
    .innerJoin(versions, eq(versions.id, files.versionId))
    .where(and(eq(versions.siteId, site.id), eq(versions.version, site.activeVersion)))
    .orderBy(asc(files.path));
  return rows.filter((f) => isHtmlPath(f.path));
}

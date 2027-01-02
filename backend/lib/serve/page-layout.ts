import { BRAND_ACCENT, BRAND_INK, MARK, markBody } from "../brand/brand";
/**
 * Server-rendered pages for user hosts: errors, the empty-site page, the viewer gate and the PowerPoint wrapper.
 * Inline CSS and inline SVG only, no external requests. Light and dark follow the visitor's system setting.
 */
import { escapeHtml } from "./escape-html";

const LOGO = `<svg class="logo" viewBox="${MARK.viewBox}" width="36" height="36" role="img" aria-label="AgenticPages" focusable="false">${markBody()}</svg>`;

const CSS = `
:root{color-scheme:light dark;--bg:#fafaf9;--fg:#1c1917;--muted:#57534e;--card:#fff;--line:#e7e5e4;--err:#dc2626;--accent:${BRAND_INK};--accent-fg:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#0c0a09;--fg:#fafaf9;--muted:#a8a29e;--card:#1c1917;--line:#292524;--err:#f87171;--accent:${BRAND_ACCENT};--accent-fg:${BRAND_INK}}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:32px 28px}
.logo{display:block;margin-bottom:18px}
@media (prefers-color-scheme:dark){.logo>rect{fill:#fff}.logo>g>g{fill:${BRAND_INK}}}
h1{font-size:1.35rem;line-height:1.25;margin:0 0 8px}
p{margin:0 0 16px;color:var(--muted)}
label{display:block;font-size:.875rem;font-weight:600;margin-bottom:6px}
input{width:100%;font:inherit;padding:10px 12px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--fg)}
input:focus-visible,button:focus-visible,a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
button,.btn{font:inherit;font-weight:600;display:inline-block;margin-top:14px;padding:10px 16px;border-radius:8px;border:0;background:var(--accent);color:var(--accent-fg);cursor:pointer;text-decoration:none}
button[disabled]{opacity:.6;cursor:default}
.link{background:none;color:var(--accent);padding:0;margin-top:12px;font-weight:500;text-decoration:underline}
.status{min-height:1.5em;margin:12px 0 0;font-size:.875rem;color:var(--muted)}
.status.err{color:var(--err)}
.foot{margin:22px 0 0;font-size:.8125rem}
.foot a{color:var(--muted)}
[hidden]{display:none!important}
`;

type PageOptions = { title: string; body: string; nonce?: string; script?: string };

/** Render a standalone page with its optional script and nonce. */
export function pageLayout({ title, body, nonce, script }: PageOptions): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style${nonce ? ` nonce="${nonce}"` : ""}>${CSS}</style></head>
<body><main>${LOGO}${body}</main>${script ? `<script nonce="${nonce}">${script}</script>` : ""}</body></html>`;
}

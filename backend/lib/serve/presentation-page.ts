import { escapeHtml } from "./escape-html";

/** Wrapper that shows a PowerPoint file in Microsoft's viewer. The file link is signed and short-lived. */
export function presentationPage(opts: {
  title: string;
  embedUrl: string;
  downloadUrl: string;
}): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(opts.title)}</title>
<style>html,body{margin:0;height:100%;background:#111}iframe{border:0;width:100%;height:100%;display:block}.dl{position:fixed;right:12px;bottom:12px;background:#fff;color:#111;font:600 14px system-ui;padding:8px 12px;border-radius:8px;text-decoration:none}</style></head>
<body><iframe src="${escapeHtml(opts.embedUrl)}" title="${escapeHtml(opts.title)}" allowfullscreen></iframe><a class="dl" href="${escapeHtml(opts.downloadUrl)}" download>Download</a></body></html>`;
}

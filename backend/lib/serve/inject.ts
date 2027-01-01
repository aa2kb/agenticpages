/**
 * Adds our own markup (the page viewer's frame script) to an HTML page while serving. The page in storage is never
 * changed. Owners can no longer add their own head or body snippets.
 * A small scanner finds the real `</head>` and `</body>` tags: it skips comments and the contents of script, style,
 * textarea and title, so a `</body>` inside a script string is not mistaken for the tag.
 * (HTMLRewriter would also work in the Worker, but it isn't available in the Node test runner, and one code path
 * that tests cover is safer than two.)
 */

const RAW_TEXT = ["script", "style", "textarea", "title"];

type Found = { headClose: number; bodyClose: number; headOpenEnd: number };

function scan(html: string): Found {
  let headClose = -1;
  let bodyClose = -1;
  let headOpenEnd = -1;
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) break;
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)/.exec(html.slice(lt, lt + 40));
    if (!m) {
      i = lt + 1;
      continue;
    }
    const closing = m[1] === "/";
    const name = m[2]!.toLowerCase();
    const gt = html.indexOf(">", lt);
    if (gt === -1) break;
    if (closing && name === "head" && headClose === -1) headClose = lt;
    if (closing && name === "body") bodyClose = lt; // the last one wins
    if (!closing && name === "head" && headOpenEnd === -1) headOpenEnd = gt + 1;
    i = gt + 1;
    if (!closing && RAW_TEXT.includes(name) && !html.slice(lt, gt).endsWith("/")) {
      const re = new RegExp(`</${name}\\s*>`, "i");
      const rest = re.exec(html.slice(i));
      i = rest ? i + rest.index : html.length;
    }
  }
  return { headClose, bodyClose, headOpenEnd };
}

/** The page with `head` added before </head> and `body` before </body>. Empty strings change nothing. */
export function injectSnippets(html: string, head: string, body: string): string {
  if (!head && !body) return html;
  const { headClose, bodyClose, headOpenEnd } = scan(html);
  let out = html;
  // Insert the later position first so the earlier index stays valid.
  if (body) {
    const at = bodyClose === -1 ? out.length : bodyClose;
    out = out.slice(0, at) + body + out.slice(at);
  }
  if (head) {
    const at = headClose === -1 ? (headOpenEnd !== -1 ? headOpenEnd : 0) : headClose;
    out = out.slice(0, at) + head + out.slice(at);
  }
  return out;
}

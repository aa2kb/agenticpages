import { runInNewContext } from "node:vm";

import type { Harness } from "./harness";

const origin = "https://app.agenticpages.test";
const path = "/api/reader/invite";

/** The parts of a page element that the invitation script uses. */
class FakeElement extends EventTarget {
  hidden = false;
  disabled = false;
  textContent = "";
  value = "";
  focused = 0;
  readonly #button = { disabled: false };
  focus(): void {
    this.focused++;
  }
  querySelector(): { disabled: boolean } {
    return this.#button;
  }
}

/** What one tab keeps between two loads of the page. */
export type Tab = { storage: Map<string, string>; replaced: string[]; requests: string[] };
export const newTab = (): Tab => ({ storage: new Map(), replaced: [], requests: [] });
export type OpenedPage = {
  element: (id: string) => FakeElement;
  act: (id: string, event: "submit" | "click") => void;
};

function tabGlobals(harness: Harness, tab: Tab, hash: string): Record<string, unknown> {
  return {
    location: { hash, pathname: path, replace: (url: string) => void tab.replaced.push(url) },
    history: { replaceState: (_: null, __: string, url: string) => void tab.requests.push(url) },
    sessionStorage: {
      getItem: (key: string) => tab.storage.get(key) ?? null,
      setItem: (key: string, value: string) => void tab.storage.set(key, value),
      removeItem: (key: string) => void tab.storage.delete(key),
    },
    fetch: async (url: string, init: { headers: Record<string, string>; body: string }) => {
      tab.requests.push(`POST ${url}`);
      const headers = { ...init.headers, origin };
      const { data, status } = await harness.post(url, { headers, body: init.body });
      return Response.json(data, { status });
    },
  };
}

/** Run the served page’s own script against the Worker, with only the page’s own elements. */
export async function openInBrowser(harness: Harness, tab: Tab, hash = ""): Promise<OpenedPage> {
  const html = String((await harness.get(path)).data);
  const script = /<script nonce="[^"]+">([\s\S]+)<\/script>/.exec(html)?.[1] ?? "";
  const elements = new Map<string, FakeElement>();
  for (const [, id = "", hidden] of html.matchAll(/ id="([^"]+)"( hidden)?/g)) {
    elements.set(id, Object.assign(new FakeElement(), { hidden: Boolean(hidden) }));
  }
  const element = (id: string): FakeElement => {
    const found = elements.get(id);
    if (!found) throw new Error(`The page has no element ${id}`);
    return found;
  };
  const document = Object.assign(new EventTarget(), {
    visibilityState: "visible",
    getElementById: element,
  });
  runInNewContext(script, { ...tabGlobals(harness, tab, hash), document });
  const act = (id: string, event: string): void => {
    element(id).dispatchEvent(new Event(event, { cancelable: true }));
  };
  return { element, act };
}

import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";

import type { ServeHarness } from "./testkit";
import { fetchHost } from "./testkit";

type Message = { source: object; origin: string; data: { type: string; path: string } };
type OpenShell = {
  /** What the reader's frame was given in its fragment. */
  entry: URLSearchParams;
  /** The address bar after the reader's frame reports where it is. */
  report: (path: string) => string;
};

const scriptIn = (html: string): string => {
  const script = /<script[^>]*>([^]*)<\/script>/.exec(html)?.[1];
  assert.ok(script);
  return script;
};

/** Load a page's viewer address and run its script as a browser would. */
export async function openShell(harness: ServeHarness, address: string): Promise<OpenShell> {
  const location = new URL(address);
  const { text } = await fetchHost(harness, location.hostname, {
    path: location.pathname + location.search,
    headers: { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" },
  });
  const viewer = { src: "", contentWindow: {} };
  const listeners: ((message: Message) => void)[] = [];
  runInNewContext(scriptIn(text), {
    URL,
    URLSearchParams,
    location,
    document: { querySelector: () => viewer },
    history: {
      replaceState: (_state: unknown, _title: string, next: string) => {
        location.href = new URL(next, location).href;
      },
    },
    addEventListener: (_type: string, listener: (message: Message) => void) => {
      listeners.push(listener);
    },
  });
  const { origin, hash } = new URL(viewer.src);
  return {
    entry: new URLSearchParams(hash.slice(1)),
    report: (path) => {
      const data = { type: "ap:location", path };
      for (const listener of listeners) listener({ source: viewer.contentWindow, origin, data });
      return location.href;
    },
  };
}

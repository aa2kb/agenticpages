import { expect, it, vi } from "vitest";

import { newTab, openInBrowser } from "../../support/invitation-browser";
import { mailedCode } from "../../support/invitation-mail";
import { createInvitationsFixture } from "../../support/invitations-fixture";

const email = "guest@example.org";

it("serves an accessible page that works without outside resources", async () => {
  const { h: harness } = await createInvitationsFixture();
  const page = await harness.get("/api/reader/invite");
  const html = String(page.data);
  expect(html).toContain('<label for="code">6-digit code</label>');
  expect(html).toContain('inputmode="numeric" autocomplete="one-time-code"');
  expect(html).toMatch(/id="error"[^>]*role="alert"/);
  expect(html).toMatch(/id="intro" role="status"/);
  expect(html).not.toMatch(/type="email"|https?:\/\/(?!www\.w3\.org)/);
  expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
});

it("sends the code only when asked, explains a wrong one and opens with the right one", async () => {
  const { h: harness, site, send, secret } = await createInvitationsFixture();
  await send();
  const tab = newTab();
  const page = await openInBrowser(harness, tab, `#${secret()}`);
  const { element, act } = page;
  await vi.waitFor(() => expect(element("send").hidden).toBe(false));
  expect(tab.requests).toEqual(["/api/reader/invite", "POST /api/reader/invite"]);
  expect(harness.sent).toHaveLength(1);
  expect(element("intro").textContent).toContain("g•••@e•••.org");
  act("send", "submit");
  await vi.waitFor(() => expect(element("enter").hidden).toBe(false));
  expect(element("send").hidden).toBe(true);
  expect(element("code").focused).toBe(1);
  const code = mailedCode(harness.sent, email);
  element("code").value = "12";
  act("enter", "submit");
  await vi.waitFor(() => expect(element("error").textContent).toBe("Enter the 6-digit code"));
  element("code").value = code === "000000" ? "111111" : "000000";
  act("enter", "submit");
  await vi.waitFor(() =>
    expect(element("error").textContent).toBe("That code is wrong or has expired"),
  );
  expect(tab.replaced).toEqual([]);
  element("code").value = ` ${code.slice(0, 3)} ${code.slice(3)}`;
  act("enter", "submit");
  await vi.waitFor(() => expect(tab.replaced).toEqual([site.viewerUrl]));
  expect(tab.storage.size).toBe(0);
});

it("goes on after a phone reloads the tab, and ends when the link is replaced", async () => {
  const { h: harness, send, secret } = await createInvitationsFixture();
  await send();
  const tab = newTab();
  const first = await openInBrowser(harness, tab, `#${secret()}`);
  await vi.waitFor(() => expect(first.element("send").hidden).toBe(false));
  const again = await openInBrowser(harness, tab);
  await vi.waitFor(() => expect(again.element("send").hidden).toBe(false));
  again.act("have", "click");
  expect(again.element("enter").hidden).toBe(false);
  await send();
  again.act("again", "click");
  await vi.waitFor(() =>
    expect(again.element("intro").textContent).toBe(
      "This invitation is no longer available. Ask the sender for a new link.",
    ),
  );
  expect(again.element("enter").hidden).toBe(true);
  expect(tab.storage.size).toBe(0);
});

it("says in the email that the link needs the code sent to this address", async () => {
  const { h: harness, send } = await createInvitationsFixture();
  await send();
  const line =
    "This personal link works once within 24 hours, and only together with a code we send to guest@example.org.";
  expect(harness.sent[0]?.text).toContain(line);
  expect(harness.sent[0]?.html).toContain(line);
});

import { describe, expect, it, vi } from "vitest";

import { pageInvites, workspaces } from "../../db/schema";
import { makeHarness, viewerProofIn } from "../support/helpers";
import { readLogLine } from "../support/read-log-line";
import { fetchHost, makeServeHarness, seedSite } from "../support/testkit";

const path = "/api/reader/invite";
const app = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };
const email = "guest@example.org";
async function setup(accessLevel = "private") {
  const h = makeHarness();
  const { key } = await h.user("owner@company.test");
  const ws = (await h.call("POST", "/api/workspaces", { key, json: { name: "Demo" } })).data
    .workspace;
  const create = async (name: string) =>
    (await h.call("POST", "/api/sites", { key, json: { workspaceId: ws.id, name, accessLevel } }))
      .data.site;
  const site = await create("Demo page");
  const base = `/api/sites/${site.id}`;
  const send = (emails = [email], role = "comment") =>
    h.call("POST", `${base}/shares/send`, { key, json: { emails, role } });
  const secret = () => h.sent.at(-1)!.text.split("/invite#")[1]!.slice(0, 43);
  const open = (token = secret()) => h.call("POST", path, { headers: app, json: { token } });
  const enter = async () => {
    const res = await open();
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    expect(res.data.viewerUrl).toBe(site.viewerUrl);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    return { ...app, cookie: cookie.split(";")[0]! };
  };
  return { h, key, ws, site, base, send, secret, open, enter, create };
}

describe("personal email links", () => {
  it.each(["private", "gated", "public"])(
    "opens %s with comment rights for exactly one page",
    async (mode) => {
      const { h, key, site, base, send, secret, open, enter, create } = await setup(mode);
      const result = await send();
      expect(result.data.results[0]).toMatchObject({ email, status: "sent" });
      expect(JSON.stringify(result.data)).not.toContain(secret());
      expect(JSON.stringify(await h.db.select().from(pageInvites))).not.toContain(secret());
      const landing = await h.call("GET", path);
      expect(landing.status).toBe(200);
      const nonce = /style-src 'nonce-([^']+)'/.exec(
        landing.headers.get("content-security-policy")!,
      )![1];
      expect(landing.data).toContain(`<style nonce="${nonce}">`);
      expect(landing.data).toContain('fill="#FF5C35"');
      expect(landing.data).not.toMatch(/<(img|link) |<script [^>]*src=/);
      expect(landing.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(landing.headers.get("referrer-policy")).toBe("no-referrer");
      expect((await h.call("POST", path, { json: { token: secret() } })).status).toBe(403);
      const headers = await enter();
      expect((await open()).status).toBe(400);
      const view = () => h.call("GET", `/api/view/${site.subdomain}`, { headers });
      expect((await view()).data).toMatchObject({
        access: "allow",
        me: { email },
        comments: { canComment: true },
      });
      const other = await create("Another page");
      await h.call("POST", `/api/sites/${other.id}/shares`, {
        key,
        json: { email, notify: false },
      });
      expect(
        (await h.call("GET", `/api/view/${other.subdomain}`, { headers })).data.me.email,
      ).toBeNull();
      expect((await h.call("GET", `${base}/shares`, { headers })).status).toBe(401);
      const post = () => h.call("POST", `${base}/comments`, { headers, json: { body: "Ready" } });
      expect((await post()).status).toBe(201);
      const patch = await h.call("PATCH", `${base}/access`, {
        key,
        json: { commentsEnabled: false },
      });
      expect(patch.data.site).toMatchObject({ accessLevel: mode, commentsEnabled: false });
      expect((await post()).status).toBe(403);
      expect((await view()).data.comments).toMatchObject({ enabled: false, canComment: false });
      await h.call("DELETE", `${base}/shares/${result.data.results[0].share.id}`, { key });
      expect((await view()).data.me.email).toBeNull();
    },
  );

  it("deduplicates, resends without elevating, and revokes on logout", async () => {
    const { h, site, send, secret, open, enter } = await setup();
    await send([email, email.toUpperCase(), "other@example.org"], "view");
    expect(h.sent).toHaveLength(2);
    const old = h.sent
      .find((m) => m.to === email)!
      .text.split("#")[1]!
      .slice(0, 43);
    expect((await send()).data.results[0].share.role).toBe("view");
    expect((await open(old)).status).toBe(400);
    const headers = await enter();
    const view = () => h.call("GET", `/api/view/${site.subdomain}`, { headers });
    expect((await view()).data.comments.canComment).toBe(false);
    expect((await h.call("POST", "/api/reader/logout", { headers })).status).toBe(200);
    expect((await view()).data.access).toBe("sign_in");
    await send();
    await h.db.update(pageInvites).set({ expiresAt: new Date(0) });
    expect((await open(secret())).status).toBe(400);
  });

  it("fails closed for permissions, invalid addresses, disabled clients and failed mail", async () => {
    const { h, base, send, open } = await setup();
    expect(
      (
        await h.call("POST", `${base}/shares/send`, {
          key: (await h.user()).key,
          json: { emails: [email] },
        })
      ).status,
    ).toBe(404);
    expect((await send(["incomplete"])).status).toBe(400);
    expect((await send(Array(51).fill(email))).status).toBe(400);
    await send();
    await h.db.update(workspaces).set({ clientAccess: false });
    expect((await open()).status).toBe(400);
    expect((await send()).data.results[0].status).toBe("skipped");
    await h.db.update(workspaces).set({ clientAccess: true });
    h.env.EMAIL_MONTHLY_CAP = "0";
    expect((await send()).data.results[0]).toMatchObject({ status: "failed", share: { email } });
    expect(h.sent).toHaveLength(1);
  });

  it("isolates failures in a batch and can retry only the affected share", async () => {
    const { h, send, base, key, open } = await setup();
    const mailbox = h.env.EMAIL;
    h.env.EMAIL = {
      send: async (mail: Parameters<typeof mailbox.send>[0]) => {
        if (mail.to === email) throw new Error("Delivery unavailable");
        return mailbox.send(mail);
      },
    } as typeof mailbox;
    const batch = await send([email, "second@example.org", email.toUpperCase()]);
    expect(batch.data.results).toMatchObject([
      { email, status: "failed", share: { email } },
      { email: "second@example.org", status: "sent" },
    ]);
    expect(h.sent).toHaveLength(1);
    expect((await open()).status).toBe(200);
    h.env.EMAIL = mailbox;
    expect((await send()).data.results[0]).toMatchObject({
      status: "sent",
      share: { id: batch.data.results[0].share.id },
    });
    expect((await h.call("GET", `${base}/shares`, { key })).data.shares).toHaveLength(2);
  });

  it("logs why an email was not sent, without the address, link or provider message", async () => {
    const { h, send } = await setup();
    const print = vi.spyOn(console, "log").mockReturnValue();
    const entry = { level: "warn", operation: "page_invite.send", share: "sh", traceId: "req" };
    const notSent = (step: string, code: string) => {
      expect(print).toHaveBeenCalledTimes(1);
      expect(readLogLine(print.mock.calls[0]?.[0])).toEqual({ ...entry, code, step });
      print.mockClear();
    };
    const mailbox = h.env.EMAIL;
    try {
      for (let i = 0; i < 5; i++) expect((await send()).data.results[0].status).toBe("sent");
      expect(print).not.toHaveBeenCalled();
      expect((await send()).data.results[0].status).toBe("failed");
      notSent("recipient_limit", "rate_limited");
      for (const [error, code] of [
        [Object.assign(new Error(`Rejected ${email}`), { code: "E_FIXTURE" }), "E_FIXTURE"],
        [Object.assign(new Error("Rejected"), { code: `to ${email}` }), "Error"],
        [new Error(`Rejected ${email}`), "Error"],
      ] as const) {
        h.env.EMAIL = {
          send: async () => {
            throw error;
          },
        };
        expect((await send(["second@example.org"])).data.results[0].status).toBe("failed");
        notSent("send_email", code);
      }
      h.env.EMAIL = mailbox;
      h.env.EMAIL_MONTHLY_CAP = "0";
      expect((await send(["third@example.org"])).data.results[0].status).toBe("failed");
      notSent("send_email", "email_limit_reached");
    } finally {
      print.mockRestore();
    }
  });

  it("counts all visited pages, preserves role and limits workspace profiles to admins", async () => {
    const { h, base, key, site, create, ws, send, enter } = await setup();
    await send();
    const headers = await enter();
    await h.call("GET", `/api/view/${site.subdomain}`, { headers });
    await h.call("POST", `${base}/comments`, { headers, json: { body: "Review" } });
    const other = await create("Plan");
    await h.call("POST", `/api/sites/${other.id}/shares`, { key, json: { email } });
    const token = h.sent.at(-1)!.text.split("#")[1]!.slice(0, 43);
    const next = await h.call("POST", path, { headers, json: { token } });
    await h.call("GET", `/api/view/${other.subdomain}`, {
      headers: { cookie: next.headers.get("set-cookie")!.split(";")[0]! },
    });
    const list = `/api/workspaces/${ws.id}/visitors`;
    expect((await h.call("GET", list, { key })).data.stats.pagesViewed).toBe(2);
    const url = `${list}/${encodeURIComponent(email)}`;
    const profile = (await h.call("GET", url, { key })).data;
    expect(profile.pages).toHaveLength(2);
    expect(profile.pages[0]).toMatchObject({ role: "comment", views: 1 });
    expect(profile.recentComments[0].body).toBe("Review");
    expect((await h.call("GET", url, { headers })).status).toBe(401);
  });

  it("lets only one simultaneous exchange succeed and never switches another signed-in guest", async () => {
    const { send, open, h, secret } = await setup();
    await send();
    const results = await Promise.all([open(), open()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    const cookie = results
      .find((r) => r.status === 200)!
      .headers.get("set-cookie")!
      .split(";")[0]!;
    await send(["someone@example.org"]);
    expect(
      (await h.call("POST", path, { headers: { ...app, cookie }, json: { token: secret() } }))
        .status,
    ).toBe(409);
    expect((await open()).status).toBe(200);
  });

  it("does not grant owner or team powers when the page link goes to a manager", async () => {
    const { site, send, enter, h, base } = await setup();
    await send(["owner@company.test"]);
    const headers = await enter();
    expect(
      (await h.call("GET", `/api/view/${site.subdomain}`, { headers })).data.comments
        .canSeeInternal,
    ).toBe(false);
    expect(
      (await h.call("PATCH", `${base}/access`, { headers, json: { accessLevel: "public" } }))
        .status,
    ).toBe(401);
    expect(
      (
        await h.call("POST", `${base}/comments`, {
          headers,
          json: { internal: true, body: "Team" },
        })
      ).status,
    ).toBe(403);
  });

  it.each([true, false])(
    "invalidates embedded content at logout (source host enabled %s)",
    async (source) => {
      const h = makeServeHarness({ SOURCE_SITES: source ? "acme" : "" });
      const { site, owner } = await seedSite(h, {
        access: "gated",
        files: { "index.html": "Sample content" },
      });
      const { key } = await h.user(owner.email);
      await h.call("POST", `/api/sites/${site.id}/shares/send`, {
        key,
        json: { emails: [email] },
      });
      const token = h.sent[0]!.text.split("/invite#")[1]!.slice(0, 43);
      const session = await h.call("POST", path, { headers: app, json: { token } });
      const headers = { ...app, cookie: session.headers.get("set-cookie")!.split(";")[0]! };
      const shell = await fetchHost(h, "acme.agenticpages.test", "/", {
        headers: { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" },
      });
      const proof = source ? viewerProofIn(shell.text) : "";
      const view = await h.call("GET", "/api/view/acme", {
        headers: { ...headers, "X-AP-Viewer-Proof": proof },
      });
      const frame = {
        "sec-fetch-dest": "iframe",
        "sec-fetch-mode": "navigate",
        referer: `${app.origin}/`,
      };
      const url = new URL(view.data.frameUrl);
      const init = await fetchHost(h, url.hostname, url.pathname + url.search, { headers: frame });
      const cookie = init.headers.get("set-cookie")!.split(";")[0]!;
      const read = () =>
        fetchHost(h, url.hostname, "/index.html", { headers: { ...frame, cookie } });
      expect((await read()).text).toContain("Sample content");
      await h.call("POST", "/api/reader/logout", { headers });
      expect((await read()).text).not.toContain("Sample content");
    },
  );
});

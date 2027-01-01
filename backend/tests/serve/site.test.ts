import { describe, expect, it } from "vitest";

import { sessions } from "../../db/schema";
import { sha256Hex } from "../../lib/helpers/hash";
import { addDomain, fetchHost, makeServeHarness, seedSite } from "../support/testkit";
import type { ServeHarness } from "../support/testkit";

const HOST = "acme.agenticpages.test";
const page = (inner = "hi") =>
  `<!doctype html><html><head><title>t</title></head><body>${inner}</body></html>`;

describe("serving paths", () => {
  it("serves the default page, exact files, .html fallback and directory indexes", async () => {
    const h = makeServeHarness();
    await seedSite(h, {
      files: {
        "index.html": page("home"),
        "about.html": page("about"),
        "docs/index.html": page("docs"),
        "app.js": "console.log(1)",
        "style.css": "a{}",
      },
    });
    expect((await fetchHost(h, HOST, "/")).text).toContain("home");
    expect((await fetchHost(h, HOST, "/about")).text).toContain("about");
    expect((await fetchHost(h, HOST, "/about.html")).text).toContain("about");
    expect((await fetchHost(h, HOST, "/docs/")).text).toContain("docs");
    const js = await fetchHost(h, HOST, "/app.js");
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect((await fetchHost(h, HOST, "/style.css")).headers.get("content-type")).toBe(
      "text/css; charset=utf-8",
    );
  });

  it("redirects a folder without its trailing slash and never lists directories", async () => {
    const h = makeServeHarness();
    await seedSite(h, {
      files: { "index.html": page(), "docs/index.html": page("docs"), "docs/a.txt": "a" },
    });
    const r = await fetchHost(h, HOST, "/docs?x=1");
    expect(r.status).toBe(301);
    expect(r.headers.get("location")).toBe("/docs/?x=1");
    expect((await fetchHost(h, HOST, "/docs/a.txt/")).status).toBe(404);
    const noIndex = makeServeHarness();
    await seedSite(noIndex, { files: { "index.html": page(), "assets/a.txt": "a" } });
    expect((await fetchHost(noIndex, HOST, "/assets/")).status).toBe(404);
  });

  it("uses the default page from the version, then index.html", async () => {
    const h = makeServeHarness();
    await seedSite(h, {
      files: { "start.html": page("start"), "index.html": page("index") },
      defaultPage: "start.html",
    });
    expect((await fetchHost(h, HOST, "/")).text).toContain("start");
  });

  it("answers an unknown path with the site's own 404.html, or the branded 404", async () => {
    const own = makeServeHarness();
    await seedSite(own, { files: { "index.html": page(), "404.html": page("custom missing") } });
    const r = await fetchHost(own, HOST, "/nope");
    expect(r.status).toBe(404);
    expect(r.text).toContain("custom missing");

    const plain = makeServeHarness();
    await seedSite(plain);
    const b = await fetchHost(plain, HOST, "/nope");
    expect(b.status).toBe(404);
    expect(b.text).toContain("Page not found");
    expect(b.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects path tricks with a 404 or 400, never a file", async () => {
    const h = makeServeHarness();
    await seedSite(h, { files: { "index.html": page(), ".env": "SECRET" } });
    for (const p of ["/../etc/passwd", "/%2e%2e/x", "/%00", "/.env"]) {
      const r = await fetchHost(h, HOST, p);
      expect([400, 404], p).toContain(r.status);
      expect(r.text).not.toContain("SECRET");
    }
    expect((await fetchHost(h, HOST, "/%E0%A4%A")).status).toBe(400);
  });

  it("shows the nothing-published page for a site without an active version", async () => {
    const h = makeServeHarness();
    await seedSite(h, { noVersion: true });
    const r = await fetchHost(h, HOST, "/");
    expect(r.status).toBe(404);
    expect(r.text).toContain("Nothing published yet");
  });

  it("answers other methods with 405", async () => {
    const h = makeServeHarness();
    await seedSite(h);
    const r = await fetchHost(h, HOST, "/", { method: "POST", body: "x" });
    expect(r.status).toBe(405);
    expect(r.headers.get("allow")).toBe("GET, HEAD");
  });
});

describe("caching, conditional and range requests", () => {
  it("sends a strong ETag and answers 304", async () => {
    const h = makeServeHarness();
    await seedSite(h);
    const first = await fetchHost(h, HOST, "/");
    const etag = first.headers.get("etag")!;
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
    expect(first.headers.get("cache-control")).toBe("public, no-cache");
    const again = await fetchHost(h, HOST, "/", { headers: { "if-none-match": etag } });
    expect(again.status).toBe(304);
    expect(again.text).toBe("");
    expect(
      (await fetchHost(h, HOST, "/", { headers: { "if-none-match": '"other"' } })).status,
    ).toBe(200);
  });

  it("HEAD returns the headers without a body", async () => {
    const h = makeServeHarness();
    await seedSite(h);
    const r = await fetchHost(h, HOST, "/", { method: "HEAD" });
    expect(r.status).toBe(200);
    expect(Number(r.headers.get("content-length"))).toBeGreaterThan(0);
    expect(r.text).toBe("");
  });

  it("supports byte ranges, open ranges, suffix ranges and rejects bad ones", async () => {
    const h = makeServeHarness();
    await seedSite(h, { files: { "index.html": page(), "data.txt": "0123456789" } });
    const a = await fetchHost(h, HOST, "/data.txt", { headers: { range: "bytes=2-4" } });
    expect(a.status).toBe(206);
    expect(a.text).toBe("234");
    expect(a.headers.get("content-range")).toBe("bytes 2-4/10");
    expect((await fetchHost(h, HOST, "/data.txt", { headers: { range: "bytes=7-" } })).text).toBe(
      "789",
    );
    expect((await fetchHost(h, HOST, "/data.txt", { headers: { range: "bytes=-3" } })).text).toBe(
      "789",
    );
    const bad = await fetchHost(h, HOST, "/data.txt", { headers: { range: "bytes=50-60" } });
    expect(bad.status).toBe(416);
    expect(bad.headers.get("content-range")).toBe("bytes */10");
  });
});

describe("hosts", () => {
  it("answers reserved labels and unknown sites with the branded 404", async () => {
    const h = makeServeHarness();
    await seedSite(h);
    for (const host of [
      "admin.agenticpages.test",
      "api.agenticpages.test",
      "nobody.agenticpages.test",
    ]) {
      const r = await fetchHost(h, host, "/");
      expect(r.status, host).toBe(404);
      expect(r.text).toContain("Page not found");
    }
  });

  it("answers a reserved label even when a site row has that subdomain", async () => {
    const h = makeServeHarness();
    await seedSite(h, { subdomain: "mail" });
    expect((await fetchHost(h, "mail.agenticpages.test", "/")).status).toBe(404);
  });

  it("does not serve a deleted site", async () => {
    const h = makeServeHarness();
    await seedSite(h, { status: "deleted" });
    expect((await fetchHost(h, HOST, "/")).status).toBe(404);
  });

  it("serves a custom host only when it is approved, active and not removed", async () => {
    const h = makeServeHarness();
    const { site } = await seedSite(h);
    await addDomain(h, site.id, "www.customer.example");
    await addDomain(h, site.id, "pending.customer.example", { approvalStatus: "pending_approval" });
    await addDomain(h, site.id, "dns.customer.example", { dnsStatus: "pending" });
    await addDomain(h, site.id, "ssl.customer.example", { sslStatus: "pending" });
    await addDomain(h, site.id, "gone.customer.example", { deletedByUser: true });
    expect((await fetchHost(h, "www.customer.example", "/")).text).toContain("hello");
    for (const host of [
      "pending.customer.example",
      "dns.customer.example",
      "ssl.customer.example",
      "gone.customer.example",
      "unknown.customer.example",
    ]) {
      expect((await fetchHost(h, host, "/")).status, host).toBe(404);
    }
  });

  it("serves a platform alias from the domains table", async () => {
    const h = makeServeHarness();
    const { site } = await seedSite(h);
    await addDomain(h, site.id, "alias.agenticpages.test");
    expect((await fetchHost(h, "alias.agenticpages.test", "/")).text).toContain("hello");
  });

  it("is case-insensitive on the host", async () => {
    const h = makeServeHarness();
    await seedSite(h);
    expect((await fetchHost(h, "ACME.AgenticPages.test", "/")).status).toBe(200);
  });
});

describe("viewer frame", () => {
  const nav = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" };
  const framed = { "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate" };

  it("serves standalone files without redirecting to the app", async () => {
    const h = makeServeHarness();
    await seedSite(h, { files: { "index.html": page(), "deck.pdf": "x" } });
    const r = await fetchHost(h, HOST, "/slides/2?x=1", { headers: nav });
    expect(r.status).toBe(404);
    expect(r.headers.has("location")).toBe(false);
    // Files, scripts and the raw escape hatch are served as they are.
    expect((await fetchHost(h, HOST, "/deck.pdf", { headers: nav })).status).toBe(200);
    expect((await fetchHost(h, HOST, "/?ap_raw=1", { headers: nav })).status).toBe(200);
    expect((await fetchHost(h, HOST, "/")).status).toBe(200);
  });

  it("checks access for direct and frame requests on standalone custom domains", async () => {
    const h = makeServeHarness();
    const { site } = await seedSite(h, { access: "private" });
    const custom = "docs.example.org";
    await addDomain(h, site.id, custom);
    await addDomain(h, site.id, "pending.example.org", { dnsStatus: "pending" });
    const opened = await fetchHost(h, custom, "/", { headers: nav });
    expect(opened.status).toBe(401);
    expect(opened.headers.has("location")).toBe(false);
    expect((await fetchHost(h, custom, "/", { headers: framed })).status).toBe(401);
    expect((await fetchHost(h, "pending.example.org", "/", { headers: nav })).status).toBe(404);
  });

  it("explains a missing home page without listing data files or replacing a custom 404", async () => {
    const h = makeServeHarness();
    await seedSite(h, { files: { "private-name.json": "sample" } });
    const home = await fetchHost(h, HOST, "/", { headers: framed });
    expect(home.status).toBe(404);
    expect(home.text).toContain("No home page published");
    expect(home.text).not.toContain("private-name");
    expect((await fetchHost(h, HOST, "/missing", { headers: framed })).text).toContain(
      "Page not found",
    );
    const own = makeServeHarness();
    await seedSite(own, { files: { "404.html": page("custom missing") } });
    expect((await fetchHost(own, HOST, "/", { headers: framed })).text).toContain("custom missing");
  });

  it("adds the frame script only to HTML loaded in a frame, with its own ETag", async () => {
    const h = makeServeHarness();
    await seedSite(h, { files: { "index.html": page("x"), "a.txt": "</body>" } });
    const plain = await fetchHost(h, HOST, "/");
    expect(plain.text).not.toContain("/__ap/frame.js");
    const inFrame = await fetchHost(h, HOST, "/", { headers: framed });
    expect(inFrame.status).toBe(200);
    expect(inFrame.text.indexOf("/__ap/frame.js")).toBeLessThan(inFrame.text.indexOf("</body>"));
    expect(inFrame.headers.get("etag")).not.toBe(plain.headers.get("etag"));
    expect(inFrame.headers.get("vary")).toContain("sec-fetch-dest");
    expect((await fetchHost(h, HOST, "/a.txt", { headers: framed })).text).toBe("</body>");
  });

  it("serves the frame script, which only talks to the app", async () => {
    const h = makeServeHarness();
    await seedSite(h);
    const r = await fetchHost(h, HOST, "/__ap/frame.js");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("javascript");
    expect(r.text).toContain('"https://app.agenticpages.test"');
  });

  it("no longer adds the old head and body snippets", async () => {
    const h = makeServeHarness();
    await seedSite(h, { head: "<script>HEAD()</script>", body: "<div>BODY</div>" });
    const r = await fetchHost(h, HOST, "/");
    expect(r.text).not.toContain("HEAD()");
    expect(r.text).not.toContain("BODY</div>");
  });

  it("lets only the app frame a private page", async () => {
    const h = makeServeHarness();
    await seedSite(h, { access: "private" });
    const r = await fetchHost(h, HOST, "/", { headers: { accept: "text/html" } });
    expect(r.status).toBe(401);
    expect(r.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'self' https://app.agenticpages.test",
    );
  });
});

describe("security headers", () => {
  it("sets nosniff and a referrer policy, and never a cookie", async () => {
    const h = makeServeHarness();
    await seedSite(h, { files: { "index.html": page(), "x.js": "1" } });
    for (const p of ["/", "/x.js", "/missing"]) {
      const r = await fetchHost(h, HOST, p);
      expect(r.headers.get("x-content-type-options"), p).toBe("nosniff");
      expect(r.headers.get("referrer-policy"), p).toBe("strict-origin-when-cross-origin");
      expect(r.headers.get("set-cookie"), p).toBeNull();
    }
  });

  it("adds a sandbox CSP only when the site is sandboxed", async () => {
    const on = makeServeHarness();
    await seedSite(on, { sandbox: true });
    expect((await fetchHost(on, HOST, "/")).headers.get("content-security-policy")).toMatch(
      /^sandbox allow-scripts/,
    );
    const off = makeServeHarness();
    await seedSite(off);
    expect((await fetchHost(off, HOST, "/")).headers.get("content-security-policy")).toBeNull();
  });
});

describe("analytics", () => {
  it("writes one datapoint for an HTML 200 without cookies or raw IPs", async () => {
    const h = makeServeHarness();
    const { site } = await seedSite(h, {
      analytics: true,
      files: { "index.html": page(), "a.js": "1" },
    });
    await fetchHost(h, HOST, "/", {
      headers: {
        "cf-connecting-ip": "203.0.113.9",
        "user-agent": "UA",
        referer: "https://news.example/story",
      },
    });
    expect(h.hits).toHaveLength(1);
    const p = h.hits[0] as { blobs: string[]; doubles: number[] };
    expect(p.blobs.slice(0, 2)).toEqual([site.id, "/"]);
    expect(p.blobs[3]).toBe("news.example");
    expect(p.doubles).toEqual([1]);
    expect(JSON.stringify(p)).not.toContain("203.0.113.9");
    await fetchHost(h, HOST, "/a.js");
    await fetchHost(h, HOST, "/missing");
    await fetchHost(h, HOST, "/", { method: "HEAD" });
    expect(h.hits).toHaveLength(1);
  });

  it("writes nothing when analytics are off", async () => {
    const h = makeServeHarness();
    await seedSite(h, { analytics: false });
    await fetchHost(h, HOST, "/");
    expect(h.hits).toHaveLength(0);
  });
});

describe("PDF and PowerPoint", () => {
  it("serves a PDF default page inline", async () => {
    const h = makeServeHarness();
    await seedSite(h, {
      files: { "deck.pdf": new Uint8Array([37, 80, 68, 70]) },
      defaultPage: "deck.pdf",
    });
    const r = await fetchHost(h, HOST, "/");
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("content-disposition")).toBe("inline");
  });

  it("wraps a PPTX default page in the Office viewer with a signed file link", async () => {
    const h = makeServeHarness();
    await seedSite(h, { files: { "deck.pptx": "PPTXBYTES" }, defaultPage: "deck.pptx" });
    const r = await fetchHost(h, HOST, "/");
    expect(r.status).toBe(200);
    expect(r.text).toContain("view.officeapps.live.com/op/embed.aspx?src=");
    expect(r.headers.get("content-security-policy")).toContain(
      "frame-src https://view.officeapps.live.com",
    );
    const token = /__ap%2Ffile%3Ftoken%3D([^"&]+)/.exec(r.text)?.[1];
    expect(token).toBeTruthy();
    const file = await fetchHost(h, HOST, `/__ap/file?token=${decodeURIComponent(token!)}`);
    expect(file.status).toBe(200);
    expect(file.text).toBe("PPTXBYTES");
    expect((await fetchHost(h, HOST, "/__ap/file?token=bad")).status).toBe(403);
    expect((await fetchHost(h, HOST, "/__ap/file")).status).toBe(403);
  });

  it("does not accept a file token from another site", async () => {
    const h = makeServeHarness();
    await seedSite(h, { files: { "deck.pptx": "A" }, defaultPage: "deck.pptx" });
    await seedSite(h, {
      subdomain: "other",
      files: { "deck.pptx": "B" },
      defaultPage: "deck.pptx",
    });
    const r = await fetchHost(h, HOST, "/");
    const token = decodeURIComponent(/__ap%2Ffile%3Ftoken%3D([^"&]+)/.exec(r.text)![1]!);
    expect(
      (await fetchHost(h, "other.agenticpages.test", `/__ap/file?token=${token}`)).status,
    ).toBe(403);
  });
});

describe("internal paths", () => {
  it("answers any other /__ap path with 404", async () => {
    const h = makeServeHarness();
    await seedSite(h);
    expect((await fetchHost(h, HOST, "/__ap/secret")).status).toBe(404);
  });
});

// ---------------------------------------------------------------- proof tests (docs/decisions/user-content-domain.md)

describe("user-content domain proofs", () => {
  async function signedInUser(h: ServeHarness) {
    const { user } = await h.user("owner@example.com");
    const value = "cookie-value-for-test";
    await h.db.insert(sessions).values({
      id: await sha256Hex(value),
      userId: user.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    return { user, value };
  }

  it("1. no user-host response carries Set-Cookie", async () => {
    const h = makeServeHarness();
    await seedSite(h, { files: { "index.html": page(), "404.html": page("nf") }, access: "gated" });
    const pub = makeServeHarness();
    await seedSite(pub);
    for (const [harness, path] of [
      [pub, "/"],
      [pub, "/nope"],
      [pub, "/__ap/gate/info"],
      [h, "/"],
      [h, "/__ap/gate/info"],
    ] as const) {
      const r = await fetchHost(harness, HOST, path, {
        headers: { cookie: "__Host-ap_session=x", accept: "text/html" },
      });
      expect(r.headers.get("set-cookie"), path).toBeNull();
    }
  });

  it("2. a session cookie value presented from a user host does not sign anyone in", async () => {
    const h = makeServeHarness();
    const { value } = await signedInUser(h);
    // Wrong host for the cookie: the API only reads the session on the app host.
    for (const name of ["__Host-ap_session", "ap_session"]) {
      const onUserHost = await h.call("GET", "/api/me", {
        host: HOST,
        headers: { cookie: `${name}=${value}` },
      });
      expect(onUserHost.status, name).toBe(401);
    }
    // Same value under the wrong name on the app host.
    expect(
      (await h.call("GET", "/api/me", { headers: { cookie: `ap_session=${value}` } })).status,
    ).toBe(401);
    expect(
      (await h.call("GET", "/api/me", { headers: { cookie: `__Host-ap_session=forged` } })).status,
    ).toBe(401);
    // Control: the real cookie on the app host works.
    expect(
      (await h.call("GET", "/api/me", { headers: { cookie: `__Host-ap_session=${value}` } }))
        .status,
    ).toBe(200);
  });

  it("3. a Clerk JWT never authenticates the API", async () => {
    const h = makeServeHarness();
    await h.user();
    const jwt = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyXzEifQ.sig";
    const attempts: Record<string, string>[] = [
      { authorization: `Bearer ${jwt}` },
      { cookie: `__session=${jwt}` },
      { cookie: `__session=${jwt}`, authorization: `Bearer ${jwt}` },
    ];
    for (const headers of attempts) {
      expect((await h.call("GET", "/api/me", { headers })).status).toBe(401);
      expect((await h.call("GET", "/api/sites", { headers })).status).toBe(401);
    }
  });

  it("4. a state-changing call from a user-host origin is refused", async () => {
    const h = makeServeHarness();
    const { value } = await signedInUser(h);
    const cookie = `__Host-ap_session=${value}`;
    const body = { name: "k" };
    const evil = await h.call("POST", "/api/api-keys", {
      json: body,
      headers: { cookie, origin: "https://evil.agenticpages.test", "x-ap-csrf": "1" },
    });
    expect(evil.status).toBe(403);
    const noHeader = await h.call("POST", "/api/api-keys", {
      json: body,
      headers: { cookie, origin: "https://app.agenticpages.test" },
    });
    expect(noHeader.status).toBe(403);
    const good = await h.call("POST", "/api/api-keys", {
      json: body,
      headers: { cookie, origin: "https://app.agenticpages.test", "x-ap-csrf": "1" },
    });
    expect(good.status).toBe(201);
  });

  it("5. reserved names are never served as sites", async () => {
    const h = makeServeHarness();
    await seedSite(h, { subdomain: "app2" });
    for (const label of ["www2x", "login", "admin", "api", "mail", "docs"]) {
      const r = await fetchHost(h, `${label}.agenticpages.test`, "/");
      expect(r.status, label).toBe(404);
    }
  });

  it("6. the apex and the app host never return an R2 site body", async () => {
    const h = makeServeHarness();
    await seedSite(h, { files: { "index.html": page("SITE BODY"), "a.txt": "SITE BODY" } });
    const calls: string[] = [];
    const real = h.rangeR2.get.bind(h.rangeR2);
    h.rangeR2.get = async (key: string, o?: R2GetOptions) => (calls.push(key), real(key, o));
    const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} };
    const { handleRequest } = await import("../../lib/handle");
    for (const host of ["agenticpages.test", "app.agenticpages.test"]) {
      for (const path of ["/", "/a.txt", "/index.html", "/__ap/file?token=x", "/__ap/gate/info"]) {
        const res = await handleRequest(new Request(`https://${host}${path}`), h.env, ctx);
        expect(res, `${host}${path}`).toBeNull();
      }
    }
    expect(calls).toHaveLength(0);
  });

  it("an API path on a site host is the site's 404, not the API", async () => {
    const h = makeServeHarness();
    await seedSite(h);
    const r = await fetchHost(h, HOST, "/api/health");
    expect(r.status).toBe(404);
    expect(r.text).toContain("Page not found");
  });
});

import { describe, expect, it } from "vitest";
import { files, sites, versions } from "../../db/schema";
import { makeHarness } from "../support/helpers";
import { newId } from "../../lib/helpers/ids";
import { MAX_SNIPPET_BYTES, injectSnippets, validateSnippet } from "../../lib/services/injection";
import { seedSite } from "../support/test-seed";

describe("validateSnippet", () => {
  it("accepts normal snippets", () => {
    expect(validateSnippet("")).toEqual([]);
    expect(validateSnippet('<script async src="https://x.test/a.js"></script>')).toEqual([]);
    expect(validateSnippet("<script>if (a < b && c > d) { document.write('<div>') }</script>")).toEqual([]);
    expect(validateSnippet('<link rel="stylesheet" href="a.css"><meta charset="utf-8"><img src="a.png"><br/><!-- <div> --><div title="a > b"><p>x</p></div>')).toEqual([]);
    expect(validateSnippet("<!doctype html><style>a > b { color: red }</style>")).toEqual([]);
  });

  it("finds unclosed, mismatched and unexpected tags", () => {
    expect(validateSnippet("<div><p>hi</p>")).toEqual(["Unclosed tag: <div>"]);
    expect(validateSnippet("<div></span>")).toContain("Unexpected closing tag: </span>");
    expect(validateSnippet("<div><span></div>")).toContain("Mismatched closing tag: expected </span>, found </div>");
    expect(validateSnippet("</div>")).toEqual(["Unexpected closing tag: </div>"]);
    expect(validateSnippet("<script>x")).toEqual(["Unclosed tag: <script>"]);
    expect(validateSnippet("<div class='a")).toEqual(["Unclosed tag: <div"]);
    expect(validateSnippet("<!-- never closed")).toEqual(["Unclosed comment"]);
  });

  it("limits the size", () => {
    expect(validateSnippet(`<!-- ${"a".repeat(MAX_SNIPPET_BYTES)} -->`)[0]).toMatch(/Too large/);
  });
});

describe("injectSnippets", () => {
  const html = '<!doctype html><html><head lang="x"><title>t</title></head><body><p>hi</p></BODY></html>';
  const on = { headEnabled: true, bodyEnabled: true, headContent: "<b1></b1>", bodyContent: "<b2></b2>" };

  it("puts head content after <head> and body content before </body>", () => {
    const out = injectSnippets(html, on);
    expect(out.indexOf('<head lang="x">')).toBeLessThan(out.indexOf("<b1>"));
    expect(out.indexOf("<b1>")).toBeLessThan(out.indexOf("<title>"));
    expect(out.indexOf("<b2>")).toBeLessThan(out.indexOf("</BODY>"));
    expect(out.indexOf("<p>hi</p>")).toBeLessThan(out.indexOf("<b2>"));
  });

  it("does nothing when off, empty, or the page has no such tags", () => {
    expect(injectSnippets(html, { ...on, headEnabled: false, bodyEnabled: false })).toBe(html);
    expect(injectSnippets(html, { ...on, headContent: "  ", bodyContent: "" })).toBe(html);
    expect(injectSnippets("<p>fragment</p>", on)).toBe("<p>fragment</p>");
    expect(injectSnippets("<header>x</header>", on)).toBe("<header>x</header>");
  });
});

describe("injection routes", () => {
  it("validate, save, read back, and keep what you leave out", async () => {
    const h = makeHarness();
    const owner = await h.user();
    const other = await h.user();
    const site = await seedSite(h, owner.user.id);
    const url = `/api/sites/${site.id}/injection`;

    expect((await h.call("GET", url, { key: other.key })).status).toBe(404);
    expect((await h.call("GET", url)).status).toBe(401);
    expect((await h.call("GET", url, { key: owner.key })).data).toEqual({ settings: { headEnabled: false, bodyEnabled: false }, headContent: "", bodyContent: "" });

    const check = await h.call("POST", `${url}/validate`, { key: owner.key, json: { headContent: "<div>", bodyContent: "<p>ok</p>" } });
    expect(check.data).toEqual({ valid: false, errors: ["head: Unclosed tag: <div>"] });
    expect((await h.call("POST", `${url}/validate`, { key: owner.key, json: {} })).data).toEqual({ valid: true, errors: [] });

    const bad = await h.call("PUT", url, { key: owner.key, json: { headEnabled: true, headContent: "<div></span>" } });
    expect(bad.status).toBe(400);
    expect(bad.data.error.code).toBe("invalid_html");
    expect(bad.data.error.message).toMatch(/^Invalid head HTML: /);

    const saved = await h.call("PUT", url, { key: owner.key, json: { headEnabled: true, headContent: '<script src="a.js"></script>' } });
    expect(saved.data).toEqual({ settings: { headEnabled: true, bodyEnabled: false }, headContent: '<script src="a.js"></script>', bodyContent: "" });
    const more = await h.call("PUT", url, { key: owner.key, json: { bodyEnabled: true, bodyContent: "<p>x</p>" } });
    expect(more.data).toEqual({ settings: { headEnabled: true, bodyEnabled: true }, headContent: '<script src="a.js"></script>', bodyContent: "<p>x</p>" });
    expect((await h.call("GET", url, { key: owner.key })).data).toEqual(more.data);
  });

  it("apply lists the live version's html pages; apply-file checks one", async () => {
    const h = makeHarness();
    const owner = await h.user();
    const site = await seedSite(h, owner.user.id);
    const url = `/api/sites/${site.id}/injection`;
    expect((await h.call("POST", `${url}/apply`, { key: owner.key })).data.error.code).toBe("no_active_version");
    expect((await h.call("POST", `${url}/apply-file`, { key: owner.key, json: { fileKey: "index.html" } })).status).toBe(400);

    const vid = newId("vr");
    await h.db.insert(versions).values({ id: vid, siteId: site.id, version: 1, createdBy: owner.user.id });
    const row = (path: string, contentType: string) => ({ id: newId("fl"), versionId: vid, path, hash: "h", size: 10, contentType });
    await h.db.insert(files).values([row("index.html", "text/html"), row("a/b.htm", "text/html"), row("app.js", "text/javascript")]);
    await h.db.update(sites).set({ activeVersion: 1 });

    const applied = await h.call("POST", `${url}/apply`, { key: owner.key });
    expect(applied.data).toEqual({ files: [{ path: "a/b.htm", size: 10 }, { path: "index.html", size: 10 }], total: 2 });
    expect((await h.call("POST", `${url}/apply-file`, { key: owner.key, json: { fileKey: "index.html" } })).data).toEqual({ success: true, fileKey: "index.html" });
    expect((await h.call("POST", `${url}/apply-file`, { key: owner.key, json: { fileKey: "app.js" } })).data.error.code).toBe("not_html");
    expect((await h.call("POST", `${url}/apply-file`, { key: owner.key, json: { fileKey: "gone.html" } })).status).toBe(404);
  });
});

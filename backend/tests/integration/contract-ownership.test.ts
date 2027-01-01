import { eq } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";

import { siteShares, sites } from "../../db/schema";
import { API_OPS, getDoc, opDoc, expectError, fill } from "../support/contract-helpers";
import type { Harness } from "../support/harness";
import { makeHarness } from "../support/harness";

afterEach(() => vi.restoreAllMocks());
async function checkForeignSite(
  harness: Harness,
  site: { id: string },
  other: { key: string },
): Promise<void> {
  const doc = await getDoc(harness);
  const siteOps = API_OPS.filter(
    (o) => o.path.startsWith("/api/sites/{id}") && o.access === "user",
  );
  expect(siteOps.length).toBeGreaterThan(20);
  for (const op of siteOps) {
    const path =
      fill(op.path, { id: site.id }) + (op.operationId === "previewFile" ? "?path=index.html" : "");
    const media = opDoc(doc, op.operationId).requestBody?.content ?? {};
    let response;
    if (media["multipart/form-data"]) {
      const form = new FormData();
      form.append("files", new Blob(["hi"]), "index.html");
      response = await harness.call(op.method.toUpperCase(), path, {
        key: other.key,
        body: form,
      });
    } else if (media["application/json"]) {
      response = await harness.call(op.method.toUpperCase(), path, {
        key: other.key,
        json: media["application/json"].example ?? {},
      });
    } else {
      response = await harness.call(op.method.toUpperCase(), path, { key: other.key });
    }
    expect(response.status, `${op.operationId} ${JSON.stringify(response.data)}`).toBe(404);
    expectError(response, 404, "not_found");
  }
}
it("answers 404 to every site operation on someone else's site, and changes nothing", async () => {
  const harness = makeHarness();
  const owner = await harness.user("owner@example.com");
  const other = await harness.user("other@example.com");
  const site = (
    await harness.post("/api/sites", { key: owner.key, json: { name: "Owned" } })
  ).field("site");
  await harness.post(`/api/sites/${site.id}/shares`, {
    key: owner.key,
    json: { email: "friend@example.com" },
  });
  const before = JSON.stringify(await harness.db.select().from(sites).where(eq(sites.id, site.id)));
  await checkForeignSite(harness, site, other);
  // Signed-upload PUT with someone else's key.
  expect(
    (
      await harness.put(`/api/sites/${site.id}/versions/0/files/index.html`, {
        key: other.key,
        body: "x",
      })
    ).status,
  ).toBe(404);
  expect(JSON.stringify(await harness.db.select().from(sites).where(eq(sites.id, site.id)))).toBe(
    before,
  );
  expect(
    await harness.db.select().from(siteShares).where(eq(siteShares.siteId, site.id)),
  ).toHaveLength(1);
});

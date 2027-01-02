import { eq } from "drizzle-orm";

import type { Site } from "../../db/schema";
import { sites, workspaces } from "../../db/schema";
import { viewerProofIn } from "./harness";
import { required } from "./required";
import type { ServeHarness } from "./testkit";
import { fetchHost, seedSite } from "./testkit";

/** Bytes that are not valid text, so a changed or decoded file cannot pass as the original. */
export const SLIDES = new Uint8Array([80, 75, 3, 4, 0, 255, 254, 128, 10, 13, 200, 1]);

const reader = "reader@example.org";
const top = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" };
const frame = {
  "sec-fetch-dest": "iframe",
  "sec-fetch-mode": "navigate",
  referer: "https://app.agenticpages.test/",
};

type Deck = { site: Site; ownerKey: string; html: string; address: URL; download: URL };

async function seedDeck(
  harness: ServeHarness,
  label: string,
  file: string,
): Promise<{ site: Site; ownerKey: string }> {
  const { site, owner } = await seedSite(harness, {
    subdomain: label,
    access: "private",
    shares: [reader],
    files: { [file]: SLIDES },
    defaultPage: file,
  });
  await harness.db.insert(workspaces).values({
    id: `ws_${label}`,
    ownerId: owner.id,
    name: label,
    workspaceSubdomain: `team-${label}`,
  });
  await harness.db
    .update(sites)
    .set({ workspaceId: `ws_${label}`, siteSubdomain: label })
    .where(eq(sites.id, site.id));
  return { site, ownerKey: (await harness.user(owner.email)).key };
}

/** Publish a private presentation and open it in the page viewer as an invited reader. */
export async function openPresentation(
  harness: ServeHarness,
  label: string,
  file = "deck.pptx",
): Promise<Deck> {
  const seeded = await seedDeck(harness, label, file);
  const host = `team-${label}.agenticpages.test`;
  const shell = await fetchHost(harness, host, { path: `/${label}`, headers: top });
  const { key } = await harness.user(reader);
  const view = await harness.get(`/api/view/${label}?track=false&path=/`, {
    key,
    headers: { "X-AP-Viewer-Proof": viewerProofIn(shell.text) },
  });
  const ticket = new URL(view.field("frameUrl"));
  const path = ticket.pathname + ticket.search;
  const entered = await fetchHost(harness, ticket.hostname, { path, headers: frame });
  const cookie = required(required(entered.headers.get("set-cookie")).split(";")[0]);
  const { text: html } = await fetchHost(harness, ticket.hostname, {
    path: "/",
    headers: { ...frame, cookie },
  });
  const embed = new URL(required(/<iframe src="([^"]+)"/.exec(html)?.[1]));
  return {
    ...seeded,
    html,
    address: new URL(required(embed.searchParams.get("src"))),
    download: new URL(required(/<a class="dl" href="([^"]+)"/.exec(html)?.[1])),
  };
}

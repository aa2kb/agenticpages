import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { pageInvites, sites } from "../../../db/schema";
import { sha256Hex } from "../../../lib/helpers/hash";
import { validInviteSession } from "../../../lib/serve/access";
import { mailedCode } from "../../support/invitation-mail";
import { createInvitationsFixture } from "../../support/invitations-fixture";

const app = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };
const email = "guest@example.org";

it("ends page sessions that the link alone opened, and lets the invited person back in", async () => {
  const { h: harness, site, send, enter } = await createInvitationsFixture();
  await send();
  const { cookie } = await enter();
  const view = async (headers: { cookie: string }): Promise<unknown> =>
    (await harness.get(`/api/view/${site.subdomain}`, { headers })).data;
  expect(await view({ cookie })).toMatchObject({ access: "allow", me: { email } });

  // Before codes were needed, we stored the plain hash of the same secret.
  const digest = await sha256Hex(cookie.slice(cookie.indexOf("=") + 1));
  const changed = await harness.db
    .update(pageInvites)
    .set({ sessionHash: digest })
    .returning({ id: pageInvites.shareId });
  expect(changed).toHaveLength(1);
  expect(await view({ cookie })).toMatchObject({ access: "sign_in", me: { kind: "anonymous" } });
  const [row] = await harness.db.select().from(sites).where(eq(sites.id, site.id));
  expect(await validInviteSession(harness.db, row!, { email, digest })).toBe(false);

  await harness.post("/api/reader/send-code", { headers: app, json: { email } });
  const json = { email, code: mailedCode(harness.sent, email) };
  const verified = await harness.post("/api/reader/verify", { headers: app, json });
  const signedIn = verified.headers.get("set-cookie")!.split(";")[0]!;
  expect(await view({ cookie: signedIn })).toMatchObject({ access: "allow", me: { email } });
});

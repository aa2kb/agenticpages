import { expect, it } from "vitest";

import { parseJson } from "../../../lib/helpers/parse-json";
import { beforeQuery } from "../../support/before-query";
import { lastCode } from "../../support/gate-session";
import type { Harness } from "../../support/harness";
import { makeHarness } from "../../support/harness";
import { mailedCode } from "../../support/invitation-mail";
import { createInvitationsFixture } from "../../support/invitations-fixture";
import { postAction } from "../../support/post-gate";
import { sortedCopy } from "../../support/sorted-copy";
import { makeServeHarness, seedSite } from "../../support/testkit";

const headers = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };
const email = "guest@example.org";
const COUNTED_TRY = /^update "(?:reader|gate)_codes"/i;

type Answer = { status: number; data: unknown };
type Flow = { harness: Harness; code: string; verify: (code: string) => Promise<Answer> };

async function readerSignIn(): Promise<Flow> {
  const harness = makeHarness();
  await harness.post("/api/reader/send-code", { headers, json: { email } });
  const verify = (code: string): Promise<Answer> =>
    harness.post("/api/reader/verify", { headers, json: { email, code } });
  return { harness, code: mailedCode(harness.sent, email), verify };
}

async function invitation(): Promise<Flow> {
  const { h: harness, send, secret } = await createInvitationsFixture();
  await send();
  const token = secret();
  await harness.post("/api/reader/invite/code", { headers, json: { token } });
  const verify = (code: string): Promise<Answer> =>
    harness.post("/api/reader/invite", { headers, json: { token, code } });
  return { harness, code: mailedCode(harness.sent, email), verify };
}

async function pageGate(): Promise<Flow> {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "gated" });
  await postAction(harness, { action: "send-code" }, { email });
  const verify = async (code: string): Promise<Answer> => {
    const { status, text } = await postAction(harness, { action: "verify-code" }, { email, code });
    return { status, data: parseJson(text) };
  };
  return { harness, code: lastCode(harness), verify };
}

const flows = [
  ["reader sign-in", readerSignIn],
  ["invitation", invitation],
  ["page gate", pageGate],
] as const;

it.each(flows)("%s: answers invalid_code when another request just used it", async (_, start) => {
  const { harness, code, verify } = await start();
  const first: Answer[] = [];
  beforeQuery(harness, COUNTED_TRY, async () => first.push(await verify(code)));
  const second = await verify(code);
  expect(first).toMatchObject([{ status: 200 }]);
  expect(second).toMatchObject({ status: 400, data: { error: { code: "invalid_code" } } });
});

it.each(flows)("%s: counts parallel guesses, then refuses the right code", async (_, start) => {
  const { code, verify } = await start();
  const wrong = code === "000000" ? "111111" : "000000";
  const guesses = await Promise.all(Array.from({ length: 8 }, async () => verify(wrong)));
  const statuses = sortedCopy(guesses.map((guess) => guess.status));
  expect(statuses).toEqual([400, 400, 400, 400, 400, 429, 429, 429]);
  const late = await verify(code);
  expect(late).toMatchObject({ status: 429, data: { error: { code: "too_many_attempts" } } });
});

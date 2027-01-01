import { postAction } from "./post-gate";
import type { Fetched, ServeHarness } from "./testkit";

export const lastCode = (harness: ServeHarness): string =>
  /\b(\d{6})\b/.exec(harness.sent.at(-1)!.subject)![1]!;
export const cookieOf = (response: { headers: Headers }): string =>
  response.headers.get("set-cookie")!.split(";")[0]!;

/** Obtain a verified viewer session through the email challenge. */
export async function signIn(harness: ServeHarness, email: string): Promise<Fetched> {
  await postAction(harness, { action: "send-code" }, { email });
  return postAction(harness, { action: "verify-code" }, { email, code: lastCode(harness) });
}

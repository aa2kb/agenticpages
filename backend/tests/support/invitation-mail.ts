import type { SentEmail } from "./env";
import type { Harness, TestResponse } from "./harness";
import { required } from "./required";

const path = "/api/reader/invite";
const LINK = /\/invite#([\w-]{43})/;
const CODE = /^Your AgenticPages code: (\d{6})$/;

/** The newest email with a personal page link. Code emails may have followed it. */
export function invitationMail(sent: readonly SentEmail[], to?: string): SentEmail {
  return required(sent.findLast((mail) => LINK.test(mail.text) && (!to || mail.to === to)));
}

/** The secret of the newest personal page link. */
export function invitationToken(sent: readonly SentEmail[], to?: string): string {
  return required(LINK.exec(invitationMail(sent, to).text)?.[1]);
}

/** The code in the newest email, which must be a code email to this address. */
export function mailedCode(sent: readonly SentEmail[], to: string): string {
  const mail = required(sent.at(-1));
  if (mail.to !== to) throw new Error(`The newest email went to ${mail.to}`);
  return required(CODE.exec(mail.subject)?.[1]);
}

/** Open a personal link as the invited person does: ask for the code, read it in the mailbox and enter it. */
export async function redeemWithCode(
  harness: Harness,
  token: string,
  headers: Record<string, string>,
): Promise<TestResponse> {
  const sent = await harness.post(`${path}/code`, { headers, json: { token } });
  if (sent.status !== 200) return sent;
  const code = mailedCode(harness.sent, required(harness.sent.at(-1)).to);
  return harness.post(path, { headers, json: { token, code } });
}

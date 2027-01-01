import { sql } from "drizzle-orm";

import { emailQuota } from "../../db/schema";
import type { Db } from "../helpers/db";
import { HttpError } from "../helpers/errors";
import { writeLog } from "../helpers/write-log";
import type { Bindings } from "../types";

export type Mail = { to: string; subject: string; text: string; html?: string };

const DEFAULT_MONTHLY_CAP = 2500;
const monthKey = (d = new Date()): string => d.toISOString().slice(0, 7);

/**
 * Sends one email through Cloudflare Email Service. The paid plan includes 3,000 sends a month, so
 * EMAIL_MONTHLY_CAP (default 2,500) stops us before any extra cost (docs/costs.md).
 * EMAIL_DELIVERY=log records only a simulated delivery in local development. Tests use a recording binding.
 */
export async function sendEmail(
  env: Pick<Bindings, "EMAIL" | "EMAIL_FROM" | "EMAIL_DELIVERY" | "EMAIL_MONTHLY_CAP">,
  db: Db,
  mail: Mail,
): Promise<void> {
  const cap = Number(env.EMAIL_MONTHLY_CAP ?? DEFAULT_MONTHLY_CAP);
  const month = monthKey();
  const [row] = await db
    .insert(emailQuota)
    .values({ month, sent: 1 })
    .onConflictDoUpdate({ target: emailQuota.month, set: { sent: sql`${emailQuota.sent} + 1` } })
    .returning({ sent: emailQuota.sent });
  if ((row?.sent ?? 1) > cap) {
    throw new HttpError(
      503,
      "email_limit_reached",
      "We can't send more email this month. Try again next month or contact support",
    );
  }
  if (env.EMAIL_DELIVERY === "log") {
    writeLog({ level: "info", operation: "email.simulate" });
    return;
  }
  await env.EMAIL.send({
    to: mail.to,
    from: env.EMAIL_FROM,
    subject: mail.subject,
    text: mail.text,
    ...(mail.html ? { html: mail.html } : {}),
  });
}

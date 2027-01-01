import { expect, it, vi } from "vitest";

import { makeHarness } from "../../tests/support/harness";
import { sendEmail } from "./email";

it("records a local delivery without printing the recipient, subject or link", async () => {
  const { db, env, sent } = makeHarness({ EMAIL_DELIVERY: "log" });
  const print = vi.spyOn(console, "log").mockReturnValue();
  try {
    await sendEmail(env, db, {
      subject: "Private invite",
      text: "https://example.test/invite#secret",
      to: "guest@example.test",
    });
    expect(sent).toHaveLength(0);
    const event = { level: "info", operation: "email.simulate", traceId: null };
    expect(print.mock.calls).toStrictEqual([[JSON.stringify(event)]]);
  } finally {
    print.mockRestore();
  }
});

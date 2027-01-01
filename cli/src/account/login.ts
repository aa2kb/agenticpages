import { createApi } from "../client";
import { saveKey } from "../config";
import { accountReplies } from "../replies/account";
import { CliError, UsageError } from "../types";
import type { Api, Ctx } from "../types";

async function saveExistingKey(ctx: Ctx, given: string): Promise<void> {
  const { io, config, out } = ctx;
  // A key you already have: check it, then keep it.
  if (!given.startsWith("ap_")) {
    throw new UsageError("That doesn't look like an AgenticPages key (they start with ap_)");
  }
  const api = createApi(io, { apiUrl: config.apiUrl, key: given });
  const me = await api.request("GET", "/api/me", {
    check: accountReplies.identity,
  });
  const file = await saveKey(io, config.apiUrl, { apiKey: given, email: me.user.email });
  out.data(
    { email: me.user.email, apiUrl: config.apiUrl, savedTo: file },
    () => `Signed in as ${me.user.email}. Key saved to ${file}`,
    () => me.user.email,
  );
}
/** Sign in with an existing key or prompt for a device approval. */
export async function login(ctx: Ctx): Promise<void> {
  const { io, config, out } = ctx;
  const given = ctx.str("key");
  if (given) {
    await saveExistingKey(ctx, given);
    return;
  }

  const anon = createApi(io, { apiUrl: config.apiUrl, key: null });
  const start = await anon.request("POST", "/api/connect/device", {
    check: accountReplies.device,
    json: { clientName: `agenticpages CLI on ${io.hostname}`.slice(0, 60) },
  });
  out.info(`To sign in, open ${out.style.bold(start.verificationUriComplete)}`);
  out.info(
    `and confirm this code: ${out.style.bold(start.userCode)}  (expires in ${Math.round(start.expiresIn / 60)} min)`,
  );
  if (ctx.bool("open") !== false) {
    await io.openUrl(start.verificationUriComplete);
  }
  out.info("Waiting for approval ...");
  await waitForApproval(ctx, anon, start);
}
async function waitForApproval(
  { io, config, out }: Ctx,
  anon: Api,
  start: { deviceCode: string; interval: number; expiresIn: number },
): Promise<void> {
  const interval = Math.max(1, start.interval) * 1000;
  const polls = Math.ceil((start.expiresIn * 1000) / interval) + 1;
  for (let i = 0; i < polls; i++) {
    const res = await anon.request("POST", "/api/connect/device/poll", {
      check: accountReplies.poll,
      json: { deviceCode: start.deviceCode },
      idempotent: true,
    });
    if (res.status === "approved" && res.apiKey) {
      const file = await saveKey(io, config.apiUrl, { apiKey: res.apiKey, email: res.user?.email });
      out.data(
        { email: res.user?.email ?? null, apiUrl: config.apiUrl, savedTo: file },
        () => `Signed in${res.user ? ` as ${res.user.email}` : ""}. Key saved to ${file}`,
        () => res.user?.email ?? "",
      );
      return;
    }
    if (res.status === "denied") {
      throw new CliError("The request was denied in the browser.", { code: "access_denied" });
    }
    if (res.status === "expired") {
      throw new CliError("The code expired before it was approved.", {
        code: "expired",
        hint: "Run `agenticpages login` again.",
      });
    }
    await io.sleep(interval);
  }
  throw new CliError("Timed out waiting for approval.", {
    code: "expired",
    hint: "Run `agenticpages login` again.",
  });
}

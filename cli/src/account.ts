import { buildSkill } from "../../backend/lib/agent/skill";
import { DEFAULT_URLS } from "../../backend/lib/agent/urls";
import { createApi } from "./client";
import { forgetKey, saveKey, credentialsPath } from "./config";
import { details } from "./output";
import { CliError, UsageError } from "./types";
import type { Api, Ctx } from "./types";

type Me = {
  user: {
    id: string;
    email: string;
    firstName: string | null;
    lastName: string | null;
    isAdmin: boolean;
  };
  via: string;
};

export async function whoami(ctx: Ctx): Promise<void> {
  const me = await ctx.api.request<Me>("GET", "/api/me");
  ctx.out.data(
    { ...me, apiUrl: ctx.api.apiUrl },
    () =>
      details(
        [
          ["email", me.user.email],
          ["id", me.user.id],
          ["admin", me.user.isAdmin ? "yes" : "no"],
          [
            "signed in with",
            me.via === "api_key" ? `API key (${ctx.config.keySource ?? "?"})` : me.via,
          ],
          ["api", ctx.api.apiUrl],
        ],
        ctx.out.style,
      ),
    () => me.user.email,
  );
}

export async function login(ctx: Ctx): Promise<void> {
  const { io, config, out } = ctx;
  const given = ctx.str("key");
  if (given) {
    // A key you already have: check it, then keep it.
    if (!given.startsWith("ap_")) {
      throw new UsageError("That doesn't look like an AgenticPages key (they start with ap_)");
    }
    const me = await createApi(io, config.apiUrl, given).request<Me>("GET", "/api/me");
    const file = await saveKey(io, config.apiUrl, given, me.user.email);
    out.data(
      { email: me.user.email, apiUrl: config.apiUrl, savedTo: file },
      () => `Signed in as ${me.user.email}. Key saved to ${file}`,
      () => me.user.email,
    );
    return;
  }

  const anon = createApi(io, config.apiUrl, null);
  const start = await anon.request<{
    deviceCode: string;
    userCode: string;
    verificationUri: string;
    verificationUriComplete: string;
    expiresIn: number;
    interval: number;
  }>("POST", "/api/connect/device", {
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

  const interval = Math.max(1, start.interval) * 1000;
  const polls = Math.ceil((start.expiresIn * 1000) / interval) + 1;
  for (let i = 0; i < polls; i++) {
    const res = await anon.request<{
      status: "pending" | "approved" | "denied" | "expired";
      apiKey?: string;
      user?: { email: string };
    }>("POST", "/api/connect/device/poll", {
      json: { deviceCode: start.deviceCode },
      idempotent: true,
    });
    if (res.status === "approved" && res.apiKey) {
      const file = await saveKey(io, config.apiUrl, res.apiKey, res.user?.email);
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

export async function logout(ctx: Ctx): Promise<void> {
  const had = await forgetKey(ctx.io, ctx.config.apiUrl);
  const envNote =
    ctx.config.keySource === "env" || ctx.config.keySource === "flag"
      ? " AGENTICPAGES_API_KEY or --key is still in use here."
      : "";
  ctx.out.data(
    { signedOut: had, apiUrl: ctx.config.apiUrl, file: credentialsPath(ctx.io) },
    () =>
      (had
        ? `Removed the saved key for ${ctx.config.apiUrl}. The key itself still works until you revoke it (\`agenticpages keys revoke\`).`
        : `No saved key for ${ctx.config.apiUrl}.`) + envNote,
  );
}

export async function status(ctx: Ctx): Promise<void> {
  const health = await ctx.api.request<{ status: string; database: boolean }>("GET", "/api/health");
  const signedIn = ctx.api.hasKey;
  ctx.out.data(
    { ...health, apiUrl: ctx.api.apiUrl, signedIn },
    () =>
      details(
        [
          ["api", ctx.api.apiUrl],
          ["status", health.status],
          ["database", health.database ? "ok" : "down"],
          ["signed in", signedIn ? "yes (key found)" : "no"],
        ],
        ctx.out.style,
      ),
    () => health.status,
  );
  if (health.status !== "ok") {
    throw new CliError(`The server reports "${health.status}"`, {
      code: "unhealthy",
      reported: true,
    });
  }
}

async function readOnlineSkill(api: Api): Promise<string | null> {
  try {
    const res = await api.external(new URL("/skill.md", api.apiUrl).toString(), {
      headers: { accept: "text/markdown, text/plain" },
    });
    return res.ok ? await res.text() : null;
  } catch (error) {
    // What the client and fetch throw when the connection fails.
    if (error instanceof CliError || error instanceof TypeError) return null;
    throw error;
  }
}

export async function skill(ctx: Ctx): Promise<void> {
  // Offline: use the copy built into this CLI.
  const text = (await readOnlineSkill(ctx.api)) ?? buildSkill(DEFAULT_URLS);
  ctx.out.data(
    { skill: text },
    () => text,
    () => text,
  );
}

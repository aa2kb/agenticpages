import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { isRecord } from "../../backend/lib/helpers/is-record";
import { parseJson } from "../../backend/lib/helpers/parse-json";
import { readTextFile } from "./read-text-file";
import { CliError } from "./types";
import type { Config, Io } from "./types";

export const DEFAULT_API_URL = "https://agenticpages.dev";

type Credentials = { version: 1; profiles: Record<string, unknown> };

/** Path of the user’s per-origin CLI profiles. */
export function credentialsPath(io: Pick<Io, "env" | "home">): string {
  const base =
    io.env.XDG_CONFIG_HOME && io.env.XDG_CONFIG_HOME.startsWith("/")
      ? io.env.XDG_CONFIG_HOME
      : join(io.home, ".config");
  return join(base, "agenticpages", "credentials.json");
}

/** Require an HTTP origin before reading its profile. */
export function normalizeApiUrl(input: string): string {
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    throw new CliError(`"${input}" is not a valid address for --api-url`, {
      code: "usage",
      exit: 2,
    });
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    throw new CliError("--api-url must start with https:// (or http:// for local testing)", {
      code: "usage",
      exit: 2,
    });
  }
  return u.origin;
}

async function read(io: Pick<Io, "env" | "home">): Promise<Credentials> {
  const text = await readTextFile(credentialsPath(io));
  const parsed = text === null ? null : parseJson(text);
  if (isRecord(parsed) && parsed.version === 1 && isRecord(parsed.profiles)) {
    // Keep other profiles intact even when this CLI cannot read their fields.
    return { ...parsed, version: 1, profiles: parsed.profiles };
  }
  // No file yet, or unreadable: start fresh.
  return { version: 1, profiles: {} };
}

async function write(io: Pick<Io, "env" | "home">, creds: Credentials): Promise<void> {
  const file = credentialsPath(io);
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(creds, null, 2)}\n`, { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, file);
}

/** Write a profile for this origin and keep the others. */
export async function saveKey(
  io: Pick<Io, "env" | "home">,
  apiUrl: string,
  apiKey: string,
  email?: string,
): Promise<string> {
  const creds = await read(io);
  creds.profiles[apiUrl] = {
    apiKey,
    ...(email ? { email } : {}),
    savedAt: new Date().toISOString(),
  };
  await write(io, creds);
  return credentialsPath(io);
}

/** Forgets the saved key for one API address. Returns false when there was none. */
export async function forgetKey(io: Pick<Io, "env" | "home">, apiUrl: string): Promise<boolean> {
  const creds = await read(io);
  if (!creds.profiles[apiUrl]) return false;
  delete creds.profiles[apiUrl];
  if (Object.keys(creds.profiles).length === 0) await rm(credentialsPath(io), { force: true });
  else await write(io, creds);
  return true;
}

/** Flag first, then environment, then the saved file. The saved key only ever goes to the address it was saved for. */
export async function resolveConfig(
  io: Pick<Io, "env" | "home">,
  flags: { "api-url"?: string | undefined; key?: string | undefined },
): Promise<Config> {
  const apiUrl = normalizeApiUrl(
    flags["api-url"] ?? io.env.AGENTICPAGES_API_URL ?? DEFAULT_API_URL,
  );
  if (flags.key) return { apiUrl, key: flags.key, keySource: "flag" };
  if (io.env.AGENTICPAGES_API_KEY) {
    return { apiUrl, key: io.env.AGENTICPAGES_API_KEY, keySource: "env" };
  }
  const saved = (await read(io)).profiles[apiUrl];
  return isRecord(saved) && typeof saved.apiKey === "string"
    ? { apiUrl, key: saved.apiKey, keySource: "file" }
    : { apiUrl, key: null, keySource: null };
}

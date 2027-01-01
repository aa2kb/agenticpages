import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { parseJson } from "../../../backend/lib/helpers/parse-json";
import {
  credentialsPath,
  forgetKey,
  normalizeApiUrl,
  resolveConfig,
  saveKey,
} from "../../src/config";
import type { Io } from "../../src/types";

async function temporaryProfile(
  env: Record<string, string> = {},
): Promise<Pick<Io, "home" | "env">> {
  return { env, home: await mkdtemp(join(tmpdir(), "ap-cli-")) };
}

describe("credentials", () => {
  it("saves the key with mode 0600 per API address and forgets it", async () => {
    const profile = await temporaryProfile();
    const file = await saveKey(profile, "https://agenticpages.dev", {
      apiKey: "ap_secret_one",
      email: "a@example.com",
    });
    expect(file).toBe(join(profile.home, ".config", "agenticpages", "credentials.json"));
    const privateMode = 0o600;
    const permissionBits = 0o777;
    expect((await stat(file)).mode & permissionBits).toBe(privateMode);
    expect(parseJson(await readFile(file, "utf8"))).toMatchObject({
      profiles: { "https://agenticpages.dev": { apiKey: "ap_secret_one" } },
    });
    expect(await resolveConfig(profile, {})).toEqual({
      apiUrl: "https://agenticpages.dev",
      key: "ap_secret_one",
      keySource: "file",
    });
    // A saved key is never sent to another address.
    expect((await resolveConfig(profile, { "api-url": "http://localhost:5173" })).key).toBeNull();
    expect(await forgetKey(profile, "https://agenticpages.dev")).toBe(true);
    expect((await resolveConfig(profile, {})).key).toBeNull();
  });

  it("ignores an invalid key without losing a different profile", async () => {
    const profile = await temporaryProfile();
    const address = "https://agenticpages.dev";
    const other = "https://example.test";
    const file = await saveKey(profile, address, { apiKey: "previous" });
    const profiles = { [address]: { apiKey: false }, [other]: { apiKey: "other" } };
    await writeFile(file, JSON.stringify({ version: 1, profiles }));
    expect((await resolveConfig(profile, {})).key).toBeNull();
    await saveKey(profile, address, { apiKey: "replacement" });
    expect((await resolveConfig(profile, { "api-url": other })).key).toBe("other");
  });
});

describe("profile selection", () => {
  it("prefers --key, then AGENTICPAGES_API_KEY, and honours XDG_CONFIG_HOME", async () => {
    const profile = await temporaryProfile({
      AGENTICPAGES_API_KEY: "ap_env",
      AGENTICPAGES_API_URL: "https://example.test/",
    });
    expect(await resolveConfig(profile, {})).toEqual({
      apiUrl: "https://example.test",
      key: "ap_env",
      keySource: "env",
    });
    expect((await resolveConfig(profile, { key: "ap_flag" })).keySource).toBe("flag");
    expect(credentialsPath({ env: { XDG_CONFIG_HOME: "/x/cfg" }, home: "/h" })).toBe(
      "/x/cfg/agenticpages/credentials.json",
    );
  });

  it("rejects addresses that are not http(s)", () => {
    expect(() => normalizeApiUrl("ftp://x")).toThrow(/https/);
    expect(() => normalizeApiUrl("not a url")).toThrow(/valid address/);
  });
});

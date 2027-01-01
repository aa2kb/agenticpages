import { buildSkill } from "../../../backend/lib/agent/skill";
import { DEFAULT_URLS } from "../../../backend/lib/agent/urls";
import { CliError } from "../types";
import type { Api, Ctx } from "../types";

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

/** Print the server instructions or the bundled offline copy. */
export async function skill(ctx: Ctx): Promise<void> {
  // Offline: use the copy built into this CLI.
  const text = (await readOnlineSkill(ctx.api)) ?? buildSkill(DEFAULT_URLS);
  ctx.out.data(
    { skill: text },
    () => text,
    () => text,
  );
}

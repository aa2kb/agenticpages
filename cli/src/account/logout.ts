import { forgetKey, credentialsPath } from "../config";
import type { Ctx } from "../types";
/** Remove the profile for the current API address. */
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

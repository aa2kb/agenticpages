import { logFailure } from "../helpers/log-failure";
import type { Bindings } from "../types";
import type { CliAsset } from "./install";

/** A CLI file from the static assets, or null when this deployment has none. A missing file can come back as a web page. */
export async function fetchCliFile(env: Bindings, asset: CliAsset): Promise<Response | null> {
  try {
    const url = new URL(asset.assetPath, "https://assets.invalid");
    const response = await env.ASSETS.fetch(new Request(url));
    const isPage = (response.headers.get("content-type") ?? "").startsWith("text/html");
    if (response.ok && !isPage) return response;
    await response.body?.cancel();
    return null;
  } catch (error) {
    return logFailure("cli.read_file")(error);
  }
}

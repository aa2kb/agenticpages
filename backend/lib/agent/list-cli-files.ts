import type { Bindings } from "../types";
import { fetchCliFile } from "./fetch-cli-file";
import { CLI_ASSETS } from "./install";

type CliFile = { readonly available: boolean; readonly name: string; readonly url: string };

/** The files that install the CLI, and whether this deployment has them. */
export async function listCliFiles(env: Bindings, publicUrl: string): Promise<CliFile[]> {
  return Promise.all(
    Object.entries(CLI_ASSETS).map(async ([name, asset]) => {
      const found = await fetchCliFile(env, asset);
      await found?.body?.cancel();
      // The install script always exists: there is a built-in copy.
      const isScript = name === "install.sh";
      const url = `${publicUrl}${isScript ? "" : "/cli"}/${name}`;
      return { name, url, available: isScript || found !== null };
    }),
  );
}

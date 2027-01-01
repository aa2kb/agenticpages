import { join } from "node:path";

import type { Io } from "../types";
/** Path of the user’s per-origin CLI profiles. */
export function credentialsPath(io: Pick<Io, "env" | "home">): string {
  const base = io.env.XDG_CONFIG_HOME?.startsWith("/")
    ? io.env.XDG_CONFIG_HOME
    : join(io.home, ".config");
  return join(base, "agenticpages", "credentials.json");
}

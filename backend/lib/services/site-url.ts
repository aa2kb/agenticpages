import type { Site } from "../../db/schema";
import type { Bindings } from "../types";
import { siteHost } from "./site-host";

/** Local dev (`BASE_DOMAIN=localhost`) serves sites over plain http on the dev server's port. */
export const siteUrl = (
  env: Pick<Bindings, "BASE_DOMAIN">,
  site: Pick<Site, "subdomain">,
): string =>
  env.BASE_DOMAIN === "localhost"
    ? `http://${siteHost(env, site)}:5199`
    : `https://${siteHost(env, site)}`;

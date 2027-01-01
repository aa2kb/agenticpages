import type { Site } from "../../db/schema";
import type { Bindings } from "../types";

/** The site's address on the platform domain, e.g. `docs.agenticpages.dev`. */
export const siteHost = (
  env: Pick<Bindings, "BASE_DOMAIN">,
  site: Pick<Site, "subdomain">,
): string => `${site.subdomain}.${env.BASE_DOMAIN}`;

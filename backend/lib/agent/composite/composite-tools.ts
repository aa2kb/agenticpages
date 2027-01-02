import type { Tool } from "../tool-types";
import { addDomain } from "./add-domain";
import { getSite } from "./get-site";
import { publishSite } from "./publish-site";
import { rollbackSite } from "./rollback-site";
import { setSiteAccess } from "./set-site-access";
import { viewPage } from "./view-page";

/**
 * The hand-written tools, which make several API calls in a row or fix an input. Each step goes through the
 * same API as a REST call, so keys, permissions, limits and errors do not differ. They win over a generated
 * tool of the same name.
 */
export const COMPOSITE_TOOLS: Tool[] = [
  publishSite,
  getSite,
  rollbackSite,
  setSiteAccess,
  addDomain,
  viewPage,
];

import { z } from "../helpers/openapi";
import { wsParam } from "../services/workspaces";

const EMAIL_LENGTH = 320;
const ID_LENGTH = 64;

/** Keep only one page of the workspace. An unknown page answers 404. */
export const siteFilter = z
  .string()
  .min(1)
  .max(ID_LENGTH)
  .optional()
  .openapi({ description: "Only this page, by id." });

export const visitorEmail = z.string().trim().min(3).max(EMAIL_LENGTH).toLowerCase();

/** The workspace and the visitor's email in the path. */
export const visitorParams = wsParam.extend({
  email: visitorEmail.openapi({
    param: { name: "email", in: "path" },
    example: "ana@client.com",
  }),
});

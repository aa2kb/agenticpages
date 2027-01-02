import { headerLogo, headerColor } from "../helpers/branding";
import { defineOp, idParam, jsonResponse, z } from "../helpers/openapi";
import { PageKindSchema } from "../services/siteviews";

// ---------------------------------------------------------------- operations

export const MeSchema = z
  .object({
    kind: z.enum(["user", "reader", "anonymous"]),
    email: z.string().nullable(),
    name: z.string().nullable(),
  })
  .openapi("Viewer", {
    description: "Who is reading: a signed-in user, a verified reader (email only), or nobody yet.",
  });

const ViewSchema = z
  .object({
    access: z.enum(["allow", "sign_in", "forbidden"]).openapi({
      description: "`sign_in`: verify an email first. `forbidden`: this email has no access.",
    }),
    role: z.enum(["none", "view", "comment", "edit", "manage"]),
    me: MeSchema,
    page: z
      .object({
        id: z.string(),
        name: z.string(),
        subdomain: z.string(),
        kind: PageKindSchema,
        url: z.url(),
        viewerUrl: z.url(),
        owner: z.object({
          name: z.string().nullable(),
          email: z.string().openapi({
            description:
              "In full for people who can edit the page. Others get a shortened address (`a•••@c•••.com`).",
          }),
        }),
        updatedAt: z.iso.datetime(),
        version: z.number().int().nullable().openapi({ description: "The live version." }),
      })
      .nullable()
      .openapi({ description: "Only when access is `allow`." }),
    domainViewer: z.boolean().optional(),
    frameUrl: z.url().nullable().openapi({
      description:
        "What the viewer loads in its frame. Private pages get a short-lived sign-in link.",
    }),
    header: z.object({
      workspaceName: z.string().nullable(),
      showName: z.boolean(),
      label: z.string().nullable(),
      notice: z.string().nullable(),
      enabled: z.boolean(),
      logo: headerLogo,
      background: headerColor,
      text: headerColor,
      accent: headerColor,
    }),
    comments: z.object({
      enabled: z.boolean(),
      visibility: z.enum(["all", "own"]),
      canComment: z.boolean(),
      canSeeInternal: z.boolean(),
      count: z.number().int().openapi({ description: "Unresolved threads you can see." }),
    }),
  })
  .openapi("PageView");
export type PageView = z.infer<typeof ViewSchema>;
const viewPageResponse404 = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

export const viewPage = defineOp({
  method: "get",
  path: "/api/view/{label}",
  operationId: "viewPage",
  summary: "Open a page",
  description:
    "What the page viewer needs: your access and role, the frame address, the workspace header and the comments switch. " +
    "Counts a view unless `track=false`. Works without signing in for public pages.",
  tags: ["Viewer"],
  access: "public",
  cli: "pages open",
  cliExample: "agenticpages pages open q3-review",
  request: {
    params: z.object({
      label: idParam("label", "q3-review").openapi({
        description: "The page's name (its address on the platform domain).",
      }),
    }),
    query: z.object({
      path: z
        .string()
        .max(1024)
        .optional()
        .openapi({ description: "Path inside the page, such as `/pricing`." }),
      track: z
        .enum(["true", "false"])
        .optional()
        .openapi({ description: "`false` does not count this view. Default true." }),
    }),
    headers: z.object({
      "x-ap-viewer-proof": z
        .string()
        .max(1024)
        .optional()
        .openapi({ description: "Site proof supplied only by the embedded viewer." }),
    }),
  },
  responses: {
    200: jsonResponse(ViewSchema),
    404: jsonResponse(viewPageResponse404, "No such page"),
  },
});

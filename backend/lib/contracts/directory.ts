import { z } from "../helpers/openapi";
import { orNull } from "../helpers/or-null";
import { siteActivity } from "../services/directory-activity";
import { inheritedFromField } from "../services/inherited-from";
import { AccessLevelSchema, PageKindSchema } from "../services/siteviews";

const Role = z.enum(["view", "comment", "edit", "manage"]);

/** An address that only some people get in full. */
const personalEmail = z.string().openapi({
  description:
    "In full for its owner and for people who can edit the page, folder or drive. Others get a shortened address (`a•••@c•••.com`).",
});

export const Person = z
  .object({
    id: z.string(),
    email: personalEmail,
    name: z.string().nullable(),
    imageUrl: z.string().nullable(),
  })
  .openapi("Person");

export const PageItemSchema = z
  .object({
    id: z.string().openapi({ example: "st_a1b2c3d4e5f6g7h8" }),
    name: z.string(),
    activity: siteActivity.optional(),
    artwork: z
      .object({
        seed: z.number().int(),
        hue: z.number(),
        variant: z.number().int(),
        remote: z.boolean(),
      })
      .openapi({
        deprecated: true,
        description: "Fixed values for older clients. No image is generated.",
      }),
    subdomain: z.string(),
    url: z.url(),
    viewerUrl: z.url(),
    kind: PageKindSchema,
    source: z.string().nullable(),
    folderId: z
      .string()
      .nullable()
      .openapi({ description: "The folder it is in. Null when you cannot open that folder." }),
    folderName: z.string().nullable(),
    inheritedFrom: inheritedFromField,
    external: orNull(z.object({ workspaceName: z.string() })).openapi({
      description:
        "Set when the page belongs to a workspace you are not in and somebody there shared it with you. The guest count is 0 on such a page, and comments count only what you can see.",
    }),
    owner: Person,
    accessLevel: AccessLevelSchema,
    audienceRole: z.enum(["view", "comment"]),
    guestCount: z.number().int().openapi({ description: "Invited people." }),
    commentCount: z.number().int().openapi({ description: "Comments and replies you can see." }),
    openComments: z.number().int().openapi({ description: "Unresolved threads you can see." }),
    starred: z.boolean(),
    role: Role.openapi({ description: "What you can do with it." }),
    activeVersion: z.number().int().nullable(),
    archivedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("PageItem");

export const driveFlags = {
  personal: z
    .boolean()
    .openapi({ description: "A protected Personal Drive. Only your own drive is primary." }),
  can: z.object({
    rename: z.boolean(),
    delete: z.boolean(),
    share: z.boolean(),
    join: z.boolean(),
  }),
};

export const FolderSchema = z
  .object({
    id: z.string().openapi({ example: "fd_a1b2c3d4e5f6g7h8" }),
    name: z.string(),
    kind: z.enum(["folder", "drive"]),
    parentId: z
      .string()
      .nullable()
      .openapi({ description: "The drive it is in. Null when you cannot open that drive." }),
    ...driveFlags,
    owner: Person,
    role: Role,
    memberCount: z.number().int(),
    pageCount: z.number().int(),
    starred: z.boolean(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("Folder");

export const BreadcrumbSchema = z.array(
  z.object({ id: z.string(), name: z.string(), kind: z.enum(["folder", "drive"]) }),
);

export const FolderMemberSchema = z
  .object({
    id: z.string(),
    userId: z.string(),
    email: personalEmail,
    name: z.string().nullable(),
    imageUrl: z.string().nullable(),
    role: z.enum(["editor", "viewer"]),
    createdAt: z.iso.datetime(),
  })
  .openapi("FolderMember");

export const View = z
  .enum(["all", "sites", "starred", "archive", "shared", "shared-with-me", "shared-by-me"])
  .openapi({
    description:
      "shared-with-me: what others own and you can open as a member, by invitation or from another workspace. shared-by-me: what you own and others can open. shared: both.",
  });
/** An optional search text for a list. */
export const searchText = (found: string): z.ZodOptional<z.ZodString> =>
  z.string().trim().max(100).optional().openapi({ description: found });
export const Sort = z
  .enum(["recent", "name"])
  .openapi({ description: "recent (default) or name." });

export const ItemType = z.enum(["folder", "drive", "page", "presentation", "website", "app"]);

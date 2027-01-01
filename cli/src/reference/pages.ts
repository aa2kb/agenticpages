/** A reference page. `guide` links the matching guide for background and walkthroughs. */
export type Page = {
  slug: string;
  title: string;
  description: string;
  guide?: { title: string; href: string };
};

/** Pages in sidebar order. */
export const PAGES: Page[] = [
  {
    slug: "index",
    title: "CLI reference",
    description:
      "Every agenticpages CLI command, grouped by area, with its arguments, flags and examples.",
  },
  {
    slug: "account",
    title: "Account and keys",
    description:
      "CLI commands to sign in, check your setup, install shell completion, and manage API keys and connected apps.",
    guide: { title: "Account and keys guide", href: "/docs/install" },
  },
  {
    slug: "workspaces",
    title: "Workspaces",
    description:
      "CLI commands to create, switch, join and manage team workspaces, their members and their activity feed.",
  },
  {
    slug: "sites",
    title: "Pages",
    description:
      "CLI commands to create, list, read, update, archive, restore and delete pages. The CLI and API call a page a site.",
    guide: { title: "Publish guide", href: "/docs/publish" },
  },
  {
    slug: "folders",
    title: "Browse and drives",
    description:
      "CLI commands to browse pages, open a page, read your dashboard, organise folders and drives, and star items.",
  },
  {
    slug: "publish",
    title: "Publish and files",
    description: "CLI commands to publish a folder and to upload, list and delete single files.",
    guide: { title: "Publish and files guide", href: "/docs/publish" },
  },
  {
    slug: "versions",
    title: "Versions",
    description:
      "CLI commands to list, create and activate versions, roll back and set the default page.",
    guide: { title: "Versions guide", href: "/docs/versions" },
  },
  {
    slug: "access",
    title: "Access",
    description: "CLI commands to set who can view a page, share it by email and list its viewers.",
    guide: { title: "Access guide", href: "/docs/access" },
  },
  {
    slug: "comments",
    title: "Comments",
    description:
      "CLI commands to read, add, resolve, edit and delete comments on pages, and to see comments across your pages.",
  },
  {
    slug: "domains",
    title: "Domains",
    description: "CLI commands to add, verify, list and remove custom domains.",
    guide: { title: "Domains guide", href: "/docs/domains" },
  },
  {
    slug: "analytics",
    title: "Analytics",
    description:
      "CLI commands to read visitor numbers: a page's weekly visitors, a page's views and readers, and workspace analytics.",
    guide: { title: "Analytics guide", href: "/docs/analytics" },
  },
  {
    slug: "visitors",
    title: "Visitors",
    description:
      "Admin CLI commands to list people outside the team who opened or commented on pages, and to see one visitor's activity.",
  },
  {
    slug: "admin",
    title: "Admin",
    description: "Admin-only CLI commands for OAuth apps and users.",
  },
];

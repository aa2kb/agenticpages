import { DEFAULT_URLS, type Urls } from "./urls";

/**
 * The AgenticPages agent skill (`/skill.md`, `agenticpages skill`).
 * Pure string builder: no Worker globals, so the CLI bundle can import it.
 */
export function buildSkill(urls: Urls = DEFAULT_URLS): string {
  const { publicUrl, appUrl, baseDomain } = urls;
  return `---
name: agenticpages
description: Publish and manage static websites on AgenticPages (${baseDomain}). Use when the user wants to put a site, page, report, slide deck or PDF on the web, update or roll back a published site, restrict who can view it, or attach a custom domain.
---

# AgenticPages

AgenticPages hosts static sites. A site is a folder of files (HTML, CSS, JS, images, PDFs). Every site gets its own address \`https://<name>.${baseDomain}\`, numbered versions, and instant rollback.

Use the CLI when you have a shell. Use the MCP server (\`${publicUrl}/mcp\`) when you don't. The REST API does the same things; the full reference is at ${publicUrl}/docs/api-reference and the machine-readable spec at ${publicUrl}/api/openapi.json.

## 1. Install and sign in

\`\`\`sh
curl -fsSL ${publicUrl}/install.sh | sh     # needs Node 20 or newer; installs to ~/.agenticpages/bin
agenticpages login                           # shows a code; the user approves it in the browser
\`\`\`

- \`agenticpages login\` starts a device flow: it prints a short code and a link to ${appUrl}/connect/device. Ask the user to open the link and approve. The key is saved on this machine.
- Already have a key? \`agenticpages login --key ap_...\`, or set \`AGENTICPAGES_API_KEY\` in the environment.
- Keys can also be created at ${appUrl}/keys. Each key has a name and can be revoked on its own. Creating or approving a new key never changes existing keys.
- Check who you are signed in as: \`agenticpages whoami\`.

Never print, log, commit or paste an API key into a page you publish. Keys start with \`ap_\`.

## 2. Publish a folder

\`\`\`sh
agenticpages publish ./dist --site my-site --activate
\`\`\`

- \`--site\` names the site, which lives at \`<name>.${baseDomain}\`. A new site is made with \`agenticpages sites create my-site\` first (its address comes from the name).
- Names use 3 to 63 lowercase letters, numbers and hyphens. Some names are reserved; \`agenticpages domains reserved\` lists them.
- The folder's \`index.html\` is the default page. If there is none, the first HTML file, then the first PDF or PowerPoint file is used.
- Hidden files and folders (names starting with a dot) are skipped.
- The command prints the live address when it finishes. Open it to check the result.

Without a shell, use the MCP tool \`publish_site\` with the site name and the files.

## 3. Update, versions and rollback

Each publish creates a new numbered version. Files that did not change are not uploaded again.

\`\`\`sh
agenticpages versions list my-site
agenticpages versions activate my-site 3     # make version 3 live
agenticpages versions rollback my-site       # go back to the previous version
\`\`\`

Switching versions is instant and keeps the older versions.

## 4. Who can see a site

\`\`\`sh
agenticpages sites access my-site public     # anyone with the link (default)
agenticpages sites access my-site gated      # anyone who proves their email with a 6-digit code
agenticpages sites access my-site private    # only listed emails, with the same code check
agenticpages shares add my-site person@example.com
\`\`\`

Ask before making a site public that was private, or before listing people.

## 5. Custom domains

\`\`\`sh
agenticpages domains add my-site --fqdn www.example.com
agenticpages domains list my-site            # shows the DNS record to create
agenticpages domains verify my-site
\`\`\`

Custom domains need an admin approval step and the user's own DNS change. Tell the user which record to add; you cannot change their DNS.

## 6. Other tools

- \`agenticpages sites list\`, \`sites get <site>\`, \`sites delete <site>\`
- \`agenticpages injection set <site> --head head.html --head-on\`: add analytics or tracking snippets to every page
- \`agenticpages analytics weekly <site>\`: visitors and pageviews
- \`agenticpages keys list\`, \`keys revoke <id>\`
- Run \`agenticpages --help\` or \`agenticpages <command> --help\` for every command and flag.

## Safe behaviour

- Publish only what the user asked to publish. Don't upload secrets, \`.env\` files, private keys or source code you were not asked to share.
- A published site on a public address is visible to everyone. Confirm with the user before you publish personal or confidential material, or choose \`gated\` or \`private\`.
- Deleting a site or revoking a key can't be undone. Ask first.
- Errors come back as \`{"error":{"code":"...","message":"..."}}\`. Read the message and fix the cause; don't retry the same call in a loop.
- API rate limits return status 429. Wait and try again later.
`;
}

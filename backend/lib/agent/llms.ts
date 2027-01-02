import type { Urls } from "./urls";
import { DEFAULT_URLS } from "./urls";

/** `/llms.txt` in the llmstxt.org shape: title, summary, then link lists. */
export function buildLlmsTxt(urls: Urls = DEFAULT_URLS): string {
  const { publicUrl, appUrl, baseDomain } = urls;
  return `# AgenticPages

> Open-source agentic hosting on Cloudflare. AI agents and people publish static sites with one CLI command, a REST API or an MCP server. Every site gets its own address (\`https://<name>.${baseDomain}\`), numbered versions with instant rollback, optional access control and custom domains.

Sites are static files (HTML, CSS, JS, images, PDF, PowerPoint). The API, CLI and console do the same things. An API operation without a matching \`agenticpages\` CLI command says why in the [full summary](${publicUrl}/llms-full.txt).

Access levels: \`private\` (default: the owner, invited people, folder members and workspace admins), \`workspace\` (every member), \`domain\` (verified emails at the workspace's domain), \`gated\` (anyone who proves an email with a code) and \`public\` (anyone with the link). Ask the user before you choose a wider one.

## Get an API key

- Device flow (best for agent tools): run \`agenticpages login\`. It prints a short code and a link to ${appUrl}/connect/device. The user approves it in the browser and the key is saved.
- Console: create a named key at ${appUrl}/keys. You can have many keys and revoke each on its own.
- Registered apps use the connect flow: ${publicUrl}/docs/api-reference (tag "Connect").
- Send the key as \`Authorization: Bearer ap_...\` or the \`x-api-key\` header. Or set \`AGENTICPAGES_API_KEY\` for the CLI.

## Publish a site (CLI)

\`\`\`sh
curl -fsSL ${publicUrl}/install.sh | sh
agenticpages login
agenticpages publish ./dist --site my-site --activate
# live at https://my-site.${baseDomain}
\`\`\`

## Publish a site (API)

\`\`\`sh
KEY=ap_...   # your API key
API=${publicUrl}/api
H="Authorization: Bearer $KEY"
SITE_ID=$(curl -s -X POST $API/sites -H "$H" -H 'content-type: application/json' -d '{"name":"my-site"}' | jq -r .site.id)
VER=$(curl -s -X POST "$API/sites/$SITE_ID/versions?empty=true" -H "$H" | jq -r .version.version)
curl -s -X PUT "$API/sites/$SITE_ID/versions/$VER/files/index.html" -H "$H" --data-binary @index.html
curl -s -X PUT "$API/sites/$SITE_ID/active-version" -H "$H" -H 'content-type: application/json' -d "{\\"version\\":$VER}"
# more files: repeat the PUT with the file's path. Details: ${publicUrl}/docs/api-reference
\`\`\`

${agentResources(urls)}`;
}
function agentResources({ publicUrl, appUrl }: Urls): string {
  return `## Publish a site (MCP)

- MCP endpoint (Streamable HTTP, stateless): ${publicUrl}/mcp
- Send \`Authorization: Bearer ap_...\`. \`initialize\` and \`tools/list\` work without a key; \`tools/call\` needs one.
- The \`publish_site\` tool takes a site name and a list of files (\`path\`, \`content\`, \`encoding\` utf8 or base64), creates the version and activates it.
- The tools run the same operations as the CLI, with the same permissions: sites, versions, access, comments, folders, shares, domains and visitors. \`list_comments\`, \`add_comment\`, \`update_comment\` and \`delete_comment\` work with feedback; \`view_page\` tells whether you can open a page. A few operations need a browser, a file upload or a secret and have no tool.

## API conventions

- Errors: \`{"error":{"code":"snake_case","message":"...","requestId":"req_..."}}\`; invalid input adds \`details\` (\`[{"path","message"}]\`). Branch on \`code\`.
- Every response has an \`x-request-id\` header (send your own to trace a call).
- Lists take \`page\` and \`limit\` (up to 100) and return a \`page\` object: \`total\`, \`page\`, \`limit\`, \`pages\`.
- Creates (sites, versions, keys, domains, apps) accept \`Idempotency-Key\`: the same key and body within 24 hours returns the first response.
- Rate limits: \`X-RateLimit-Limit\`, \`X-RateLimit-Remaining\`, \`X-RateLimit-Reset\`; status 429 \`rate_limited\` with \`Retry-After\`.
- JSON bodies up to 5 MB (413 \`payload_too_large\`). Health: ${publicUrl}/api/health.
- CLI: \`agenticpages doctor\` checks the setup; \`--json\` for machine output, \`--quiet\` for just the value, \`publish --dry-run\` to preview. Exit codes: 0 ok, 1 error, 2 usage, 3 auth (401/403), 4 not found.

## Docs

- [Documentation](${publicUrl}/docs): guides, setup, CLI command reference
- [API reference](${publicUrl}/docs/api-reference): every endpoint with CLI examples
- [OpenAPI document](${publicUrl}/api/openapi.json): machine-readable API description
- [Agent skill](${publicUrl}/skill.md): instructions for coding agents (also at ${publicUrl}/.well-known/skill.md)
- [Full machine-readable summary](${publicUrl}/llms-full.txt): every operation with its CLI command
- [CLI installer](${publicUrl}/install.sh): installs the \`agenticpages\` (alias \`ap\`) command

## Optional

- [Console](${appUrl}): manage sites, keys, domains and viewers in the browser
- [Source code](https://github.com/aa2kb/agenticpages): open source, self-hostable
`;
}

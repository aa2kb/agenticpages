import { DEFAULT_URLS } from "./urls";
import type { Urls } from "./urls";

/** `/llms.txt` in the llmstxt.org shape: title, summary, then link lists. */
export function buildLlmsTxt(urls: Urls = DEFAULT_URLS): string {
  const { publicUrl, appUrl, baseDomain } = urls;
  return `# AgenticPages

> Open-source agentic hosting on Cloudflare. AI agents and people publish static sites with one CLI command, a REST API or an MCP server. Every site gets its own address (\`https://<name>.${baseDomain}\`), numbered versions with instant rollback, optional access control and custom domains.

Sites are static files (HTML, CSS, JS, images, PDF, PowerPoint). The API, CLI and console do the same things: every API operation has a matching \`agenticpages\` CLI command.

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

## Publish a site (MCP)

- MCP endpoint (Streamable HTTP, stateless): ${publicUrl}/mcp
- Send \`Authorization: Bearer ap_...\`. \`initialize\` and \`tools/list\` work without a key; \`tools/call\` needs one.
- The \`publish_site\` tool takes a site name and a list of files (\`path\`, \`content\`, \`encoding\` utf8 or base64), creates the version and activates it.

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

type OpenApiDoc = {
  info?: { title?: string; version?: string; description?: string };
  paths?: Record<string, Record<string, OpenApiOperation>>;
};
type OpenApiOperation = {
  operationId?: string;
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: { name: string; in: string; required?: boolean }[];
  requestBody?: {
    content?: Record<
      string,
      { schema?: { properties?: Record<string, unknown>; required?: string[] } }
    >;
  };
  "x-access"?: string;
  "x-cli"?: string;
};
export type OperationSummary = { operationId: string; cli: string | null; noCli: string | null };
type Operations = readonly OperationSummary[];

const METHODS = ["get", "post", "put", "patch", "delete"];

/** `/llms-full.txt`: the OpenAPI document as plain text, one block per operation, with the matching CLI command. */
export function buildLlmsFull(urls: Urls, doc: OpenApiDoc, ops: Operations): string {
  const { publicUrl } = urls;
  const byId = new Map(ops.map((o) => [o.operationId, o]));
  const groups = new Map<string, string[]>();
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const method of METHODS) {
      const op = item[method];
      if (!op) continue;
      const info = op.operationId ? byId.get(op.operationId) : undefined;
      const lines = [`### ${method.toUpperCase()} ${path}`];
      if (op.summary) lines.push(op.summary + (op.description ? `. ${op.description}` : ""));
      lines.push(`- Who can call it: ${accessText(op["x-access"])}`);
      const cli = info?.cli ?? op["x-cli"];
      lines.push(
        cli ? `- CLI: \`agenticpages ${cli}\`` : `- CLI: none. ${info?.noCli ?? ""}`.trim(),
      );
      const params = (op.parameters ?? []).map(
        (p) => `${p.name} (${p.in}${p.required ? ", required" : ""})`,
      );
      if (params.length > 0) lines.push(`- Parameters: ${params.join(", ")}`);
      const body = op.requestBody?.content?.["application/json"]?.schema;
      if (body?.properties) {
        const required = new Set(body.required ?? []);
        lines.push(
          `- JSON body: ${Object.keys(body.properties)
            .map((k) => (required.has(k) ? `${k} (required)` : k))
            .join(", ")}`,
        );
      } else if (op.requestBody) {
        lines.push(
          `- Body: ${Object.keys(op.requestBody.content ?? {}).join(", ") || "see the API reference"}`,
        );
      }
      const tag = op.tags?.[0] ?? "Other";
      groups.set(tag, [...(groups.get(tag) ?? []), lines.join("\n")]);
    }
  }
  const sections = [...groups.entries()].map(
    ([tag, blocks]) => `## ${tag}\n\n${blocks.join("\n\n")}`,
  );
  return `# AgenticPages: full API summary

> ${doc.info?.description ?? "Publish static sites from AI agents and people."}

Base URL: ${publicUrl}/api (also ${urls.appUrl}/api). Authenticate with \`Authorization: Bearer ap_...\` or \`x-api-key\`. Errors are \`{"error":{"code":"snake_case","message":"...","requestId":"..."}}\`, with \`details\` for invalid fields. Lists take \`page\`/\`limit\` (max 100). Creates accept \`Idempotency-Key\`. 429 comes with \`Retry-After\`.
Short guide: ${publicUrl}/llms.txt. OpenAPI: ${publicUrl}/api/openapi.json. MCP: ${publicUrl}/mcp.

${sections.join("\n\n")}
`;
}

function accessText(access?: string): string {
  switch (access) {
    case "public": {
      return "anyone";
    }
    case "admin": {
      return "admins";
    }
    case "service": {
      return "scheduled jobs (service token)";
    }
    default: {
      return "signed-in users (API key)";
    }
  }
}

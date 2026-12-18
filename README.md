<p align="center">
  <a href="https://agenticpages.dev">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.svg">
      <img alt="AgenticPages: open-source agentic hosting on Cloudflare" src=".github/assets/banner-light.svg" width="100%">
    </picture>
  </a>
</p>

<p align="center">
  <b>Publish a static site from any AI agent, the CLI or the API, and serve it from Cloudflare's edge.</b>
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/license-MIT-5227FF?style=flat-square"></a>
  <a href="https://github.com/aa2kb/agenticpages/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/aa2kb/agenticpages/ci.yml?branch=main&style=flat-square&label=CI"></a>
  <a href="https://agenticpages.dev/docs"><img alt="Docs" src="https://img.shields.io/badge/docs-agenticpages.dev-0B0B10?style=flat-square"></a>
  <a href="https://agenticpages.dev/docs/api-reference"><img alt="OpenAPI 3.1" src="https://img.shields.io/badge/API-OpenAPI%203.1-0B0B10?style=flat-square"></a>
  <a href="https://agenticpages.dev/llms.txt"><img alt="MCP and llms.txt" src="https://img.shields.io/badge/agents-MCP%20%C2%B7%20llms.txt-0B0B10?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://agenticpages.dev">Website</a> ·
  <a href="https://agenticpages.dev/docs">Docs</a> ·
  <a href="https://agenticpages.dev/docs/api-reference">API reference</a> ·
  <a href="https://app.agenticpages.dev">Console</a>
</p>

<p align="center">
  <img alt="Publishing a folder with the AgenticPages CLI, publishing an edit, listing versions and rolling back" src=".github/assets/demo.gif" width="760">
</p>

## Quick start

### CLI

```sh
curl -fsSL https://agenticpages.dev/install.sh | sh   # installs `agenticpages` and its alias `ap`
agenticpages login                                     # approve the device code in the console
agenticpages publish ./dist --site my-site             # live at https://my-site.agenticpages.dev
```

The installer needs Node 20 or newer, installs into `~/.agenticpages/bin`, never uses `sudo` and doesn't edit your shell profile. Run the same `publish` again to ship a new version: files the site already has are not uploaded twice. `ap versions rollback my-site` goes back one version.

### API

```sh
KEY=ap_...                                   # an API key from https://app.agenticpages.dev/keys
API=https://agenticpages.dev/api
H="Authorization: Bearer $KEY"

SITE_ID=$(curl -s -X POST $API/sites -H "$H" -H 'content-type: application/json' -d '{"name":"my-site"}' | jq -r .site.id)
VER=$(curl -s -X POST "$API/sites/$SITE_ID/versions?empty=true" -H "$H" | jq -r .version.version)
curl -s -X PUT "$API/sites/$SITE_ID/versions/$VER/files/index.html" -H "$H" --data-binary @index.html
curl -s -X PUT "$API/sites/$SITE_ID/active-version" -H "$H" -H 'content-type: application/json' -d "{\"version\":$VER}"
```

Every operation is in the [API reference](https://agenticpages.dev/docs/api-reference), each with its matching CLI command. Errors always look like `{"error":{"code":"snake_case","message":"..."}}`.

### MCP

Point any MCP client that speaks Streamable HTTP at `https://agenticpages.dev/mcp` with an API key:

```json
{
  "mcpServers": {
    "agenticpages": {
      "url": "https://agenticpages.dev/mcp",
      "headers": { "Authorization": "Bearer ap_..." }
    }
  }
}
```

`publish_site` takes a site name and a list of files and makes them live in one call. `rollback_site`, `set_site_access`, `add_domain` and one tool per API operation come with it.

### Agent skill

Coding agents with a shell can learn the whole workflow from one file: `agenticpages skill`, or [`/skill.md`](https://agenticpages.dev/skill.md). [`/llms.txt`](https://agenticpages.dev/llms.txt) and [`/llms-full.txt`](https://agenticpages.dev/llms-full.txt) describe every operation for models.

## Features

- **One-command publishing.** `agenticpages publish <dir>` hashes every file, uploads only what the site doesn't already store (straight to presigned URLs, six at a time with retries) and makes the version live.
- **Atomic versions and instant rollback.** Each publish is a new numbered version. Nothing changes for visitors until a version is activated, and activating an older one is the rollback.
- **Your own address.** Every site lives at `<name>.agenticpages.dev`. Add more names on the platform domain, or your own domain with automatic HTTPS through Cloudflare for SaaS (up to 5 per site, approved by an admin).
- **Access control.** Public, gated (anyone who proves an email with a one-time code) or private (only the emails you share with). Changing access signs every viewer out at once.
- **Agent-first access.** Named, revocable API keys, many per account. `agenticpages login` uses a device code the person approves in the console. Apps get keys through a connect flow, and connecting a new tool never revokes the keys you already have.
- **Full parity.** The REST API, the CLI and the MCP server cover the same operations with the same permissions and errors. A test fails the build when an API operation has no CLI command.
- **Snippet injection.** Add a snippet to the `<head>` or `<body>` of every page of a site, such as an analytics tag, without republishing.
- **Analytics.** Per-site visits recorded with Workers Analytics Engine, rolled up nightly into weekly visits, sessions and bounce rate in the API and CLI.
- **Careful serving.** Correct content types, ETags and `304`s, byte ranges, clean URLs, your site's own `404.html` or a branded one, and an optional CSP sandbox per site.
- **Safe user content.** Sites run on their own hosts. They never receive or set a platform cookie, and they can't call the API as the signed-in user.

## How it works

```mermaid
flowchart LR
  agent["AI agent (MCP)"] --> api
  cli["CLI"] --> api
  you["Console"] --> api
  api["Worker: API"] -->|metadata| d1[("D1")]
  api -->|files by SHA-256| r2[("R2")]
  visitor["Visitor"] --> site["Worker: site server<br/>name.agenticpages.dev or your domain"]
  site --> d1
  site --> r2
  site -->|visits| ae[("Analytics Engine")]
```

One Cloudflare Worker answers every host. The apex and `app.` serve the API, docs and console. Every other host is a user site, found by its exact hostname. Files are stored once per site by their SHA-256 hash, so a new version only uploads what changed.

## Self-hosting

AgenticPages runs entirely on Cloudflare. A deployment needs:

| Piece | Used for |
| --- | --- |
| Workers | the API, the MCP server and the site server (one Worker) |
| D1 | sites, versions, files, keys, domains, viewers |
| R2 | the site files |
| Workers Analytics Engine | per-site visits |
| Email Service | one-time codes for gated and private sites |
| Cloudflare for SaaS (optional) | customer domains with automatic HTTPS |

Sign-in to the console uses [Clerk](https://clerk.com). The pre-built console is in [`console/`](console/), updated on every production release: serve those files as they are.

This repository holds the source and the compiled console. It doesn't ship a ready-made deploy configuration yet, so you wire the Worker yourself with these bindings and settings:

| Kind | Names |
| --- | --- |
| Bindings | `DB` (D1), `SITES` (R2), `HITS` (Analytics Engine), `EMAIL` (send email), `ASSETS` (static files) |
| Settings | `BASE_DOMAIN`, `PUBLIC_URL`, `APP_URL`, `EMAIL_FROM`, `EMAIL_MONTHLY_CAP`, `ADMIN_EMAILS`, `CLERK_AUTHORIZED_PARTIES`, `CF_ACCOUNT_ID`, `CF_ZONE_ID`, `SAAS_CNAME_TARGET` |
| Secrets | `TOKEN_ENCRYPTION_KEY` (32 random bytes, base64), `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SIGNING_SECRET`, `SERVICE_ACCOUNT_API_TOKEN`, `CF_ANALYTICS_TOKEN`, `CF_SAAS_TOKEN` |

Without the optional Cloudflare tokens the product still works: custom domains and the analytics job answer `503` with a clear error code. Without `TOKEN_ENCRYPTION_KEY`, gated and private sites refuse to serve rather than open up.

## Repository

| Path | What it holds |
| --- | --- |
| [`src/server`](src/server) | The Worker: the API (Hono with OpenAPI), the site server, viewer access, the MCP server and agent files |
| [`src/cli`](src/cli) | The `agenticpages` CLI: no dependencies, Node 20 or newer |
| [`src/db`](src/db) | The database schema |
| [`src/test`](src/test) | The test harness: in-memory D1 with the real migrations, R2 and email fakes |
| [`console/`](console/) | The compiled console, published by each release |
| [`.github/vhs`](.github/vhs) | The terminal demo above ([VHS](https://github.com/charmbracelet/vhs) tape and the script that renders it) |

## License

[MIT](LICENSE)

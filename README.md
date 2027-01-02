<a href="https://agenticpages.dev">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
    <img alt="Agents, the CLI and the API send files through AgenticPages, which turns each publish into a live site." src=".github/assets/banner-light.svg" width="100%">
  </picture>
</a>

# AgenticPages

**Publish a static site from any AI agent, the CLI or the API, and serve it from Cloudflare's edge.** Every publish is a version you can share and roll back.

[![MIT license](.github/assets/badge-license.svg)](LICENSE)
[![TypeScript](.github/assets/badge-typescript.svg)](backend)
[![API reference](.github/assets/badge-api.svg)](https://agenticpages.dev/docs/api-reference)
[![CLI reference](.github/assets/badge-cli.svg)](https://agenticpages.dev/docs/cli)
[![MCP server](.github/assets/badge-mcp.svg)](https://agenticpages.dev/docs/agents)
[![Runs on Cloudflare](.github/assets/badge-cloudflare.svg)](https://agenticpages.dev/docs/self-hosting)

[Website](https://agenticpages.dev) · [Docs](https://agenticpages.dev/docs) · [CLI reference](https://agenticpages.dev/docs/cli) · [API reference](https://agenticpages.dev/docs/api-reference) · [Console](https://app.agenticpages.dev)

## Demo

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset=".github/assets/demo.png">
  <img alt="Terminal recording: publish a folder with the AgenticPages CLI, publish an edit, list the versions and roll back." src=".github/assets/demo.gif" width="100%">
</picture>

Recorded with [VHS](https://github.com/charmbracelet/vhs) from [`scripts/vhs/demo.tape`](scripts/vhs/demo.tape).

## Features

- **One-command publishing.** `agenticpages publish <dir>` hashes every file, uploads only what the site doesn't already store, and makes the version live. [Guide](https://agenticpages.dev/docs/publish)
- **Versions and instant rollback.** Each publish is a new numbered version. Nothing changes for visitors until a version is activated, and activating an older one is the rollback. [Guide](https://agenticpages.dev/docs/versions)
- **Your own address.** Share `https://<workspace>.agenticpages.dev/<name>`. Verified custom domains redirect to the workspace viewer. [Guide](https://agenticpages.dev/docs/domains)
- **Access control.** Five levels: private (the default), workspace, domain, gated (anyone who proves an email with a one-time code) and public. Invitations work only with a code sent to the invited email. Changing the level signs every viewer out at once. [Guide](https://agenticpages.dev/docs/access)
- **Agent-first access.** Create named, revocable API keys, as many as you need. `agenticpages login` uses a device code you approve in the console, and connecting a new tool never revokes the keys you already have. [Guide](https://agenticpages.dev/docs/agents)
- **API, CLI and MCP parity.** The REST API, the CLI and the MCP server share the same operations, permissions and errors. Tests fail when an API operation has no CLI command, or a command has no MCP tool, without a stated reason. [CLI reference](https://agenticpages.dev/docs/cli)
- **Analytics.** See weekly visits, sessions and bounce rate for each site in the API and the CLI. Visits are recorded with Workers Analytics Engine and rolled up nightly. [Guide](https://agenticpages.dev/docs/analytics)
- **Careful, safe serving.** Sites get correct content types, ETags, byte ranges, clean URLs and their own `404.html`, with an optional CSP sandbox. They run on their own hosts, never receive a platform cookie and can't call the API as the signed-in user. [Guide](https://agenticpages.dev/docs/publish)

## Get started

You need Node 20 or newer and an account at [app.agenticpages.dev](https://app.agenticpages.dev).

### CLI

```sh
curl -fsSL https://agenticpages.dev/install.sh | sh   # installs `agenticpages` and its alias `ap`
agenticpages login                                     # approve the device code in the console
agenticpages publish ./dist --site my-site             # prints the workspace viewer URL
```

The installer never uses `sudo` and doesn't edit your shell profile. Run the same `publish` again to ship a new version: files the site already has are not uploaded twice. `ap versions rollback my-site` goes back one version.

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

`publish_site` takes a site name and a list of files and makes them live in one call. Other tools cover access, comments, versions, folders, invitations and visitors. [Work with AI agents](https://agenticpages.dev/docs/agents) explains which operations have no tool and why.

### Agent skill

Coding agents with a shell can learn the whole workflow from one file: run `agenticpages skill`, or read [`/skill.md`](https://agenticpages.dev/skill.md). [`/llms.txt`](https://agenticpages.dev/llms.txt) and [`/llms-full.txt`](https://agenticpages.dev/llms-full.txt) describe every operation for models.

## How it works

```mermaid
flowchart LR
  agent["AI agent (MCP)"] --> api
  cli["CLI"] --> api
  you["Console"] --> api
  api["Worker: API"] -->|metadata| pg[("PostgreSQL via Hyperdrive")]
  api -->|files by SHA-256| r2[("R2")]
  visitor["Visitor"] --> site["Worker: site server<br/>name.agenticpages.dev or your domain"]
  site --> pg
  site --> r2
  site -->|visits| ae[("Analytics Engine")]
```

One Cloudflare Worker answers every host. The apex and `app.` serve the API, docs and console. Every other host is a user site, found by its exact hostname.

## Self-hosting

**Breaking change for D1 installations.** The Worker now requires PostgreSQL through Hyperdrive. Follow the [upgrade steps](docs/content/guides/self-hosting.mdx#upgrade-from-d1) before deploying over a D1 installation. Existing R2 files stay in place.

A deployment needs the following services.

| Piece | Used for |
| --- | --- |
| Workers | The API, the MCP server and the site server (one Worker) |
| PostgreSQL 18 and Hyperdrive | Sites, versions, files, keys, domains and viewers |
| R2 | The site files |
| Workers Analytics Engine | Per-site visits |
| Email Service | One-time codes for gated and private sites |
| Cloudflare for SaaS (optional) | Customer domains with automatic HTTPS |

The compiled console is in [`frontend/`](frontend/), published by every production release: serve those files as they are. Follow the [self-hosting guide](https://agenticpages.dev/docs/self-hosting) for bindings, secrets and domains. This repository doesn't ship a ready-made deploy configuration yet.

## Documentation

| Guide | What you find |
| --- | --- |
| [Docs](https://agenticpages.dev/docs) | Getting started, setup, guides and troubleshooting |
| [CLI reference](https://agenticpages.dev/docs/cli) | Every command and flag, with examples |
| [API reference](https://agenticpages.dev/docs/api-reference) | Every endpoint, with a matching CLI example |

## Contributing

Bug reports, ideas and fixes are welcome. Read [CONTRIBUTING.md](.github/CONTRIBUTING.md) to get set up, and follow our [Code of Conduct](.github/CODE_OF_CONDUCT.md). For help, see [SUPPORT.md](.github/SUPPORT.md). Report vulnerabilities privately as described in [SECURITY.md](.github/SECURITY.md).

## License

[MIT](LICENSE)

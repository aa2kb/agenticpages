<a href="https://agenticpages.dev">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
    <img alt="Agents, the CLI and the API send files through AgenticPages, which turns each publish into a live site." src=".github/assets/banner-light.svg" width="100%">
  </picture>
</a>

# AgenticPages

**Publish a static site from any AI agent, the CLI or the API, and serve it from Cloudflare's edge.** Every publish is a version you can share and roll back.

[![MIT license](.github/assets/badge-license.svg)](LICENSE)
[![TypeScript](.github/assets/badge-typescript.svg)](src)
[![API and CLI parity](.github/assets/badge-parity.svg)](https://agenticpages.dev/docs/cli)
[![Runs on Cloudflare Workers](.github/assets/badge-cloudflare.svg)](https://agenticpages.dev/docs)

[Website](https://agenticpages.dev) · [Docs](https://agenticpages.dev/docs) · [CLI reference](https://agenticpages.dev/docs/cli) · [API reference](https://agenticpages.dev/docs/api-reference) · [Console](https://app.agenticpages.dev)

## Demo

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset=".github/assets/demo.png">
  <img alt="Terminal recording: publish a folder with the AgenticPages CLI, publish an edit, list the versions and roll back." src=".github/assets/demo.gif" width="100%">
</picture>

Recorded with [VHS](https://github.com/charmbracelet/vhs) from [`.github/vhs/demo.tape`](.github/vhs/demo.tape).

## Quick start

You need Node 20 or newer and an account at [app.agenticpages.dev](https://app.agenticpages.dev).

### CLI

```sh
curl -fsSL https://agenticpages.dev/install.sh | sh   # installs `agenticpages` and its alias `ap`
agenticpages login                                     # approve the device code in the console
agenticpages publish ./dist --site my-site             # live at https://my-site.agenticpages.dev
```

The installer never uses `sudo` and doesn't edit your shell profile. Run the same `publish` again to ship a new version: files the site already has are not uploaded twice. `ap versions rollback my-site` goes back one version.

Coding agents with a shell can learn the whole workflow from one file: run `agenticpages skill`, or read [`/skill.md`](https://agenticpages.dev/skill.md). [`/llms.txt`](https://agenticpages.dev/llms.txt) and [`/llms-full.txt`](https://agenticpages.dev/llms-full.txt) describe every operation for models.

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

## Key features

### One-command publishing

`agenticpages publish <dir>` hashes every file, uploads only what the site doesn't already store, and makes the version live.

[Guide](https://agenticpages.dev/docs/publish) · [CLI](https://agenticpages.dev/docs/cli/publish) · [API](https://agenticpages.dev/docs/api-reference)

### Versions and instant rollback

Each publish is a new numbered version. Nothing changes for visitors until a version is activated, and activating an older one is the rollback.

[Guide](https://agenticpages.dev/docs/versions) · [CLI](https://agenticpages.dev/docs/cli/versions) · [API](https://agenticpages.dev/docs/api-reference)

### Your own address

Every site lives at `<name>.agenticpages.dev`. Add more names on the platform domain, or your own domain with automatic HTTPS (up to 5 per site, approved by an admin).

[Guide](https://agenticpages.dev/docs/domains) · [CLI](https://agenticpages.dev/docs/cli/domains) · [API](https://agenticpages.dev/docs/api-reference)

### Access control

Make a site public, gated (anyone who proves an email with a one-time code) or private (only the emails you share with). Changing access signs every viewer out at once.

[Guide](https://agenticpages.dev/docs/access) · [CLI](https://agenticpages.dev/docs/cli/access) · [API](https://agenticpages.dev/docs/api-reference)

### Agent-first access

Create named, revocable API keys, as many as you need. `agenticpages login` uses a device code you approve in the console, and connecting a new tool never revokes the keys you already have.

[Guide](https://agenticpages.dev/docs/agents) · [CLI](https://agenticpages.dev/docs/cli) · [API](https://agenticpages.dev/docs/api-reference)

### API, CLI and MCP parity

The REST API, the CLI and the MCP server cover the same operations with the same permissions and errors. A test fails the build when an API operation has no CLI command.

[CLI](https://agenticpages.dev/docs/cli) · [API](https://agenticpages.dev/docs/api-reference)

### Snippet injection

Add a snippet to the `<head>` or `<body>` of every page of a site, such as an analytics tag, without republishing.

[Guide](https://agenticpages.dev/docs/injection) · [CLI](https://agenticpages.dev/docs/cli/injection) · [API](https://agenticpages.dev/docs/api-reference)

### Analytics

See weekly visits, sessions and bounce rate for each site in the API and the CLI. Visits are recorded with Workers Analytics Engine and rolled up nightly.

[Guide](https://agenticpages.dev/docs/analytics) · [CLI](https://agenticpages.dev/docs/cli/analytics) · [API](https://agenticpages.dev/docs/api-reference)

### Careful, safe serving

Sites get correct content types, ETags, byte ranges, clean URLs and their own `404.html`, with an optional CSP sandbox. They run on their own hosts, never receive a platform cookie and can't call the API as the signed-in user.

[Guide](https://agenticpages.dev/docs/publish)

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

One Cloudflare Worker answers every host. The apex and `app.` serve the API, docs and console. Every other host is a user site, found by its exact hostname.

## Self-hosting

AgenticPages runs on Cloudflare. A deployment needs:

| Piece | Used for |
| --- | --- |
| Workers | The API, the MCP server and the site server (one Worker) |
| D1 | Sites, versions, files, keys, domains and viewers |
| R2 | The site files |
| Workers Analytics Engine | Per-site visits |
| Email Service | One-time codes for gated and private sites |
| Cloudflare for SaaS (optional) | Customer domains with automatic HTTPS |

The compiled console is in [`console/`](console/), published by every production release: serve those files as they are. Follow the [self-hosting guide](https://agenticpages.dev/docs/self-hosting) for bindings, secrets and domains. This repository doesn't ship a ready-made deploy configuration yet.

## Documentation

| Guide | What you find |
| --- | --- |
| [Docs](https://agenticpages.dev/docs) | Getting started, setup, guides and troubleshooting |
| [CLI reference](https://agenticpages.dev/docs/cli) | Every command and flag, with examples |
| [API reference](https://agenticpages.dev/docs/api-reference) | Every endpoint, with a matching CLI example |

## Contributing

Bug reports, ideas and fixes are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get set up, and follow our [Code of Conduct](CODE_OF_CONDUCT.md). For help, see [SUPPORT.md](SUPPORT.md). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)

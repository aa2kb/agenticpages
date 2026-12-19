# Contributing to AgenticPages

Thanks for helping make AgenticPages better. This page explains how to report problems, suggest changes and work on the code.

## Ways to help

| You want to | Do this |
| --- | --- |
| Report a bug | Open a [bug report](https://github.com/aa2kb/agenticpages/issues/new?template=1-bug.yml) |
| Suggest a feature | Open a [feature request](https://github.com/aa2kb/agenticpages/issues/new?template=2-feature.yml) |
| Ask a question | Read [SUPPORT.md](SUPPORT.md) first, then open a [question](https://github.com/aa2kb/agenticpages/issues/new?template=3-question.yml) |
| Fix the docs | Open a [docs issue](https://github.com/aa2kb/agenticpages/issues/new?template=4-docs.yml) or a pull request |
| Report a vulnerability | Follow [SECURITY.md](SECURITY.md), never a public issue |

Search [existing issues](https://github.com/aa2kb/agenticpages/issues?q=is%3Aissue) first. If yours is already there, add your details to it.

## How pull requests are handled

We welcome pull requests and read every one. To keep the project's history under a single maintainer account, we do not merge outside pull requests directly. When a change fits, a maintainer carries it over in their own pull request, credits you by name in its description and links back to yours. Your work ships; your pull request closes with a thank-you.

Before you start on something large, open an issue so we can agree on the approach.

## Set up

You need Git. Clone the repository:

```sh
git clone https://github.com/aa2kb/agenticpages.git
cd agenticpages
```

This repository has no `package.json` of its own yet, so there is nothing to install or build here. The server and the CLI are typechecked and tested before a change is carried over.

## Repository layout

| Path | What it holds |
| --- | --- |
| `src/server` | The Worker: the API (Hono with OpenAPI), the site server, viewer access, the MCP server and agent files |
| `src/cli` | The `agenticpages` CLI: no dependencies, Node 20 or newer |
| `src/db` | The database schema |
| `src/test` | The test harness: in-memory D1 with the real migrations, R2 and email fakes |
| `console/` | The compiled console, published by each production release |
| `scripts/` | Repository checks |
| `.github/vhs` | The terminal demo in the README ([VHS](https://github.com/charmbracelet/vhs) tape and the script that renders it) |

## Project checks

Run the repository check before you open a pull request:

```sh
./scripts/check-no-paid-ui.sh
```

It fails when a file looks like paid UI source, when the compiled console has a source map, or when a file holds something that looks like a secret. CI runs it on every pull request.

Once this repository has its own `package.json`, CI also runs `pnpm exec tsc --noEmit` and `pnpm exec vitest run`.

## Pull request guidelines

- One topic per pull request, with a title in the imperative: `Add a timeout flag to sites publish`.
- Fill in the pull request template.
- Add or update tests for behaviour changes.
- Keep the API and the CLI in step: every operation and option exists in both.
- Update the docs in the same pull request.
- Use synthetic data only. Never commit keys, tokens or personal data.
- Contribute only work you have the right to submit under the [MIT license](LICENSE).

## Code of conduct

Everyone taking part follows our [Code of Conduct](CODE_OF_CONDUCT.md).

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

You need Git, Node 24.22 or newer (or Node 26.12 or newer) and pnpm 12.29, the version in `packageManager`. Install PostgreSQL 18 for the tests and the terminal demo. Put its tools on PATH or point `PGBIN` at the directory containing `initdb` and `pg_ctl`. The tests start and stop an isolated cluster on a free loopback port; the test of the terminal demo also uses ports 5487 and 5488. Clone the repository.

```sh
git clone https://github.com/aa2kb/agenticpages.git
cd agenticpages
```

This repository is a pnpm workspace with three packages: `backend`, `cli` and `docs`. Install the dependencies from the repository root.

```sh
pnpm install --frozen-lockfile
```

## Repository layout

| Path | What it holds |
| --- | --- |
| `backend/` | The Worker: the API (Hono with OpenAPI), the site server, viewer access, the MCP server and agent files (`lib/`, `routes/`, `middleware/`, `crons/`), the database schema and migrations (`db/`) and the tests, including the temporary PostgreSQL 18 cluster (`tests/`) |
| `frontend/` | The compiled console, published by each production release |
| `cli/` | The `agenticpages` CLI: no dependencies, Node 20 or newer |
| `docs/` | The docs content (guides and the generated CLI reference) |
| `scripts/` | Repository checks and the terminal demo ([VHS](https://github.com/charmbracelet/vhs) tape and the script that renders it, in `scripts/vhs/`) |
| `.github/` | Templates and the community files |

## Project checks

Run these checks locally from the repository root before you open a pull request. This repository has no GitHub Actions workflows.

```sh
pnpm check:root
node scripts/check-no-paid-ui.ts
pnpm lint
pnpm typecheck
pnpm test
pnpm gen:cli-docs --check
```

`pnpm check:root` checks the repository layout and rejects workflow files. The public file check (`node scripts/check-no-paid-ui.ts`) flags paid UI source, source maps in the compiled console and possible secrets. `pnpm lint` runs [oxlint](https://oxc.rs) with the rules in `.oxlintrc.json`; any finding fails. `pnpm install` also sets a pre-commit hook that runs it.

## Pull request guidelines

- One topic per pull request, with a title in the imperative: `Add a timeout flag to sites publish`.
- Fill in the pull request template.
- Add or update tests for behavior changes.
- Keep the API and the CLI in step: every operation and option exists in both.
- Update the docs in the same pull request.
- Use synthetic data only. Never commit keys, tokens or personal data.
- Contribute only work you have the right to submit under the [MIT license](../LICENSE).

## Code of conduct

Everyone taking part follows our [Code of Conduct](CODE_OF_CONDUCT.md).

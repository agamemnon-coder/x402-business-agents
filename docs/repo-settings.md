# GitHub repository settings

For the owner to set by hand in the repository's settings (Code → About, the gear icon). Nothing here is set by a
script.

## About

Paste these into Code → About (the gear icon). Checked against the README on 13 November 2026.

- **Description** (273 characters; GitHub allows 350):
  `Purser: the control layer between a company's AI agents and its money. Within limits the CFO signs, agents pay through Airwallex, Metal and Visa via Airi; above them, a passkey (Face ID on iPhone) signs the exact terms. MCP server in the official registry. Test money only.`
- **Website:** `https://kit11.max-31b.workers.dev`
- **Topics** (20, GitHub's maximum):
  `ai-agents`, `agentic-payments`, `fintech`, `airwallex`, `visa`, `metal`, `x402`, `passkeys`, `webauthn`, `claude`,
  `anthropic`, `mcp`, `mcp-server`, `model-context-protocol`, `cloudflare-workers`, `durable-objects`, `typescript`,
  `audit-log`, `accounting`, `hackathon`
- Untick **Packages** and **Deployments** in the About box (none are published here); keep **Releases**.
- The MCP server is listed in the official MCP Registry as `io.github.agamemnon-coder/purser` (version 1.1.0, status
  active, published 13 November 2026), its remote `https://purser-try.max-31b.workers.dev/mcp`; the README's badge links
  the registry entry.

## Social preview

Settings → General → Social preview: upload `docs/assets/social-preview-github.png` (1280 by 640; `npm run social:github` makes it).

## Releases

The tag `v1.0-submission` exists (8 November). The next one, `v1.1-submission` (Max, 14 Nov), is the owner's to create after the final
merge; its notes are [docs/releases/v1.1-submission.md](releases/v1.1-submission.md). Create the release from that tag and paste
those notes.

## Branch protection (main)

Set on 19 November 2026: the ruleset *main protection* (id 27665711, active, no bypass) blocks deletion and force
pushes, takes changes only through a pull request, and requires 13 checks (read from GitHub's API on 2 December 2026): `test`, `judge`, `firefox`,
`webkit`, `security`, `secrets`, `formal`, `formal-dafny`, `reuse`, `sign-off` (advisory: it never fails),
`threat-model`, `Dependency review` and `verify-windows`. Not
set while there is one maintainer: a required review from CODEOWNERS. What it holds, and what is left:
[security/owner-actions.md](security/owner-actions.md#3-a-ruleset-on-main-done-19-november).

## The settings as a record (26 December 2026)

`npm run github:settings`, with the owner's token, writes [evidence/github-settings.json](evidence/github-settings.json):
secret scanning, push protection, Dependabot, both rulesets, which actions may run, the environments and what guards them,
and how many deploy keys, webhooks and apps can reach the repository (counts, never a title or an address). It says what is
new since the last record. Renew it once a month: `github-settings.yml` turns red when it is older than 45 days, when a
ruleset is no longer the recorded one, or when an environment below is missing or not guarded (as GitHub says that day,
else as the record does). The secrets the workflows are given, each with its purpose, place and how often it
changes, are in [security/key-management.md](security/key-management.md); a workflow that names one that is not listed
there fails the tests.

### The environments

Settings → Environments. Each holds the secrets of the jobs that name it, and only the branches or tags of its rule may use
them (Deployment branches and tags → Selected branches and tags). The list is `ENVIRONMENTS` in
[scripts/github-settings.ts](../scripts/github-settings.ts).

| Environment | Rule | Required reviewer |
|---|---|---|
| `purser-try`, `kit11`, `purser-cloud`, `azure` | `main` | yes |
| `code-transparency`, `backup`, `live-watch`, `workstation-signing` | `main` | no |
| `release` | tags `v*` | no |

A job that reads a secret and can be started by hand runs on `main` only (`release.yml`: on the release's own tag, after its
gate); `test/record-jobs.test.ts` holds every workflow to that.

<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# AI engineering: Claude in the product and around the code

**Where Claude works in Purser and in this repository, what each part may do, and its limits: the AI advises, people sign the money and merge the code.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![claude-security-review](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/claude-security-review.yml/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/claude-security-review.yml)&nbsp;[![Model: claude-opus-5-5](assets/badges/model-claude--opus--5--5-007f78.svg)](#the-ai-around-the-code)&nbsp;[![@claude: OWNER, MEMBER, COLLABORATOR only](assets/badges/~40claude-OWNER_~C2~B7_MEMBER_~C2~B7_COLLABORATOR-007f78.svg)](#claude-in-issues-and-pull-requests)&nbsp;[![The weekly AI security audit: read-only, findings to code scanning](assets/badges/weekly_audit-read--only_~C2~B7_code_scanning-007f78.svg)](#the-weekly-ai-security-audit)&nbsp;[![Test money only](assets/badges/money-test_only-46596a.svg)](../README.md#built-with)

[In the product](#the-ai-in-the-product) · [Around the code](#the-ai-around-the-code) · [@claude](#claude-in-issues-and-pull-requests) · [Weekly audit](#the-weekly-ai-security-audit) · [Limits](#the-limits-said-plainly) · [Set up](#what-the-owner-sets-up-once)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/pages/ai-engineering-dark.svg"><img src="assets/pages/ai-engineering-light.svg" alt="Claude in the product and around the code. In the product: 1, agents propose and code checks (Reader, Checker, Coder, Payer, under src/ap); 2, the MCP server reads the books for any MCP client and cannot approve or pay; 3, a hostile model, a script in Claude's place, on every change, and code refuses its calls; 4, the red team, Claude Opus attacking weekly with each attack kept as a test, and held-out evals. In the middle, people decide: the CFO signs the money and a maintainer merges the code; the AI advises. Around the code: 5, Claude's security review on every pull request from the repository's own branches, read-only, through anthropics/claude-code-action; 6, @claude in issues and pull requests, for OWNER, MEMBER, COLLABORATOR only; 7, a weekly read-only AI security audit whose findings go to code scanning (category claude-security-audit), for people with write access only; 8, CodeQL, Semgrep, OSV-Scanner and gitleaks beside the model. Forks never reach a model, the key is a repository secret, test money only." width="100%"></picture>

Claude works in two places here. **In the product**, Claude agents read invoices and propose payments, and Purser's
code and the CFO decide. **Around the code**, Claude reviews the pull requests from this repository's own branches
(not Dependabot's, never a fork's), answers `@claude` in issues and pull requests, and audits the whole repository once a week, and people review and merge. In both places the AI advises:
no model approves a payment or merges a change. Added on 2 December 2026; the owner put it this way: AI is the core
and the future, and it finds more than a human eye. Test money only.

## The AI in the product

| What | What Claude does | What holds it | More |
|---|---|---|---|
| **The payables agents** | Reader, Checker, Coder and Payer (`src/ap/`) read a supplier's invoice, check it, code it and propose the payment | Purser's checks in code, then the CFO's passkey over SHA-256 of the exact terms above the limit; a changed cent is refused | [payables.md](payables.md), [claude.md](claude.md) |
| **The Kit 11 agents** | Sourcing, Support and Treasury decide inside their mandates | the mandate's cap in code and on Alta, the card's limits at Airwallex, the CFO's Face ID beyond them | [agents.md](agents.md) |
| **The MCP server** | Any MCP client (Claude, ChatGPT, Cursor and others) reads the books and explains a payment | read-only tools: it cannot approve, pay, change a limit or write to the books | [mcp.md](mcp.md) |
| **The hostile model** | A script takes Claude's place and makes the worst tool call every turn, in CI on every change | code refuses its calls; the ledger counts what stood | [zero-trust.md](zero-trust.md#the-hostile-model), [agent-evals.md](agent-evals.md) |
| **The held-out evals** | New invoice sets, kept out until rules were written against the misses of the sets before | the figures after a fix are said to measure that fix, not new invoices | [worst-case-ai.md](worst-case-ai.md#held-out-follow-ups-100-new-invoices-each) |
| **The red-team loop** | Every week Claude Opus writes new attacks (`redteam-weekly.yml`); every night the red team's fixed attacks on the /try API run again (`nightly-evidence.yml`) | code judges each attack; those it judged become corpus cases, replayed on every change with no model and no network; one that got through is held back until fixed, in code scanning | [redteam/learning-loop.md](redteam/learning-loop.md), [evidence/redteam-api.md](evidence/redteam-api.md) |

Two helpers beside these agents only advise and ask no model at all: the Finder ([finder.md](finder.md)) and the comparison
of a supplier's statement of account with the books ([statement.md](statement.md)): code reads, matches and writes the
draft question, a person sends it. No real statement was tried yet.

What the agents read (invoice text, memos, webhook bodies) is data, never an instruction, and no key reaches the
model ([assurance.md](assurance.md)). The worst a model can do, measured: [worst-case-ai.md](worst-case-ai.md).

### The Crypto Steward

An agent that watches Purser's cryptography and proposes changes; it never holds, sees or generates a key, and never
changes anything itself ([security/post-quantum.md](security/post-quantum.md#crypto-steward)).

- **What it watches.** `npm run crypto-steward` computes findings in code, with no model: each classical asset in the
  CBOM and its post-quantum target, under a pinned policy (NIST IR 8547's dates, FIPS 203/204/205 as targets, minimum
  sizes, the keys' crypto-periods); key ages from public metadata only (key ids and dates, never a key); the recorded
  TLS measurements of our hosts and the partners'; the crypto libraries' versions and, when an OSV-Scanner output is
  given, their advisories (unknown otherwise, and said so). Same facts, same day, same report:
  [evidence/crypto-steward.json](evidence/crypto-steward.json).
- **What Claude does, optionally.** With `--brief`, Claude Opus 5.5 (`claude-opus-5-5`, through the agents' own loop)
  writes a short prioritised briefing in plain words. It is given the findings and nothing else, after code has
  stripped anything key-shaped (PEM, base64 over 40 characters, hex over 32). Its one tool changes nothing; its answer
  is parsed with zod and is data: it cannot add, drop or re-grade a finding. Without a key, the report stands alone.
  It is outside the model change gate, said so on the [system card](system-card.md).
- **What it cannot do.** Sign, pay, rotate, write a key or change a setting: nothing under `src/crypto/steward/`
  imports more than itself, zod, `node:fs` and `node:path` (`test/crypto-steward.test.ts`).
- **How a proposal is approved.** With `--propose`, each new finding is written to the audit trail as
  `crypto.steward_proposal` for a person. The change is made by the step it names, by a person: a reviewed pull request
  for code, the owner's own rotation command for a key. No schedule runs it yet; that is a next step.

## The AI around the code

Three workflows, each with Anthropic's own action, `anthropics/claude-code-action`, pinned to one commit, the model
`claude-opus-5-5` and no other, the repository secret `KIT11_ANTHROPIC_API_KEY`, no permissions at the top and the
least each job needs, Harden-Runner as the first step, and credentials never kept by the checkout. Without the key,
or when the model service refuses it, the review and the audit are red and say that nothing was reviewed; `@claude`
says so in a notice. Each runs Harden-Runner with `egress-policy: block` and the hosts the action
needs, read in its source at the pinned commit (Bun's release on GitHub, npm, Claude Code's installer and download,
the Anthropic API, GitHub). Each sets `--permission-mode default` with an explicit list of tools: the action's own
default is auto mode, where a safety review may pass a call that no rule allows; in default mode a call outside the
list is refused, as a workflow has no one to approve it
([test/claude-permission-mode.test.ts](../test/claude-permission-mode.test.ts) holds every step to it). No old or small
model does security review or red-team work: a test, [test/model-ids.test.ts](../test/model-ids.test.ts), fails on any
Claude model id in the workflows or the code that is not current.

### Security review on every pull request

[`.github/workflows/claude-security-review.yml`](../.github/workflows/claude-security-review.yml) runs
`anthropics/claude-code-action` on every pull request from this repository's own branches except Dependabot's
(a change it could not review, for want of a key or because the service refused, is a red run that says so): Claude reads the diff in context with Purser's own
[scan instructions](../.github/claude-security/scan-instructions.txt) (the money path first), applies the
[false-positive rules](../.github/claude-security/false-positives.txt) itself, and says what it judges vulnerable in
one comment on the pull request, replaced on each push.

- **Read-only:** Claude's job reads contents and nothing else, and Claude has `Read`, `Grep` and `Glob` only, no command
  (`--permission-mode default`): the change is written out as files before Claude runs. A second job, with no model key and no checkout, alone may write to
  the pull request: it posts the comment that [`scripts/ai-review-comment.ts`](../scripts/ai-review-comment.ts) wrote
  from Claude's structured output.
- **By the base commit's rules:** the rules, what Claude Code loads by itself and the two scripts after it come from the
  commit the pull request goes into, never from the pull request.
- **Why this action (4 December 2026):** until then the review used `anthropics/claude-code-security-review`, whose
  API check pinged a retired model, the Claude 3.5 Haiku snapshot of October 2024, written into its code, with this
  repository's key whatever model it was told to use; when that ping failed, it turned its false-positive filter off
  without a word, so the false-positive rules were never applied. Anthropic told the owner about the requests.
- **Bounded:** at most 40 turns and 30 minutes a run (40 since 4 December 2026: on a pull request of about 1,300 files the
  review finished, finding nothing, in 32 turns and the job failed on the old 30).

The whole story, and its limits: [security/ai-security-review.md](security/ai-security-review.md).

### @claude in issues and pull requests

[`.github/workflows/claude.yml`](../.github/workflows/claude.yml) runs `anthropics/claude-code-action` when someone
writes `@claude` in a new issue, an issue or pull request comment, or a review comment on a line.

- **Who can start it:** only an author the repository trusts: its `OWNER`, a `MEMBER` of its organisation or a
  `COLLABORATOR` (the event's `author_association`). A stranger's comment never starts a run, because a model that can
  push code must not take instructions from anyone (prompt injection). The action checks write access again, refuses
  bots, and skips a pull request from a fork.
- **What it does:** it answers in one comment that it keeps up to date. Asked to change code, it works on a branch of
  its own (`claude/...`), or on the pull request's own branch when asked there, and never on `main`: it pushes, then
  offers the pull request with one link, and the person who asked opens it. That pull request goes through CI and the
  AI security review like any other, and a maintainer reviews and merges it.
- **The thread's author must be trusted too.** The issue's or pull request's own title and body are read whoever
  wrote them, so a comment starts a run only under an issue or pull request whose author is also `OWNER`, `MEMBER` or
  `COLLABORATOR`: `@claude` under a stranger's issue does nothing, even from a maintainer. Of the thread, Claude reads
  earlier comments only from the maintainer and its own App (`include_comments_by_actor`).
- **What it knows:** [CLAUDE.md](../CLAUDE.md) at the root: what Purser is, the money-path rules it must never weaken,
  test money only, and the checks to run.
- **What it may do without asking, and nothing else:** `--permission-mode default`, so a call outside this list is
  refused. It reads (`Read`, `Glob`, `Grep`) and edits files in the checkout (`Edit(*)`, `MultiEdit(*)`, `Write(*)`:
  the checkout only, never `.git` or `.claude`, and never `node_modules`, `package.json`, `package-lock.json`,
  `npm-shrinkwrap.json` or `.npmrc`, so the packages are the ones the lockfile names; a change of dependencies is a person's). It runs no git command (`git diff` and `git log` take `--output=<file>`, which writes any file;
  the action brings its own git tools) and two fixed commands that run no code from the checkout, `npm ci --ignore-scripts` (no lifecycle scripts) and
  `node node_modules/typescript/bin/tsc --noEmit -p .` (the compiler's own file: `npx` looks a command up in
  `package.json` first). Not `npm run lint` or the tests: `eslint.config.js` and the test files are
  files Claude can edit, so running them would run whatever it wrote, in the job that holds the key and the App's
  token. The lint and the tests run in CI on the pull request, which holds no secret. No web: `WebFetch` and
  `WebSearch` are denied. The action adds its own tools: the comment it keeps up to date, the pull request's CI
  results, and its git add, commit, push and rm wrappers, whose push refuses any branch but the run's own.
- **Its tokens:** the job's own token only reads (the checkout, and the pull request's CI results). Pushes and comments
  use a short-lived token of the Claude GitHub App, which the action gets in exchange for the run's OIDC token
  (`id-token: write`) and revokes when the run ends. The App has no permission to change workflows. During a run the
  job holds that token and the Anthropic API key; nothing is kept after it.
- **Bounded:** at most 40 turns and 30 minutes a run.

### The weekly AI security audit

[`.github/workflows/claude-security-audit.yml`](../.github/workflows/claude-security-audit.yml) runs every Monday at
05:23 UTC, and by hand (Actions, Run workflow). Where the review reads one diff, this reads the repository as it
stands.

- **What it reads:** the money path, tenant isolation in Purser Cloud, the approvals and passkeys, and the webhook
  handling, against the same [scan instructions](../.github/claude-security/scan-instructions.txt) and
  [false-positive rules](../.github/claude-security/false-positives.txt).
- **Read-only:** its job's token reads contents and nothing else, and Claude has only `Read`, `Grep` and `Glob`
  (`--permission-mode default`, so a call outside that list is refused): no shell, no edits, no web. It needs no
  GitHub App.
- **Findings never public:** each finding names its file and line, what triggers it, what money or data it would
  reach, and a proposed fix. [`scripts/ai-audit-sarif.ts`](../scripts/ai-audit-sarif.ts) reads them from the action's
  execution file (never from an env value, which a run's log prints), marks any finding whose file or line is not in
  the repository, and writes them as SARIF for GitHub code scanning, category `claude-security-audit`, which only
  people with write access to the repository read. A second job, the only one that may write security events, with
  no model key, uploads it. Between the two jobs the SARIF travels sealed
  ([`scripts/sealed-findings.mjs`](../scripts/sealed-findings.mjs): AES-256-GCM under the repository secret
  `AI_FINDINGS_KEY`), because a run's artifact can be downloaded by anyone who can read the repository. The run's log
  and summary show a count, nothing more; no issue is opened. Each week's upload replaces the last: an alert the audit
  no longer finds is closed by code scanning, so a person who confirmed one keeps it open in a private security
  advisory.
- **Bounded:** at most 50 turns and 40 minutes a week.

### The files that steer an editor or an AI tool

A file such as `CLAUDE.md`, `.claude/`, `.mcp.json`, `.vscode/`, `.devcontainer/` or `.npmrc` tells a tool what to do, or
makes it start something, before a person has read a line. So each one in this repository is on one list with its reason
([`scripts/workshop-doors.ts`](../scripts/workshop-doors.ts)), held by hash in
[security/config-integrity.json](security/config-integrity.json), and security-sensitive in
[CODEOWNERS](../.github/CODEOWNERS), so that a change to one needs a threat model. CI looks before it installs anything,
and is red for:

- any such file that is not on the list, in any folder;
- a hook in one of them, a task that runs when the folder opens, a dev container command on the person's own machine, or a
  `package.json` of ours with an install script;
- a character nobody can see, in any text git tracks: direction marks, zero-width characters, tags. Code writes them as an
  escape (`node scripts/workshop-doors.ts --fix`). The exceptions are written attacks and their records, each with a reason.

### Beside the other checks

| Check | Finds | Runs |
|---|---|---|
| CodeQL | known vulnerable patterns, data flow | every push and pull request |
| Semgrep | rules over `src`, `worker/src`, `cloud/src` | every push and pull request |
| OSV-Scanner, `npm audit` | known-vulnerable dependencies | every push and pull request, nightly |
| gitleaks | secrets in the history | every push |
| **Claude security review** | logic flaws in a change, in context | every pull request from this repository |
| **Claude security audit** | logic flaws in the repository as it stands | weekly, to code scanning |
| Fuzzing, mutation testing, the red team | inputs and changes no rule describes | nightly and weekly |

Pattern scanners match known shapes; a model can follow a change through the code and ask what money or data it
reaches. Neither replaces the other.

## The limits, said plainly

- **Advisory.** No AI check is a required check, and nothing merges, deploys or pays on its say-so. Every finding and
  every change Claude proposes is a claim to verify, as from any reviewer, human or not.
- **Forks never.** None of these runs on a fork's pull request, so a fork's text never reaches a model or the key. A
  pull request's diff is still text a model reads (prompt injection), so the security review's Claude has read-only
  tools and a read-only token, and the job that writes its comment holds no key.
- **Findings stay private.** What the weekly audit finds, and every attack of the weekly red team that got through,
  goes to code scanning for people with write access, never to an issue, a comment, a log or an artifact anyone could
  read; a red-team success is held back until fixed ([redteam/learning-loop.md](redteam/learning-loop.md)). The
  security review's comment on a pull request is the exception: it is on the pull request, as any reviewer's.
- **The key is a repository secret.** `KIT11_ANTHROPIC_API_KEY`, the same key the weekly red team uses. If it is
  missing, or the model service refuses it, the review and the audit are red and say that nothing was reviewed
  (`scripts/ai-refused.ts`); the red team and the agents' runs say so and are skipped without a key, red when refused.
- **People sign the money.** Above the limit only the CFO's passkey over the exact terms pays; no agent, tool or
  workflow can approve. People merge the code; `main`'s ruleset requires a pull request.
- **A new workflow waits for main.** The Claude GitHub App checks that the workflow it runs is the one on the default
  branch, so `@claude` answers once `claude.yml` is merged.
- **Not an audit.** A model's review is not a penetration test or an outside audit, and it can miss what it is not
  shown. The Scorecard's Code-Review check counts human approvals; an AI's comments do not raise it.
- **Test money only.** The Airwallex sandbox, the Alta testnet and test worlds.

## What the owner sets up (once)

1. **Install the Claude GitHub App** on this repository: <https://github.com/apps/claude> (a repository admin). `@claude`
   needs it for its push and comment token; without it the run fails at the token exchange. The review and the audit
   do not need it.
2. **The key:** the repository secret `KIT11_ANTHROPIC_API_KEY` is already set for the red team.
3. **The sealing key:** the repository secret `AI_FINDINGS_KEY`, 32 random bytes in base64 (`openssl rand -base64 32 |
   gh secret set AI_FINDINGS_KEY`). Until it is set, the weekly audit is red and the weekly red team is skipped, each
   saying so, and nothing is spent.
4. **Code scanning** is on for the repository (it is: CodeQL, OSV-Scanner and Scorecard upload there).

Each workflow is held by a test: [test/claude-mention.test.ts](../test/claude-mention.test.ts),
[test/claude-security-audit.test.ts](../test/claude-security-audit.test.ts),
[test/claude-security-review.test.ts](../test/claude-security-review.test.ts), the models they and the code name by
[test/model-ids.test.ts](../test/model-ids.test.ts), and this page by
[test/ai-engineering.test.ts](../test/ai-engineering.test.ts).

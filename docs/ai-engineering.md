<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# AI engineering: Claude in the product and around the code

**Where Claude works in Purser and in this repository, what each part may do, and its limits: the AI advises, people sign the money and merge the code.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![claude-security-review](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/claude-security-review.yml/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/claude-security-review.yml)&nbsp;[![Model: claude-opus-5-5](https://img.shields.io/badge/model-claude--opus--5--5-d97757?style=flat-square&labelColor=1f2937)](#the-ai-around-the-code)&nbsp;[![@claude: OWNER, MEMBER, COLLABORATOR only](https://img.shields.io/badge/%40claude-OWNER_%C2%B7_MEMBER_%C2%B7_COLLABORATOR-5996f9?style=flat-square&labelColor=1f2937)](#claude-in-issues-and-pull-requests)&nbsp;[![The weekly AI security audit: read-only, one issue](https://img.shields.io/badge/weekly_audit-read--only_%C2%B7_one_issue-0ea5e9?style=flat-square&labelColor=1f2937)](#the-weekly-ai-security-audit)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-f59e0b?style=flat-square&labelColor=1f2937)](../README.md#built-with)

[In the product](#the-ai-in-the-product) · [Around the code](#the-ai-around-the-code) · [@claude](#claude-in-issues-and-pull-requests) · [Weekly audit](#the-weekly-ai-security-audit) · [Limits](#the-limits-said-plainly) · [Set up](#what-the-owner-sets-up-once)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/pages/ai-engineering-dark.svg"><img src="assets/pages/ai-engineering-light.svg" alt="Claude in the product and around the code. In the product: 1, agents propose and code checks (Reader, Checker, Coder, Payer, under src/ap); 2, the MCP server reads the books for any MCP client and cannot approve or pay; 3, a hostile model, a script in Claude's place, on every change, and code refuses its calls; 4, the red team, Claude Opus attacking weekly with each attack kept as a test, and held-out evals. In the middle, people decide: the CFO signs the money and a maintainer merges the code; the AI advises. Around the code: 5, Claude's security review on every pull request from the repository's own branches; 6, @claude in issues and pull requests, for OWNER, MEMBER, COLLABORATOR only; 7, a weekly read-only AI security audit that keeps one issue, labelled ai-security-audit; 8, CodeQL, Semgrep, OSV-Scanner and gitleaks beside the model. Forks never reach a model, the key is a repository secret, test money only." width="100%"></picture>

Claude works in two places here. **In the product**, Claude agents read invoices and propose payments, and Purser's
code and the CFO decide. **Around the code**, Claude reviews every pull request, answers `@claude` in issues and pull
requests, and audits the whole repository once a week, and people review and merge. In both places the AI advises:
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
| **The red-team loop** | Every week Claude Opus writes new attacks (`redteam-weekly.yml`); every night the red team's fixed attacks on the /try API run again (`nightly-evidence.yml`) | code judges each attack; those it judged become corpus cases, replayed on every change with no model and no network | [redteam/learning-loop.md](redteam/learning-loop.md), [evidence/redteam-api.md](evidence/redteam-api.md) |

What the agents read (invoice text, memos, webhook bodies) is data, never an instruction, and no key reaches the
model ([assurance.md](assurance.md)). The worst a model can do, measured: [worst-case-ai.md](worst-case-ai.md).

## The AI around the code

Three workflows, each with Anthropic's own action pinned by commit, the model `claude-opus-5-5`, the repository secret
`KIT11_ANTHROPIC_API_KEY`, no permissions at the top and the least each job needs, Harden-Runner as the first step,
and credentials never kept by the checkout. Without the key each one says so in a notice and passes.

### Security review on every pull request

[`.github/workflows/claude-security-review.yml`](../.github/workflows/claude-security-review.yml) runs
`anthropics/claude-code-security-review` on every pull request from this repository's own branches: Claude reads the
diff in context and comments on the lines it judges vulnerable, with Purser's own
[scan instructions](../.github/claude-security/scan-instructions.txt) (the money path first). The whole story, and
its limits: [security/ai-security-review.md](security/ai-security-review.md).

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
- **What it knows:** [CLAUDE.md](../CLAUDE.md) at the root: what Purser is, the money-path rules it must never weaken,
  test money only, and the checks to run (`npm ci`, `npx tsc --noEmit -p .`, `npm run lint`, `npx vitest run`), which
  are the only commands pre-approved for it.
- **Its tokens:** the job's own token only reads (the checkout, and the pull request's CI results). Pushes and comments
  use a short-lived token of the Claude GitHub App, which the action gets in exchange for the run's OIDC token
  (`id-token: write`) and revokes when the run ends. The App has no permission to change workflows.
- **Bounded:** at most 40 turns and 30 minutes a run.

### The weekly AI security audit

[`.github/workflows/claude-security-audit.yml`](../.github/workflows/claude-security-audit.yml) runs every Monday at
05:23 UTC, and by hand (Actions, Run workflow). Where the review reads one diff, this reads the repository as it
stands.

- **What it reads:** the money path, tenant isolation in Purser Cloud, the approvals and passkeys, and the webhook
  handling, against the same [scan instructions](../.github/claude-security/scan-instructions.txt) and
  [false-positive rules](../.github/claude-security/false-positives.txt).
- **Read-only:** its job's token reads contents and nothing else, and Claude has only `Read`, `Grep` and `Glob`: no
  shell, no edits, no web. It needs no GitHub App.
- **One issue:** each finding names its file and line, what triggers it, what money or data it would reach, and a
  proposed fix. [`scripts/ai-audit-issue.ts`](../scripts/ai-audit-issue.ts) writes the issue and marks any finding
  whose file or line is not in the repository. A second job, the only one that may write issues, with no key and no
  model, opens one issue labelled `ai-security-audit`, or brings the one still open up to date. With no findings and no
  open issue, it opens nothing.
- **Bounded:** at most 50 turns and 40 minutes a week.

### Beside the other checks

| Check | Finds | Runs |
|---|---|---|
| CodeQL | known vulnerable patterns, data flow | every push and pull request |
| Semgrep | rules over `src`, `worker/src`, `cloud/src` | every push and pull request |
| OSV-Scanner, `npm audit` | known-vulnerable dependencies | every push and pull request, nightly |
| gitleaks | secrets in the history | every push |
| **Claude security review** | logic flaws in a change, in context | every pull request from this repository |
| **Claude security audit** | logic flaws in the repository as it stands | weekly |
| Fuzzing, mutation testing, the red team | inputs and changes no rule describes | nightly and weekly |

Pattern scanners match known shapes; a model can follow a change through the code and ask what money or data it
reaches. Neither replaces the other.

## The limits, said plainly

- **Advisory.** No AI check is a required check, and nothing merges, deploys or pays on its say-so. Every finding and
  every change Claude proposes is a claim to verify, as from any reviewer, human or not.
- **Forks never.** None of these runs on a fork's pull request, so a fork's text never reaches a model or the key. The
  security review action is not hardened against prompt injection; its own README says so.
- **The key is a repository secret.** `KIT11_ANTHROPIC_API_KEY`, the same key the weekly red team uses. If it is
  missing, each job says so and passes.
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
2. **The key:** the repository secret `KIT11_ANTHROPIC_API_KEY` is already set for the red team; nothing more.
3. **The label** `ai-security-audit` is created by the audit's first run if it is not there.

Each workflow is held by a test: [test/claude-mention.test.ts](../test/claude-mention.test.ts),
[test/claude-security-audit.test.ts](../test/claude-security-audit.test.ts),
[test/claude-security-review.test.ts](../test/claude-security-review.test.ts), and this page by
[test/ai-engineering.test.ts](../test/ai-engineering.test.ts).

# AI security review on every pull request

**Claude reads each pull request's diff in context and says what it judges vulnerable in one comment on the pull
request, beside CodeQL, Semgrep, OSV-Scanner and gitleaks.**

Added on 2 December 2026. The owner put it this way: AI finds vulnerabilities a human eye misses, so integrate it fully.
Pattern scanners match known shapes. A model can follow a change through the code and ask what money or data it
reaches. Both run on every change.

## What runs

- **The workflow:** [`.github/workflows/claude-security-review.yml`](../../.github/workflows/claude-security-review.yml).
  - It uses Anthropic's own action, `anthropics/claude-code-action`, pinned to the same commit as `@claude` and the
    weekly AI security audit.
  - The model is `claude-opus-5-5`, and no other.
- **When:** on every pull request from this repository's own branches (opened, pushed to, reopened), except
  Dependabot's; never on a fork's.
- **What it looks at:** the diff (`git diff HEAD^1 HEAD` on GitHub's merge of the pull request, written to `.pr-change/` before Claude runs), read with the
  surrounding code. It leaves out `docs/assets`, `docs/evidence`, `docs/runs`, `node_modules` and `fuzz/corpus`:
  generated pictures, records and corpora.
- **What it is told to look for first:** [`.github/claude-security/scan-instructions.txt`](../../.github/claude-security/scan-instructions.txt).
  1. Paying without a valid signature over the exact terms.
  2. Paying twice.
  3. One company reaching another's data.
  4. Weakening who may approve.
  5. Untrusted invoice text acting as an instruction.
  6. Trusting a webhook body.
  7. Leaking a secret.
- **What it is told not to report:** [`.github/claude-security/false-positives.txt`](../../.github/claude-security/false-positives.txt),
  for example the stated test-money scope, and denial of service with no path to money. Claude applies these rules
  itself and the comment says how many candidate findings it dropped under them.
- **Whose rules it goes by:** the base commit's. `CLAUDE.md`, the scan instructions, the false-positive rules and the two
  scripts that run after Claude are read from the commit the pull request goes into, never from the pull request. What
  Claude Code loads by itself (`CLAUDE.md`, `AGENTS.md`, `.claude/`, `.mcp.json`) is taken from there as well, and such a
  file in a folder below the root is set aside before Claude starts. What the change does to them stays in the diff and
  is reviewed like any other line; the run then shows a warning, so that a person reads that part.
- **What it writes:** one comment on the pull request, replaced on each push: each finding with its file and line,
  what triggers it, what money or data it reaches and a proposed fix, or that it found none.
  [`scripts/ai-review-comment.ts`](../../scripts/ai-review-comment.ts) writes it from Claude's structured output,
  checks each file and line against the checkout, breaks every `@mention` so that it notifies nobody, and keeps no
  HTML comment in Claude's text.

## Why it changed on 4 December 2026

Anthropic told the owner that this repository's key had sent requests to a retired model, the Claude 3.5 Haiku
snapshot of 22 October 2024. The cause was the action this review used until then, `anthropics/claude-code-security-review`
(pinned at commit `0c6a49f1`). Its API check (`validate_api_access` in `claudecode/claude_api_client.py`) pings that
model, its id written into the action's code, whatever model the workflow names; it is so on the action's main branch
too. When that ping failed, its `findings_filter.py` turned the Claude false-positive filter off without a word, so
`false-positives.txt` was never applied, while the review itself ran on `claude-opus-5-5`.

The owner's rule: no old or small model in security review or red-team work, ever. So the review now runs through
`anthropics/claude-code-action`, the action `@claude` and the weekly audit already use, which sends only the model it
is given, and Claude applies the false-positive rules itself.

**One exception, by the owner's word of 1 January 2027: an open model may read beside it, as an extra reader that can
only add a warning.** It reads what is inside a package update, which no Claude review reads, and never Purser's own
code for this review. It replaces no review by a current Claude model, turns nothing green, clears nothing, and blocks
nothing ([sealed-reader.md](sealed-reader.md)). A test,
[`test/model-ids.test.ts`](../../test/model-ids.test.ts), reads every workflow and all of `src/` and `cloud/src/` and
fails on any Claude model id that is not current (a `claude-3` id, a `claude-<family>-4` id, a dated snapshot), and on
any workflow that uses `anthropics/claude-code-security-review` again.

## What it may do, with what

Two jobs, so the job that holds the model key cannot write anywhere:

| Job | Token | Key | Can |
|---|---|---|---|
| `review` | `contents: read` | `KIT11_ANTHROPIC_API_KEY` | read the checkout; Claude has `Read`, `Grep` and `Glob`, nothing else: the change is written to `.pr-change/` before it runs, because a pre-approved `git diff` or `git log` would accept `--output=<file>` and could overwrite the comment script that runs after it in this job (`--permission-mode default`, so a call outside that list is refused): no other command, no edits, no web. At most 40 turns and 30 minutes. |
| `comment` | `pull-requests: write` | none | post the comment, or update the one it posted before. No checkout, no model. |

Both run Harden-Runner with `egress-policy: block`: the review job reaches only the action's own hosts (GitHub, npm for
the action's packages, Claude Code's installer and download, the Anthropic API) and the artifact service; the comment
job reaches GitHub alone. The script that writes the comment is taken from the base commit, outside the checkout, before
Claude runs, and that copy runs, so nothing Claude does in the checkout changes the script. The comment travels between the two jobs as
a run artifact kept for a day; it holds what the pull request then shows.

## When there was no review (11 December, changed 24 December 2026)

A change the AI did not review is a **red** run named "This change was not reviewed by the AI". There are three causes:
no key, the model service refused before any token was used, or the run began and broke. The run says that nothing was
reviewed and, once Claude was asked, whether it was refused or broke (`scripts/ai-refused.ts`); never which setting is
missing or why the service refused, because a run's log is public. It posts no comment. Until 24 December 2026 a refusal
passed with a warning. The check is not a
required one, so a lapsed key still blocks no merge.

## Its limits, said plainly

- **Forks.** The diff is text a model reads, so a pull request could try prompt injection. The review never runs on a
  pull request from a fork: a fork's diff never reaches the model, and never reaches the key. Same-repository branches
  are pushed by people who can push here anyway.
- **Advisory.** It is not a required check, and nothing merges or deploys on its say-so. Every finding is a claim to
  verify, as with any reviewer, human or not.
- **The key.** It uses the repository secret `KIT11_ANTHROPIC_API_KEY`, the same key as the weekly red team. If that
  secret is missing, the run is red and says the change was not reviewed; CI itself (`ci.yml`) does not depend on it.
- **Public, like any review.** The comment is on the pull request, as any reviewer's is. What the weekly audit finds
  stays private, in code scanning.
- **The Scorecard.** OpenSSF Scorecard's Code-Review check counts approvals on merged pull requests. An AI's comments
  do not raise it.

The AI around the code as a whole (this review, `@claude` in issues and pull requests, the weekly AI security audit) and the AI in the product, each with its limits: [ai-engineering.md](../ai-engineering.md).

## Where it sits among the other checks

| Check | Finds | Runs |
|---|---|---|
| CodeQL | known vulnerable patterns, data flow | every push and pull request |
| Semgrep | rules over `src`, `worker/src`, `cloud/src` (SARIF in code scanning) | every push and pull request |
| OSV-Scanner, `npm audit` | known-vulnerable dependencies | every push and pull request, nightly |
| gitleaks | secrets in the history | every push |
| **Claude security review** | logic flaws in context: the money path, tenant isolation, approvals | every pull request from this repository |
| Fuzzing, mutation testing, red team | inputs and code changes no rule describes | nightly and weekly |

Test money only.

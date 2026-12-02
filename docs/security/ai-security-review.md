# AI security review on every pull request

**Claude reads each pull request's diff in context and comments on the lines it judges vulnerable, beside CodeQL,
Semgrep, OSV-Scanner and gitleaks.**

Added on 2 December 2026. The owner put it this way: AI finds vulnerabilities a human eye misses, so integrate it fully.
Pattern scanners match known shapes. A model can follow a change through the code and ask what money or data it
reaches. Both run on every change.

## What runs

- **The workflow:** [`.github/workflows/claude-security-review.yml`](../../.github/workflows/claude-security-review.yml).
  - It uses Anthropic's own action, `anthropics/claude-code-security-review`, pinned by commit like every action here.
  - The model is `claude-opus-5-5`.
- **When:** on every pull request from this repository's own branches (opened, pushed to, reopened), except
  Dependabot's; never on a fork's.
- **What it looks at:** the diff, read with the surrounding code. It leaves review comments on the lines it flags;
  since v1.7.0 it keeps no run artefact of its findings (`upload-results: false`), which anyone who can read the
  repository could download.
- **What it is told to look for first:** [`.github/claude-security/scan-instructions.txt`](../../.github/claude-security/scan-instructions.txt).
  1. Paying without a valid signature over the exact terms.
  2. Paying twice.
  3. One company reaching another's data.
  4. Weakening who may approve.
  5. Untrusted invoice text acting as an instruction.
  6. Trusting a webhook body.
  7. Leaking a secret.
- **What it is told not to report:** [`.github/claude-security/false-positives.txt`](../../.github/claude-security/false-positives.txt),
  for example the stated test-money scope, and denial of service with no path to money.

## Its limits, said plainly

- **Forks.** The action is not hardened against prompt injection; its own README says so. So it never runs on a pull
  request from a fork: a fork's diff never reaches the model, and never reaches the key.
- **Advisory.** It is not a required check, and nothing merges or deploys on its say-so. Every finding is a claim to
  verify, as with any reviewer, human or not.
- **The key.** It uses the repository secret `KIT11_ANTHROPIC_API_KEY`, the same key as the weekly red team. If that
  secret is missing, the job says so and passes, so it never turns CI red.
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

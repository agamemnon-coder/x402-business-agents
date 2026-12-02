---
description: Security review of this branch's changes, tuned for Purser's money path (signatures, double payment, tenants, approvers, untrusted text, webhooks, secrets)
argument-hint: "[base ref, default origin/main]"
allowed-tools: Bash(git diff:*), Bash(git log:*), Bash(git merge-base:*), Read, Grep, Glob
---

The base is `$ARGUMENTS`, or `origin/main` when that is empty. Review the changes from the merge base with it to HEAD
(`git merge-base <base> HEAD`, then `git diff <that commit>`) for vulnerabilities. Read the changed files in full, and the code they call, before you judge.

1. Read `.github/claude-security/scan-instructions.txt`: its seven areas are what to look at first and hardest (pay
   without a valid signature over the exact terms; pay twice; one company reaching another's data; weakening who may
   approve; untrusted text acting; trusting a webhook body; leaking a secret).
2. Read `.github/claude-security/false-positives.txt` and do not report what it lists.
3. Check each changed path against the invariants in `docs/assurance.md` and the money-path rules in `AGENTS.md`. A
   change that touches one must come with a test of the refusal, not only the success: say so if it does not.

Report only findings you can tie to a concrete input. For each: severity (high, medium, low), the file and line, the
input that triggers it, what money or data it reaches, and the smallest fix. Then list what you checked and found
sound, in one line each. If nothing is found, say so; do not pad. Do not edit files.

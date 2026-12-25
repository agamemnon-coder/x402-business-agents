# Vulnerability disclosure policy

**What you may test, how to report it, what we promise in return, and how a report becomes a fix and an advisory.**
The short form is [SECURITY.md](../../SECURITY.md); this is the full policy behind it. Purser is a project with one
maintainer ([GOVERNANCE.md](../../GOVERNANCE.md)) that moves test money only (the Airwallex sandbox, Alta (formerly
Metal) testnet). No reward is offered: this is a vulnerability disclosure programme, not a bug bounty (what a bounty
would need first is [at the end](#bug-bounty-readiness)).

## Scope

| In scope | Out of scope |
|---|---|
| This repository: every file on `main` and in the latest release ([SECURITY.md, Supported versions](../../SECURITY.md#supported-versions)) | The partners' own systems: Airwallex (and its sandbox), Alta / Metal, Airi, T:0, Moneybird. Report to them. |
| The deployed test sites: the relay `https://kit11.max-31b.workers.dev` and Purser Cloud's test deployment `https://purser-try.max-31b.workers.dev` (the hosts `cloud/src/hostOrigin.ts` names), including `/try`, `/try/sign`, `/mcp` and the console | The platforms under them: Cloudflare, GitHub, npm, Anthropic. Report to them. |
| The packages published from this repository (npm, PyPI, the MCP server) | Denial of service, load or volumetric testing against the test sites; spam; social engineering of anyone; physical attacks |
| A domain Purser gets later, once it is added here ([domain.md](domain.md)) | A vulnerability in a dependency with no path to exploit it in Purser: report it upstream (we track those through OSV-Scanner and VEX, [vex/README.md](vex/README.md)) |
| | Findings that need a real person's device, account or passkey other than your own |

What matters most, because it is what Purser protects: anything that weakens one of the seven money-path invariants in
[CLAUDE.md](../../CLAUDE.md#never-weaken-these-the-money-path) (a payment approved without the CFO's passkey over the
exact terms, one cent changed after signing and still paid, a payment made twice, one company reaching another's data,
a webhook that moves money, text treated as instructions, a secret leaked). The full list, with the code that
enforces each: [docs/assurance.md](../assurance.md).

## How to test

- Use your own accounts: the public `/try` gives you a test company of your own; create passkeys on your own device.
- Stop at the proof: once you can show the issue, stop. Do not read, change or delete data that is not yours; if you
  reach some, stop, report it, and do not keep a copy.
- Keep the load low: no automated scanning faster than a person browsing (a few requests a second at most). The sites
  rate-limit, and a limit you hit is not a finding.
- No persistence: no back doors, no accounts left behind, nothing that runs after you stop.
- Never use a real payment credential, bank account or live API key against any part of Purser.

## How to report

Privately, through GitHub's private vulnerability reporting:
<https://github.com/agamemnon-coder/x402-business-agents/security/advisories/new>. If you cannot use it, ask the
maintainer for a private channel through <https://github.com/agamemnon-coder>, with no details in public. Never in a
public issue, pull request, discussion or comment. Say what is affected (route, file, commit), how to reproduce it, and
what an attacker gains. The machine-readable form is `/.well-known/security.txt` on both test sites (RFC 9116).

## What happens to a report

```mermaid
flowchart LR
  R["Report<br/>private vulnerability<br/>reporting"] --> D["Draft advisory<br/>private: reporter<br/>and maintainer"]
  D --> T["Triage<br/>in scope? severity?"]
  T --> F["Fix in the advisory's<br/>temporary private fork,<br/>with a test of the refusal"]
  F --> P["PATCH release<br/>test sites redeployed"]
  P --> C["CVE requested<br/>through GitHub"]
  C --> A["Advisory published<br/>reporter credited"]
```

1. **The report is a draft advisory.** GitHub's private vulnerability reporting files it as a draft security advisory
   that only the reporter and the maintainer see. A report that came another way is entered as a draft advisory by the
   maintainer, who adds the reporter as a collaborator.
2. **Triage** in the advisory: in scope or not, and how severe, with the reporter.
3. **The fix** is made in the advisory's temporary private fork, never on a public branch, with a regression test that
   fails before the fix and, when it touches the money path, a test of the refusal (CLAUDE.md).
4. **Release**: a PATCH release whose notes name the advisory, and the test sites redeployed if affected
   ([docs/releasing.md](../releasing.md)).
5. **Disclosure**: a CVE is requested through GitHub (a CVE Numbering Authority) when the issue affects users, and the
   advisory is published with the reporter's credit, unless they ask to stay anonymous; the credit is also listed in
   [SECURITY.md](../../SECURITY.md#credit).

Findings of the weekly AI security audit and the AI review of pull requests go to GitHub code scanning (people with
write access only), never into a public issue ([ai-engineering.md](../ai-engineering.md#the-weekly-ai-security-audit)).

## Timeline (our service levels)

| When | What | |
|---|---|---|
| 3 working days | acknowledged, with who is looking at it | as SECURITY.md promises |
| 10 working days | in scope or not, and severity | as SECURITY.md promises |
| 90 days at the latest | coordinated disclosure, sooner once the fix is out, at a date agreed with the reporter | as SECURITY.md promises |

Severity: CVSS v4.0 where it helps, with one rule above it: anything that breaks a money-path invariant is **critical**
whatever its score. Targets for a fix once triaged (targets, set by one maintainer, not guarantees): critical 7 days,
high 30 days, medium 60 days, low by the 90-day disclosure. If a fix takes longer than 90 days we agree a later date
with the reporter and say why in the advisory; the reporter may disclose after 90 days if we stop answering.

No report has come through this process yet (SECURITY.md's credit list, 1 December 2026), so none of these times has
been measured; the first reports will be the record.

## Safe harbour

The following is the disclose.io Safe Harbor template, used verbatim under its CC0-1.0 dedication, from
<https://github.com/disclose/dioterms/blob/master/terms/safe-harbor/en-US.md> (read on 4 December 2026). "We" is the
maintainer of this repository; "this policy" is this page; the "Official Channels" are those in
[How to report](#how-to-report).

> When conducting vulnerability research, according to this policy, we consider this research conducted under this
> policy to be:
>
> - Authorized concerning any applicable anti-hacking laws, and we will not initiate or support legal action against
>   you for accidental, good-faith violations of this policy;
> - Authorized concerning any relevant anti-circumvention laws, and we will not bring a claim against you for
>   circumvention of technology controls;
> - Exempt from restrictions in our Terms of Service (TOS) and/or Acceptable Usage Policy (AUP) that would interfere
>   with conducting security research, and we waive those restrictions on a limited basis; and
> - Lawful, helpful to the overall security of the Internet, and conducted in good faith.
>
> You are expected, as always, to comply with all applicable laws. If legal action is initiated by a third party
> against you and you have complied with this policy, we will take steps to make it known that your actions were
> conducted in compliance with this policy.
>
> If at any time you have concerns or are uncertain whether your security research is consistent with this policy,
> please submit a report through one of our Official Channels before going any further.
>
> Note that the Safe Harbor applies only to legal claims under the control of the organization participating in this
> policy, and that the policy does not bind independent third parties.

What that last sentence means here: it does not cover the partners or the platforms in the out-of-scope column
(Airwallex, Alta, Cloudflare, GitHub and the others), whose own policies apply to their systems. It has not been
reviewed by a lawyer.

## Bug bounty readiness

No money is promised, and none will be until every line below is done. Where Purser stands on 4 December 2026:

| What a bounty needs first | Status |
|---|---|
| A budget the company has set aside, and a reward table by severity, published before the first report | Not in place |
| A legal entity that can pay researchers across borders, and the tax and sanctions checks that come with it | Not in place |
| A second person who can triage when the maintainer is away (a bounty brings volume and deadlines) | Not in place: one maintainer ([GOVERNANCE.md](../../GOVERNANCE.md)) |
| The disclosure programme run for a while, with its service levels met and measured (the records of real reports) | Policy in place (this page); no report yet, so nothing measured |
| A scope with production-like test environments separate from anyone's personal accounts, and researcher test accounts | Partly: `/try` gives each visitor a test company; no dedicated researcher accounts |
| Rules for duplicates, AI-generated reports and out-of-scope findings, published | Not in place |
| The safe harbour reviewed by a lawyer for the owner's jurisdiction | Not done |
| A platform chosen (a bounty platform or self-run), with its own terms | Not chosen |
| Its own domain, with signed security.txt, CAA and CT monitoring ([domain.md](domain.md)) | Partly: the domain, its CAA records and a daily CT watch are in place; the signature on security.txt is still to come |
| Real money in scope (until then, the incentive and the impact of most findings are low) | Not in place: test money only |

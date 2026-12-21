<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Responsible disclosure policy

**How to report a vulnerability in Purser, the rules you follow, what we promise in return (an answer within 3 working days, no legal action when you follow the rules, credit), and the safe harbour: coordinated vulnerability disclosure as the Dutch NCSC describes it.**

[![Template, not legal advice](https://img.shields.io/badge/template-not_legal_advice-475569?style=flat-square&labelColor=1f2937)](#document-control)&nbsp;[![Reviewed by counsel: no](https://img.shields.io/badge/reviewed_by_counsel-no-f43f5e?style=flat-square&labelColor=1f2937)](#document-control)&nbsp;[![Published: always](https://img.shields.io/badge/published-always-16a34a?style=flat-square&labelColor=1f2937)](#document-control)&nbsp;[![Nederlands](https://img.shields.io/badge/Nederlands-kwetsbaarheid_melden-5996f9?style=flat-square&labelColor=1f2937)](kwetsbaarheid-melden.md)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Published |
|---|---|---|---|---|---|
| The maintainer | 1.0 | 21 December 2026 | 21 June 2027 | No | At `/responsible-disclosure`, always |

> [!IMPORTANT]
> **Not legal advice; not reviewed by counsel.** The public, short form of
> [docs/security/disclosure-policy.md](../../security/disclosure-policy.md) (which holds the full process, the
> disclose.io safe harbour text and the timeline) and of [SECURITY.md](../../../SECURITY.md), written along the Dutch
> NCSC's guideline for coordinated vulnerability disclosure (Leidraad Coordinated Vulnerability Disclosure, 2018).
> Published always at `/responsible-disclosure`; the Dutch text, [kwetsbaarheid-melden.md](kwetsbaarheid-melden.md), at
> `/nl/kwetsbaarheid-melden`.

## 1. We want to hear from you

Purser guards payments, so its security matters to us. If you find a weakness in one of our systems, please tell us,
so we can fix it before anyone misuses it. Purser runs on test money only: no real funds are at stake, but the
protections are meant to hold as if they were.

## 2. How to report

1. Report privately, as a GitHub security advisory:
   [github.com/agamemnon-coder/x402-business-agents/security/advisories/new](https://github.com/agamemnon-coder/x402-business-agents/security/advisories/new),
   or by e-mail to **security@purseragent.com**. Never in a public issue, pull request, discussion or social media post.
2. Say what is affected (the address, route, file or commit), how to reproduce it, and what an attacker could gain. A
   report in English or Dutch is fine.
3. Report as soon as you can after you find it. Leave contact details if you want us to reach you; you may also report
   anonymously.

## 3. What is in scope

- The website purseragent.com and its pages, files and APIs.
- Purser Cloud's test deployment (`purser-try.max-31b.workers.dev`), including `/try`, `/mcp` and the console.
- The code in the public repository and the packages published from it.

Out of scope: the systems of our partners and providers (Airwallex, Alta, Anthropic, Cloudflare, GitHub and the others
on our [subprocessors](https://purseragent.com/subprocessors) page): report to them. Also out of scope: findings that
need someone else's device, account or passkey.

## 4. The rules

When you investigate, you:

1. do not cause damage, and stop as soon as you can show the weakness;
2. do not read, copy, change or delete more data than you need to show it, and delete any data you obtained once you
   have reported it;
3. use only your own accounts and test companies, and never a real payment credential, bank account or live key;
4. do not run denial-of-service attacks, load tests, brute-force attacks or automated scans faster than a person
   browsing;
5. do not use social engineering, phishing or physical attacks, and do not install malware or leave a back door;
6. do not share the weakness with others until it is fixed and we have agreed on disclosure.

## 5. What we promise

1. We confirm your report **within 3 working days** and tell you who is looking at it, and **within 10 working days**
   whether it is in scope and how serious we think it is.
2. We keep you informed while we fix it.
3. **If you followed these rules, we will not take legal action against you and will not report you to the police**
   for your investigation. Your research is authorised for our systems within this policy, and we waive the
   restrictions of our terms of service and acceptable use policy that would stand in its way.
4. We treat your report confidentially and do not share your personal details with others without your permission,
   unless the law requires it.
5. We aim to fix it and disclose it together with you, normally **within 90 days**, and we credit you in the advisory
   unless you prefer not to be named.
6. We offer no reward: this is a disclosure programme, not a bug bounty.

## 6. What this cannot promise

We cannot bind others. Our promise does not cover our partners' or providers' systems, and the Public Prosecution
Service (Openbaar Ministerie) decides independently whether to prosecute; following this policy and its rules is what
it looks at.

## See also

- [kwetsbaarheid-melden.md](kwetsbaarheid-melden.md): the Dutch text.
- [docs/security/disclosure-policy.md](../../security/disclosure-policy.md): the full policy and timeline.

## Notes for counsel

- Along the NCSC Leidraad CVD (2018): the reporter's rules, the organisation's promises, no report to the police when
  the rules are followed, confidentiality of the reporter's details.
- The Public Prosecution Service's policy on ethical hacking applies independently; the policy says so and promises
  nothing on its behalf.
- The safe harbour waiver of the terms and the AUP: check it fits the final terms.

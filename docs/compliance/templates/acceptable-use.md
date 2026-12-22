<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Acceptable use policy

**What you may and may not do with Purser's website, Purser Cloud, the demo, the API, the MCP server and the agent endpoints: test money only, nothing unlawful, no attacks, and automated access within robots.txt.**

[![Template, not legal advice](https://img.shields.io/badge/template-not_legal_advice-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Reviewed by counsel: no](https://img.shields.io/badge/reviewed_by_counsel-no-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Published: always](https://img.shields.io/badge/published-always-007f78?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Nederlands](https://img.shields.io/badge/Nederlands-aanvaardbaar_gebruik-007f78?style=flat-square&labelColor=0b1c2c)](aanvaardbaar-gebruik.md)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Published |
|---|---|---|---|---|---|
| The maintainer | 1.0 | 21 December 2026 | 21 June 2027 | No | At `/acceptable-use`, always |

> [!IMPORTANT]
> **Not legal advice; not reviewed by counsel.** Published always at `/acceptable-use` (the Dutch text,
> [aanvaardbaar-gebruik.md](aanvaardbaar-gebruik.md), at `/nl/aanvaardbaar-gebruik`). Part of the terms of service
> once those are live.

## 1. Where it applies

This policy applies to everyone who uses purseragent.com, Purser Cloud, the public demo, Ask Purser, the API, the MCP
server and the agent endpoints (the agent card, A2A, x402 discovery), whether a person or software acting for one.

## 2. Test money only

1. Purser runs on test money only. Do not connect or enter a live bank or payment account, a live API key, a real card
   number or a real payment credential anywhere in Purser.
2. Do not upload real personal data or real invoices to the public demo or Ask Purser. In a pilot, upload only what
   the pilot needs, as the pilot agreement says.

## 3. Nothing unlawful

Do not use Purser to:

1. commit or help with fraud, money laundering, terrorist financing or tax evasion;
2. pay, or prepare a payment to, a person or entity on an EU, UN or Dutch sanctions list, or evade sanctions;
3. process personal data without a lawful basis, or upload special categories of personal data;
4. infringe anyone's intellectual property, privacy or other rights;
5. impersonate Purser or anyone else, for example to ask someone to approve a payment or change bank details.

## 4. No attacks

Do not:

1. try to reach another company's data, an account that is not yours, or a part of Purser you were not given;
2. try to make a payment run without the CFO's passkey over the exact terms, or try to change its terms after signing;
3. circumvent a rate limit, the bot check, a passkey check, a tenant boundary or any other security control;
4. send malware, or run a denial-of-service attack, a load test or volumetric scanning against Purser;
5. feed Purser text written to make its agents act against your company's limits or instructions (prompt
   injection), except as security research under the
   [responsible disclosure policy](responsible-disclosure.md), stopping at the proof.

Security research that follows the responsible disclosure policy is welcome and covered by its safe harbour.

## 5. Automated access and AI agents

1. Crawlers and AI agents are welcome on the public pages, as `/robots.txt` and its Content Signals say. Do not fetch
   the paths `/robots.txt` disallows, and do not scrape or bulk-download beyond what it allows.
2. Keep your request rate low (no faster than a person browsing, unless an API's documentation allows more) and
   identify your software in its User-Agent.
3. Do not submit the pilot form or any other form automatically, and do not create accounts or test companies in
   bulk.

## 6. What we may do

If we reasonably believe this policy is broken, we may block or rate-limit the traffic, suspend access (the terms of
service, clause 19), remove the data concerned, and report it to the authorities where the law asks for it.

## 7. Reporting abuse

Report abuse, phishing in Purser's name or a security problem to **security@purseragent.com**, or privately as a
GitHub security advisory, as `/.well-known/security.txt` says.

## See also

- [aanvaardbaar-gebruik.md](aanvaardbaar-gebruik.md): the Dutch text.
- [responsible-disclosure.md](responsible-disclosure.md) and [terms-of-service.md](terms-of-service.md).

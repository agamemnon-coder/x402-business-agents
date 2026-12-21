<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Service level statement

**What a customer of Purser Cloud can expect today: best effort during the pilot, no service level agreement and no service credits, the objectives the owner watches, where the status is, and how support and maintenance work.**

[![Template, not legal advice](https://img.shields.io/badge/template-not_legal_advice-475569?style=flat-square&labelColor=1f2937)](#document-control)&nbsp;[![Reviewed by counsel: no](https://img.shields.io/badge/reviewed_by_counsel-no-f43f5e?style=flat-square&labelColor=1f2937)](#document-control)&nbsp;[![SLA: none, best effort](https://img.shields.io/badge/SLA-none%2C_best_effort-f59e0b?style=flat-square&labelColor=1f2937)](#1-best-effort)&nbsp;[![Nederlands](https://img.shields.io/badge/Nederlands-serviceniveau-5996f9?style=flat-square&labelColor=1f2937)](serviceniveau.md)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Published |
|---|---|---|---|---|---|
| The maintainer | 0.1 (draft) | 21 December 2026 | When a paid plan is offered | No | Only while the site's Worker has `PURSER_LEGAL_ENTITY` |

> [!IMPORTANT]
> **Template, not legal advice; not reviewed by counsel.** Part of the terms of service (clause 14). Rendered at
> `/service-levels` (and the Dutch text, [serviceniveau.md](serviceniveau.md), at `/nl/serviceniveau`) only while the
> site's Worker has `PURSER_LEGAL_ENTITY`. The objectives come from [docs/ops/slo.md](../../ops/slo.md); none has been
> measured over a month yet.

## 1. Best effort

1. During the pilot, and on the public demo, Purser is provided **on a best-effort basis**. There is **no service level
   agreement**, no guaranteed availability and no service credits.
2. Purser is run by one person. We answer as fast as we can, but not around the clock, except for security incidents
   and personal data breaches (clause 5).

## 2. The objectives we watch

These are objectives, not promises. They are what the owner watches and acts on:

| What | Objective |
|---|---|
| Purser Cloud's health check answering | 99.5% of checks over 30 days |
| A payment executed only with an approval over exactly its terms | Every one; a single miss is an incident |
| A bill paid more than once | Never; a single one is an incident |
| Reconciliation finding no difference | Every run, with no gap over 3 hours |

How each is measured, and what happens when one is missed, is in the objectives document. No month has been measured
yet; we will publish the first measured month when there is one.

## 3. Status

The current state of the site and of Purser Cloud is at [purseragent.com/status](https://purseragent.com/status).

## 4. Maintenance

We may update Purser at any time; most updates cause no interruption. We announce planned work that we expect to
interrupt the service on the status page beforehand where we can.

## 5. Incidents

A security incident or a personal data breach that affects your company is handled as the
[incidents page](https://purseragent.com/incidents) says: for your data in Purser Cloud we tell you within 48 hours of
becoming aware of a personal data breach (the data processing agreement, clause 8).

## 6. Support

Questions about the service: reply to the e-mail your pilot started with, or write to the contact on the
[legal page](https://purseragent.com/legal). Privacy: **privacy@purseragent.com**. Security: **security@purseragent.com**.
We aim to answer a question within 3 working days.

## See also

- [serviceniveau.md](serviceniveau.md): the Dutch text.
- [docs/ops/slo.md](../../ops/slo.md): the objectives in full.

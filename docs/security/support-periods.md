# Security support periods

The Cyber Resilience Act asks a manufacturer to set a support period for each product with digital elements it places
on the market: the time it handles that product's vulnerabilities and ships security updates, free of charge, at least
five years unless the product is expected to be used for less (Regulation (EU) 2024/2847, Art. 13(8)), and to tell users
when it ends (Annex II). The product rules apply from 11 December 2027; Purser declares its periods now, before the first
paid offer, as the regulatory perimeter's owner action (row 10) says.

Nothing of Purser is on the market yet: Purser OS and the Purser Key are pre-release, the packages are free downloads
and Purser Cloud runs pilots on test money only. So no support period is running; each starts at the product's first
release, as below.

| Product | Status today | Security support period |
|---|---|---|
| Purser OS (the appliance and the Workstation images) | pre-release | pre-release, no support period yet; at first release: 5 years of security updates from that release |
| Purser Key firmware | pre-release (prototype) | pre-release, no support period yet; at first release (the first device offered): 5 years of security updates from that release |
| npm packages (purser-client, n8n-nodes-purser, purser-pq-webauthn, purser-pq-scan) | free downloads, before the first paid offer | pre-release, no support period yet; at first release (the first paid offer, when they count as placed on the market): 5 years of security updates for the major version then current |
| Purser Cloud | pilot, test money only | pre-release, no support period yet; at first release: security updates for as long as the service runs, and at least 5 years for anything it is the remote data processing of |

## What a support period gives

- Vulnerabilities in the product are handled as [SECURITY.md](../../SECURITY.md) and the
  [disclosure policy](disclosure-policy.md) say, and reported as the CRA's runbook says once that duty applies.
- Security fixes ship as updates, free of charge, with an advisory, for the whole period.
- The end date is published with each release (its notes in [docs/releases/](../releases/)) and in this table, once the
  first release sets it.

Until a product's first release, security fixes land on `main` and in the latest release, as
[SECURITY.md](../../SECURITY.md#supported-versions) says.

## Where it is said

- This page, the source for the others.
- The `/security` page, card "Security support periods" ([src/redesign/supportPeriods.ts](../../src/redesign/supportPeriods.ts),
  which refuses to render when this table no longer says what it shows).
- [SECURITY.md](../../SECURITY.md#security-support-periods), the policy `/.well-known/security.txt` names.

Tests: [test/support-periods.test.ts](../../test/support-periods.test.ts).

**Counsel: open:** the CRA class of Purser OS and the Purser Key, and whether the free packages already count as placed
on the market while Purser Cloud is sold (the regulatory perimeter's C9 and C10).

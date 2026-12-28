# Data flows and trust boundaries per area (P01-002)

[docs/security.md](../security.md#trust-boundaries) draws the boundaries of the runner, the relay and Purser Cloud.
This page draws the other areas: Purser OS, the hardware, Sentinel and the trust services, plus Cloud, the public site
and Security in one view each. A dashed box is a trust boundary: what crosses it is checked on the way in. Every path named here
exists (`test/data-flows.test.ts`).

## Cloud

```mermaid
flowchart LR
  subgraph Internet
    P[Person: browser, passkey]
    R[Runner: sync key, PQ proof]
    W[Bank webhooks]
  end
  subgraph Worker["Purser Cloud Worker (cloud/src/)"]
    A[auth.ts: session, key, step-up]
    T[tenant.ts: every query carries the tenant id]
    E[engine/: approvals, the execution guard]
  end
  D[(D1: one row set per company)]
  P -->|session + fresh assertion| A
  R -->|hybrid Ed25519 + ML-DSA-65 proof| A
  W -->|HMAC verified, then the object read| E
  A --> T --> D
  E --> T
```

## Public site

The site's Worker (`kit11`, purseragent.com) serves the pages. No page loads a script of another company, and each leaves
the Worker marked `no-transform`, so that Cloudflare adds none on the way
([src/lib/pageAsMade.ts](../../src/lib/pageAsMade.ts)). Home and `/pilot` count their own views: the page's name and the day.

```mermaid
flowchart LR
  subgraph Browser["Visitor's browser"]
    V[A public page, its own CSP]
  end
  subgraph CF["Cloudflare"]
    K[kit11 Worker: the pages, the relay, the pilot desk]
  end
  V -->|GET the page| K
  V -.->|Home and /pilot: opened, no cookie| K
```

## Security

```mermaid
flowchart LR
  M[Model output, invoice text] -->|data: zod first| C[Purser's checks: src/policy/]
  C -->|terms_sha256| S[CFO passkey signature]
  S -->|hash, signature, window re-checked| G[Execution guard]
  G -->|SUBMITTING row first| B[Bank: Airwallex sandbox, Alta testnet]
```

## Purser OS

```mermaid
flowchart LR
  subgraph Device["Purser OS (appliance/): signed /usr, dm-verity"]
    SH[Shell and apps]
    EG[purser-egress: nftables allow list]
    N2[Notary N2 and witness: notary/src/]
    UP[purser-update: signed images only]
  end
  TPM[(TPM: sealed secrets, measured boot)]
  SH -->|only allowed hosts| EG
  EG --> Net[Internet]
  N2 -->|dial-out link, PQ mutual TLS| Cloud[Purser Cloud]
  UP -->|signature and version floor checked| Net
  TPM --> N2
```

## Hardware

```mermaid
flowchart LR
  K["Purser Key (hardware/purser-key/): FIDO2, ML-DSA-65"] -->|assertion over the exact terms| Browser[Browser or OS]
  Y[YubiKey or phone passkey] -->|assertion| Browser
  Browser -->|WebAuthn, never the private key| Cloud[Purser Cloud]
```

## Sentinel

```mermaid
flowchart LR
  SEN["Sensors (src/sentinel/sensors/): CI, advisories, runtime, guards"] --> REG[registry.ts: layers]
  REG --> POS[posture.ts: scores]
  POS -->|read only, advice only| Page[The posture page and the workstation app]
  POS -.->|never| Pay[Payments or settings]
```

## Trust

```mermaid
flowchart LR
  KL["Key log (src/keylog/)"] -->|signed heads| WI["Witnesses (src/witness/)"]
  NO["Notaries (notary/src/)"] -->|co-signature over approvals| Cloud[Purser Cloud]
  CT["Code transparency (src/codeTransparency/)"] -->|signed release statements| Verify[Anyone: npm run verify]
  WI -->|split view refused| KL
```

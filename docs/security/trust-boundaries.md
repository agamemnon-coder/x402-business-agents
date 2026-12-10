# Trust boundaries: one map

One picture of every boundary a payment crosses, each with what is trusted on either side and the check at the line
(P01-011). Details live in the linked pages; this page only joins them.

```mermaid
flowchart LR
  subgraph Untrusted["Untrusted: data, never instructions"]
    INV[Supplier invoice, e-mail, PDF]
    WH[Bank webhook body]
    LLM[Model output]
  end
  subgraph Agents["AI agents (src/ap): propose only"]
    R[Reader] --> C[Checker] --> P[Payer]
  end
  subgraph Engine["Purser engine (runner or Cloud DO, per tenant)"]
    POL[Policy and limits] --> GUARD[Execution guard]
  end
  subgraph Person["The CFO's device"]
    PK[Passkey ES256 + ML-DSA-65 leg]
  end
  subgraph Notaries["Notaries and witness"]
    NT[Co-signature, checkpoints]
  end
  subgraph Bank["Bank / rail (sandbox, testnet)"]
    AWX[Airwallex] ---|reads only| GUARD
  end
  subgraph OS["Purser OS node (appliance)"]
    TPM[TPM, Secure Boot, egress proxy]
  end
  INV -->|zod parse, quarantine| R
  LLM -->|zod parse| C
  P -->|proposal| POL
  PK -->|signature over SHA-256 of exact terms| GUARD
  GUARD -->|SUBMITTING row, derived request id| AWX
  WH -->|HMAC, then read the bank's object| GUARD
  GUARD --> NT
  TPM -.->|measured boot, sealed keys| Engine
```

| Boundary | Trusted side | Check at the line | Where |
|---|---|---|---|
| Invoice, mail, model output → agents | none of it | zod schemas, the quarantined reader, taint sinks | [agent-separation](agent-separation.md), `src/agentSeparation/` |
| Agents → engine | the engine | a proposal is only a proposal; policy and limits decide | `src/policy/` |
| Browser → engine | the passkey's signature, not the page | WebAuthn over SHA-256("purser/approve/v1" ‖ terms_sha256), ES256 + ML-DSA-65 | [post-quantum](post-quantum.md), `src/passkey/` |
| Engine → bank | the guard's re-check | hash, signature, window, call-back; SUBMITTING before the call; derived request id | `src/policy/signedApproval.ts`, `src/payouts/` |
| Bank → engine (webhook) | the bank's own API | HMAC first, then the object read from the bank; amounts never from the body | `src/airwallex/` |
| Tenant → tenant (Cloud) | none | every query carries the tenant id; one Durable Object per company | `cloud/src/` |
| Engine → notaries / witness | the quorum | co-signed checkpoints, independent witness | [approval-notary](approval-notary.md) |
| Hardware / OS → engine | the TPM and the signed image | measured boot, Secure Boot, sealed keys, egress only through the proxy | [linux-node](linux-node.md), [purser-os-hardening](purser-os-hardening.md) |
| Cloudflare / Google KMS | the platform, partly | keys by name only; checkpoint ML-DSA half in KMS with a pinned public key | [key-management](key-management.md) |

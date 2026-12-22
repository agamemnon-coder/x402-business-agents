<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Agent identity: know your agent

**Each agent that can move money signs its money-relevant requests with its own key; the agent API names the key and refuses a replay.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![One Ed25519 signing key per agent that can move money](https://img.shields.io/badge/agent_keys-Ed25519_%C2%B7_one_per_agent-007f78?style=flat-square&labelColor=0b1c2c)](#keys)&nbsp;[![A request sent a second time is refused: nonce and a five-minute window](https://img.shields.io/badge/replay-refused_%C2%B7_nonce%2C_five_minutes-46596a?style=flat-square&labelColor=0b1c2c)](#the-check)&nbsp;[![The agent API requires the signature by default](https://img.shields.io/badge/agent_API-required_by_default-007f78?style=flat-square&labelColor=0b1c2c)](#rollout)&nbsp;[![The same basic idea as Visa's Trusted Agent Protocol; not TAP, not interoperable](https://img.shields.io/badge/Visa_TAP-same_idea_%C2%B7_not_TAP-46596a?style=flat-square&labelColor=0b1c2c)](#compared-with-visas-trusted-agent-protocol)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../../README.md#built-with)

[Keys](#keys) · [The signature](#the-signature) · [The check](#the-check) · [Rollout](#rollout) · [Compared with TAP](#compared-with-visas-trusted-agent-protocol) · [Not done](#not-done) · [Permissions](agent-permissions.md)

</div>

Since 26 November 2026. Every agent that can move money is a principal ([agent permissions](agent-permissions.md),
[`src/policy/principals.ts`](../../src/policy/principals.ts)). Each of them now also has its own Ed25519 signing key,
and a money-relevant request it makes carries a signature over that exact request. The agent API can then name the one
agent key a request came from, and it refuses a request sent a second time. Code:
[`src/policy/agentIdentity.ts`](../../src/policy/agentIdentity.ts). Tests:
[`test/agent-identity.test.ts`](../../test/agent-identity.test.ts). Test money only.

## Keys

- **Made with the principal, and again at each rotation.** A principal's key pair is made when the principal is
  created, and again by `npm run principals -- rotate <agent>`, which also replaces its bearer key. The new key becomes
  the current one and the old one is retired. A request signed with a retired key is refused.
- **The ledger keeps only the public key** (`principal_identity_keys`: key id, agent, public key, current or retired).
  The key id is `aik_` and the first 16 hex characters of the SHA-256 of the public key, so an agent that holds only its
  private key can work out its own key id. A hybrid key keeps its ML-DSA public key, its suite and its company in
  `principal_identity_pq`, and its id is `aik2_` ([below](#hybrid-keys-ed25519--ml-dsa)).
- **The private key is kept where the agent's other credentials are.** The CLIs write it once to a key file, mode
  0600, under `KIT11_KEYS_DIR`, outside the repository (`principal-<agent>.agent-key.pem` for a hybrid key since 4
  December, see [Hybrid keys](#hybrid-keys-ed25519--ml-dsa); `principal-<agent>.ed25519.pem` before), next to the bearer key file,
  [`src/cli/identityKeys.ts`](../../src/cli/identityKeys.ts)). An agent that runs inside the runner's own process keeps
  its key in that process. The private key never goes into the ledger, the audit log, git or a log line. The test checks
  the ledger and the audit log for it.

## The signature

The agent signs a canonical envelope. The bytes it signs are the envelope's JCS text (RFC 8785, the same `jcs` the
audit chain uses):

| Field | What |
|---|---|
| `v` | 1 |
| `agent` | the principal's id, e.g. `ext:acme-research` |
| `key_id` | the signing key's id |
| `method` | `tools/call` over MCP, or the HTTP method |
| `target` | the tool's name, or the HTTP path |
| `body_sha256` | SHA-256 of the body: the raw bytes of an HTTP body, or the JCS text of an MCP tool's arguments as the server read them |
| `ts` | the time it was signed (ISO 8601) |
| `nonce` | 16 to 200 random base64url characters |

The signature (`sig`, base64url) is sent with the envelope's fields. Over MCP it goes in the request's
`_meta["purser/agent-identity"]`. Over HTTP it goes in the `Purser-Agent-Identity` header, as base64url of its JSON
(`proofHeader` and `proofFromHeader`). The runner has no separate agent HTTP API today: the agent API is the MCP server
([`src/platform/mcpServer.ts`](../../src/platform/mcpServer.ts)). The header form is tested on its own so that any
HTTP surface can use the same check.

## The check

The agent API checks every tool call, before its bearer key and capabilities, in this order. A failed check refuses
the request, and the refusal is audited as `principal.identity_refused` with its reason code:

1. The proof is well formed: exactly these fields, each in its format (`identity_malformed`).
2. It is signed for this agent (`identity_wrong_agent`).
3. The principal is active, neither revoked nor expired (`identity_principal_inactive`).
4. The key is the principal's current key (`identity_no_key`, `identity_unknown_key`, `identity_key_rotated`).
5. The signature verifies against that public key (`identity_bad_signature`).
6. The envelope is this request's: the same method and tool or path (`identity_request_mismatch`), and the same body
   (`identity_body_mismatch`).
7. The time is within five minutes of the server's, either way (`identity_stale`).
8. The nonce has never been seen before for this key (`identity_nonce_reused`). This check comes last, so a refused
   request never uses up a nonce. Nonces are kept in `agent_identity_nonces` for ten minutes, twice the window, so no
   proof that carries an old nonce can still pass the time check.

```mermaid
flowchart LR
  REQ["A tool call<br/>with its signed envelope"] --> C1{"1 · well formed"} --> C2{"2 · for this agent"} --> C3{"3 · principal active"}
  C3 --> C4{"4 · current key"} --> C5{"5 · signature verifies"} --> C6{"6 · this request,<br/>this body"}
  C6 --> C7{"7 · within five minutes"} --> C8{"8 · nonce never seen"} --> OK["principal.identity_verified<br/>then the bearer key, the capabilities"]
  C1 & C2 & C3 & C4 & C5 & C6 & C7 & C8 -. "fails" .-> NO["Refused<br/>principal.identity_refused"]
  classDef purser fill:#5996f9,stroke:#246bdd,color:#ffffff
  classDef ok fill:#10b981,stroke:#047857,color:#111827
  classDef stop fill:#f43f5e,stroke:#be123c,color:#111827
  classDef sourcing fill:#6099f4,stroke:#356fcd,color:#ffffff
  class REQ sourcing
  class C1,C2,C3,C4,C5,C6,C7,C8 purser
  class OK ok
  class NO stop
```

A verified request is audited as `principal.identity_verified` with its key id. The money action records the same key
id in its own audit row as `agent_key_id`: `card.purchase_started` (pay with the card), `agent.card_requested` (ask for
a card) and `agent.limit_raise_requested` (ask for a higher limit).

## Rollout

`PURSER_AGENT_IDENTITY`. The runner's agent API (`npm run mcp`, the surface outside agents connect to) is `required`
when it is unset (`agentApiIdentityMode`, since 26 November); in-process harnesses (the lab, the red team, the tests)
choose their own mode.

- `optional`: a signature that is present is checked as above, and a bad one is refused. A request with
  no signature goes through, and its absence is audited (`principal.identity_absent`), so existing agents keep working
  and the log shows which ones do not sign yet.
- `required` (the agent API's default): a request with no signature is refused (`identity_missing`). Any value other than the three names counts
  as `required`, so a typo fails closed.
- `off`: no check and no identity audit rows.

The outside agent (`npm run outside-agent`) signs each call when its key file exists.

## Hybrid keys: Ed25519 + ML-DSA

Since 4 December 2026. Agents are the users Purser is built for next, so their identities have to outlast Ed25519,
which a large quantum computer running Shor's algorithm would break. Every new agent key is now **hybrid**: an Ed25519
key and an ML-DSA key (FIPS 204) used together, and a request is accepted only when **both** signatures verify. Code:
[`src/crypto/agentIdentitySuite.ts`](../../src/crypto/agentIdentitySuite.ts) (suites, contexts, key ids, the bytes
signed) and [`src/policy/agentIdentity.ts`](../../src/policy/agentIdentity.ts). Tests:
[`test/agent-identity-hybrid.test.ts`](../../test/agent-identity-hybrid.test.ts), refusals first.

- **Two secrets, never one.** The ML-DSA key is made from its own 32 random bytes. It is never derived from the
  Ed25519 seed. (The audit checkpoints derive theirs from the Ed25519 seed, and the posture assessment flagged that
  reuse; agent keys do not repeat it.) A key file whose two seeds share bytes is refused.
- **Versioned suites.** `purser.agent-id/ed25519+ml-dsa-65/v1` is the default. `purser.agent-id/ed25519+ml-dsa-87/v1`
  is its own suite, and the level is a parameter wherever a key is made (`AGENT_PQ_DEFAULT`). No sibling branch had
  committed a decision to make ML-DSA-87 the default by 4 December, so ML-DSA-65 (NIST category 3) stays the default.
  The legacy suite `purser.agent-id/ed25519/v1` names what keys made before are: classical only.
- **The key id binds both halves.** `aik2_` followed by 32 hex characters (128 bits) of SHA-256 over the suite, the
  company, the agent and both public keys. A leg from another key, another company or another agent does not fit the id.
- **Domain separation per message type.** Both legs sign `context ‖ 0x00 ‖ JCS(envelope)`, and ML-DSA also takes the
  context as its FIPS 204 context string. There is one context per message type: `purser.agent-request/v2` (a request),
  `purser.agent-offer/v2` (a signed offer) and `purser.agent-key-rotation/v1` (a rotation). A leg signed as one kind of
  message is never valid as another.
- **The proof (v2)** carries the v1 fields plus `suite` and `tenant` (the company's ledger id), and two signatures:
  `sig` (Ed25519) and `pq_sig` (ML-DSA: 4,412 base64url characters at ML-DSA-65). The header form takes up to 12 KiB.

The check adds these refusals, each audited as `principal.identity_refused` with its code:

| Code | When |
|---|---|
| `identity_pq_leg_missing` | a v2 proof without its ML-DSA signature (stripped) |
| `identity_bad_pq_signature` | the ML-DSA leg does not verify: another key, or signed under another context |
| `identity_pq_unavailable` | the ML-DSA code is not loaded here: refused, never passed on the Ed25519 leg alone |
| `identity_downgrade` | an Ed25519-only (v1) proof from an agent that has ever had a hybrid key, whatever key it names |
| `identity_hybrid_required` | an Ed25519-only proof, or none in `optional` mode, while the company requires hybrid agents |
| `identity_wrong_tenant` | a proof or a key of another company's ledger |
| `identity_suite_mismatch` | the proof names another suite than its key's (an ML-DSA-65 key relabelled as -87, say) |
| `identity_key_revoked` | the key was revoked by the owner |

**Rotation.** The owner's rotation (`npm run principals -- rotate <agent>`) makes a new hybrid key. When the process
holds the old key, or can read its key file, the old key signs the new one: a rotation statement kept beside the new
key. An agent can also rotate its own key (`signKeyRotation`, then `acceptKeyRotation` on Purser's side). The statement
names the company, the agent, the old key and the new key's public halves. It is signed by the old key (both legs if
the old key is hybrid) and by the new key (proof of possession). It is refused when the old key is not current, is
revoked, belongs to another company, or when the new suite is lower than one the agent has held. `npm run principals
-- keys <agent>` lists the agent's keys, their suites, and which key signed each rotation.

**Revocation.** `npm run principals -- revoke-key <agent> <key id> "<reason>"` (`revokeIdentityKey`). Nothing that key
signs is accepted afterwards, neither a request nor a rotation. If it was the current key, the agent has none until the
owner rotates it.

**Migration and policy.** An agent made before 4 December keeps its Ed25519 key, and its proofs still pass, labelled
`classical_only` in `principal.identity_verified`. Its next rotation makes it hybrid. The old key can sign the new one,
so an agent can migrate itself with its Ed25519 key. From then on the agent is never issued an Ed25519-only key again,
and its Ed25519-only proofs are refused as a downgrade. `npm run principals -- require-hybrid`
(`requireHybridAgents`) makes the company require hybrid agents, so every Ed25519-only proof is refused from then on.
Relaxing that is a loosening, and it names the CFO's approved proposal (`allowClassicalAgents`). A runtime without
ML-DSA gives a new agent an Ed25519 key, labelled and audited (`principal.identity_key_classical`). It never does this
for a hybrid agent, or for a company that requires hybrid agents.

**Signed offers** ([`src/negotiate/offers.ts`](../../src/negotiate/offers.ts)) use the same suites and the same
envelope under the offer context, in the cloud Worker as on the runner. A negotiation's keys are hybrid and belong to
its company. Filing the agreed terms (`/v1/try/negotiate/agreed`) requires hybrid keys of the filing company, each
offer with both signatures.

**What stays Ed25519, and why.** A format an outside party fixes is left as it is, and Purser invents no format of its
own for it. These items are on the Crypto Steward's "waiting on outside party" list (`WAITING_ON_OUTSIDE`,
[post-quantum.md](post-quantum.md#transition-plan)):

- Visa TAP checkout signatures, and the RFC 9421 HTTP message signatures to merchants.
- The A2A Agent Card's JWS.
- The secp256k1 signatures of x402 and the smart account's four eyes. The four-eyes nonce lane is a random number, not
  a signature.

## Compared with Visa's Trusted Agent Protocol

Visa's Trusted Agent Protocol (TAP) has the same basic idea. An agent signs each request with its own Ed25519 key, the
signature carries a creation time, an expiry and a nonce, and the receiver verifies it against a registered public key,
so a known agent can be told apart from an anonymous bot and a replay is refused. This is not TAP, and it does not
interoperate with TAP. TAP signs HTTP message components (RFC 9421 `Signature-Input` and `Signature` over `@authority`
and `@path`). A merchant looks its keys up in a key directory and verifies them at checkout. Here the agent signs a
JCS JSON envelope that also covers the method, the tool and the body's hash. The key is registered in the company's own
ledger with its principal, and Purser's own agent API is the one that checks it. Revocation and rotation are tied to
the principal. Where Purser does speak TAP itself, as a merchant behind Visa's reference proxy, is a separate,
dev-only path ([`src/visa/tapSig.ts`](../../src/visa/tapSig.ts), [security.md](../security.md) row 35).

## Not done

- The internal agents (sourcing, support, treasury) run inside the runner and call its payment code directly. That is
  a function call, not a request, so nothing signs it. Their keys exist, and their private keys are held in the
  process, for when they reach Purser through a request.
- Purser Cloud's engine (its Durable Object) does not load the signing code, which keeps it out of the Worker's size
  budget. A principal made there has no signing key until one is rotated in on the runner. Keys are made by the
  runner's ledger opener (`src/db/open.ts`), the agent API and the CLIs.
- An agent made in a process that writes no key file holds its first private key in that process only. It gets a key
  file at its next rotation.
- An Ask Purser task card asked for over MCP is attributed by `principal.identity_verified`. Its proposal row does not
  carry the key id yet.

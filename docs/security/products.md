# Purser Security: the product line

Purser Security is what Purser built to protect its own money path, offered to other teams: open tools first, then
the agent and its command centre, then the pieces a company runs itself. This page says what each item is and where it
stands today, with nothing claimed that the repository does not show. No item below has outside users on record, none
has been independently audited, and none is published to a registry yet (the two open tools are ready to publish to
npm: [releasing.md](../releasing.md#purser-securitys-two-libraries-purser-pq-webauthn-and-purser-pq-scan)).

| Item | What it is | Status (4 Dec 2026) |
|---|---|---|
| [`purser-pq-webauthn`](../../packages/pq-webauthn/README.md) | A library for relying parties: verify post-quantum (ML-DSA, RFC 9964) and hybrid WebAuthn passkeys | Experimental, 0.1.0, ready for npm, not published yet, not independently audited |
| [`purser-pq-scan`](../../packages/pq-scan/README.md) | A scanner and GitHub Action: a CycloneDX CBOM, a post-quantum readiness report with NIST IR 8547 deadlines and a score, and SARIF | Experimental, 0.1.0, ready for npm, not published yet; JavaScript/TypeScript supported, Python/Go/Java partial |
| The Purser Security agent and command centre | The Crypto Steward's findings and proposals, and Purser's other security checks, for a person to act on | The steward exists inside Purser; the agent and the command centre as a product are not built on this branch |
| The notary, witness and node for self-hosters | What a company runs itself so its records do not rest on Purser's or Cloudflare's word alone | Pieces exist inside Purser; a self-hosted package is not built on this branch |

## The open tools

Both are extracted from code Purser runs and tests, without Purser's coupling, with their own tests (run from the
repository root, no network) and a test each that holds them to Purser's own implementation.

### `purser-pq-webauthn`

Verifies registrations (attestation `"none"`) and assertions for ES256 and ML-DSA-44/65/87 passkeys: COSE AKP keys
exactly as RFC 9964 defines them, the clientDataJSON type, challenge and origin, the rpIdHash, the user-present and
user-verified flags, the signature counter, and the signature. A hybrid policy asks for an ES256 leg and an ML-DSA leg
over the same challenge and refuses a downgrade once a user has enrolled a post-quantum credential. Fingerprints are
SHA-256 of the key's SPKI as RFC 9881 encodes it, checked against the RFC's own ML-DSA-65 example.

- Source: [`packages/pq-webauthn/`](../../packages/pq-webauthn/), extracted from `src/passkey/mlDsa.ts`.
- Tests: `packages/pq-webauthn/test/`: round trips with a software authenticator, every refusal, and agreement with
  `src/passkey/mlDsa.ts` on shared vectors (`purser-agreement.test.ts`).
- Limits: no platform ships ML-DSA passkeys today, so the post-quantum paths are tested against software
  authenticators only. The ML-DSA arithmetic is `@noble/post-quantum` 0.7.1, not independently audited either.

### `purser-pq-scan`

Scans any repository given as a path and writes a CycloneDX 1.6 CBOM (every asset, file and line), a readiness
report (each asset classical, hybrid, post-quantum or not affected; NIST IR 8547's 2031 and 2036 dates; findings with
evidence and a proposed action) and SARIF for GitHub code scanning; the score has one documented rule. A composite
GitHub Action (`packages/pq-scan/action.yml`) runs it with every action pinned by SHA and no secret.

- Source: [`packages/pq-scan/`](../../packages/pq-scan/), generalised from `scripts/cbom.ts` (the detectors) and the
  Crypto Steward's `src/crypto/steward/policy.ts` and `findings.ts` (the policy).
- Tests: `packages/pq-scan/test/`: a classical-only toy repository and a hybrid one, and Purser itself: its scan
  agrees with [`cbom.cdx.json`](cbom.cdx.json) (every asset and file listed) and with the steward's findings on three
  dates (`purser.test.ts`). Purser's own settings are [`/.pq-scan.json`](../../.pq-scan.json).
- Limits: it reads source text with patterns, so it sees the cryptography a repository names, not what a library does
  underneath, and nothing of keys, certificates or the TLS of other hosts. Python, Go and Java/Kotlin are regex stubs.
- What it found on Purser: browser scripts inside TypeScript strings (`cloud/src/console.ts`, `cloud/src/vaultView.ts`,
  and `cloud/src/keyLogView.ts` since key transparency) call `crypto.subtle.digest('SHA-256', ...)` in single quotes,
  which `scripts/cbom.ts`'s double-quote patterns did not look for, so the committed CBOM missed those files under
  SHA-256. Fixed on 4 December 2026: the generator's patterns accept any quote style, and the CBOM lists them.

## The Purser Security agent and command centre

Inside Purser today: the Crypto Steward ([post-quantum.md](post-quantum.md#crypto-steward), `npm run crypto-steward`):
deterministic findings from the CBOM, the TLS measurements, key metadata and library versions, against a pinned policy;
proposals a person approves; an optional briefing by Claude that can neither add, drop nor re-grade a finding. As a
product for other
teams, an agent and a command centre are not built on this branch: work on them is happening on separate branches and
is not described here until it is merged and tested.

## The notary, witness and node for self-hosters

Inside Purser today: each company's audit checkpoints go to the company's own webhook and, where it set one, to an
evidence sink in another account, so a copy exists that the Cloudflare account cannot change
([security.md](../security.md), `test/cloud-checkpoint-witness.test.ts`); the anchor seal adds a hash-based SLH-DSA
leg beside Ed25519 over anchor heads and Merkle roots ([cbom.cdx.json](cbom.cdx.json)). A notary, witness or node that a company installs and runs itself is not built on this
branch; that work is on separate branches and is not described here until it is merged and tested.

## Before any of this is published

The two libraries are ready to publish under unscoped names (the `@purser` scope on npm is not the owner's, and plain
`pq-webauthn` is taken): `purser-pq-webauthn` and `purser-pq-scan`, from publish.yml beside `purser-client` and
`n8n-nodes-purser`, with npm provenance. Each `npm run check-pack` runs its README's example from the packed tarball
outside the repository. The owner's steps, none taken yet:

1. Publish 0.1.0 of each by hand from publish.yml's dry-run artifact, then add the trusted publisher and require
   two-factor authentication ([releasing.md](../releasing.md#purser-securitys-two-libraries-purser-pq-webauthn-and-purser-pq-scan)).
2. Keep each README's status "experimental" until an outside review.
3. For the Action: tag a release whose `packages/pq-scan/action.yml` users pin by SHA.

# PAP-1, the Purser Approval Protocol

## In five sentences

When an AI agent proposes a payment, Purser writes its exact terms (payee, amount, request id, deadline) in one
canonical form and takes their SHA-256 hash. The CFO approves that hash with a passkey (Face ID), which signs it twice:
once with today's classical algorithm and once with a post-quantum one, and both signatures are required. Above the
CFO's limit, independent notaries outside Purser's cloud also check those signatures, the payee and the amount
themselves, and co-sign the same hash. Just before calling the bank, the execution guard recomputes the hash from the
stored terms and re-verifies every signature. If one cent changed, a key is not in the company's tamper-evident key log,
or too few distinct notaries signed, nothing is paid. The payout's request id is derived from the company and the bill,
so the bank pays it at most once.

PAP-1 is a *protocol*, a composition of standardised primitives (SHA-256, ES256, ML-DSA, Ed25519, WebAuthn, HPKE with
X-Wing, Merkle logs). It is not a new cipher or signature scheme: new primitives need years of public cryptanalysis,
and a protocol can be specified, tested and proved on top of primitives that already have it.

## The documents

| What | Where |
|---|---|
| The specification (IETF-draft style) | [pap-1.md](pap-1.md) |
| Test vectors: 42, computed by Purser's own code | [pap-1-vectors.json](pap-1-vectors.json), written by [scripts/pap-vectors.ts](../../scripts/pap-vectors.ts), checked by [test/pap-vectors.test.ts](../../test/pap-vectors.test.ts) |
| The symbolic security proof (Tamarin; Dolev-Yao attacker that owns the network, the database and the cloud) | [formal/tamarin/pap1.spthy](../../formal/tamarin/pap1.spthy), run by [formal/tamarin/run.sh](../../formal/tamarin/run.sh), prover output in [formal/tamarin/output/](../../formal/tamarin/output/) |
| The state-machine model (TLA+, checked by TLC: crashes, lost answers, key-log forks, upgrades) | [formal/PurserApproval.tla](../../formal/PurserApproval.tla), [formal/ApprovalGuard.tla](../../formal/ApprovalGuard.tla), results in [docs/evidence/formal-model.md](../evidence/formal-model.md) |

Regenerate or check the vectors with `npx tsx scripts/pap-vectors.ts` (or `--check`), and run the test with
`npx vitest run test/pap-vectors.test.ts`. Re-run the proof with `bash formal/tamarin/run.sh`; the tool versions and
their checksums are in that script's header.

## How to cite

> agamemnon-coder, "PAP-1: The Purser Approval Protocol, Version 1", draft-purser-pap-01, Purser project, 4 December
> 2026. https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/spec/pap-1.md

BibTeX is in [pap-1.md, Appendix D](pap-1.md#appendix-d-how-to-cite). Cite a commit hash as well when you depend on
exact bytes: the version is in the tags (`purser/approve/v1`, `purser.notary/v1`), and any change to a byte layout is a
new version. Test money only.

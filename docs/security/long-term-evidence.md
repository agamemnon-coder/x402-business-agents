<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Evidence that outlives us

**Each company's ledger witnessed by parties outside Purser's Cloudflare account, and archived evidence that stays verifiable for 7 to 10 years, through the day an algorithm breaks.**

[The witness](#a-an-outside-witness-of-each-companys-ledger) · [Verify a ledger](#what-the-verifier-proves) · [Archive time-stamps](#b-evidence-records-rfc-4998) · [After a quantum computer](#why-evidence-records-survive-a-break-of-rsa-and-ecdsa) · [Limits](#what-this-does-not-do) · [Specifications](#the-specifications-opened)

</div>

*4 December 2026. Built and tested offline (`test/witness*.test.ts`, `test/ers.test.ts`); **no head has been published live yet**, and no evidence record has been made with a real TSA. Test money only.*

## Why

Every company's audit checkpoints ([`src/audit/checkpoint.ts`](../../src/audit/checkpoint.ts)) are signed by keys that live
in one Cloudflare account ([`cloud/src/engine/checkpoints.ts`](../../cloud/src/engine/checkpoints.ts)); the posture
assessment called that account the single point of total compromise. Whoever holds it can sign a rewritten history,
and nothing inside the account can show otherwise. Two pieces change that:

| | What | Where |
|---|---|---|
| A | Each company's latest checkpoint head, blinded, published on a schedule to witnesses that are not Purser's Cloudflare account; an offline verifier proves each head existed by a time and was never rewritten | [`src/witness/`](../../src/witness/), `npm run witness`, the owner's witness service [`witness-server/`](../../witness-server/) ([witness-vps.md](witness-vps.md)) |
| B | Evidence records (RFC 4998) over archived files (audit packs, proof bundles): a hash tree, an RFC 3161 time-stamp, renewed before the time-stamp or the hash weakens, verified offline | [`src/ers/ers.ts`](../../src/ers/ers.ts), `npm run ers` |

## A. An outside witness of each company's ledger

```mermaid
flowchart LR
  C["Company's checkpoint chain<br/>(src/audit, unchanged)"] --> H["latest head: n, checkpoint id"]
  H --> K["commitment = SHA-256(domain ‖ company salt ‖ n ‖ id)"]
  KT["approver-key log's tree head<br/>(publishTreeHeads)"] --> K
  K --> B["one batch per run:<br/>Merkle root over the commitments"]
  B --> R["Sigstore Rekor<br/>hashedrekord entry"]
  B --> T["RFC 3161 TSA<br/>time-stamp beside Rekor"]
  B --> O["OpenTimestamps<br/>→ Bitcoin block"]
  B --> L["Purser's head log (RFC 6962)<br/>cosigned by named witnesses<br/>(C2SP, ML-DSA-44)"]
  R & T & O & L --> S["receipts, kept by the owner<br/>(never in this repository)"]
  S --> V["npm run witness -- verify<br/>offline"]
  classDef out fill:#10b981,stroke:#047857,color:#111827
  class R,T,O,L out
```

**The head.** A company's latest audit checkpoint: its number `n` and its id, the SHA-256 of the whole signed
checkpoint, which links to the one before (`prev`). Committing to it commits to every checkpoint and audit row before
it. The publisher reads the chain through `src/audit/checkpoint.ts`'s exported functions (`walkCheckpoints`,
`checkpointId`): a chain that does not verify, or is not signed by a key the company pins, is skipped and named, never
published.

**The commitment.** `SHA-256("purser.witness-head/v1\n" ‖ salt ‖ uint64 n ‖ checkpoint id)`. The salt is 32 bytes from
the OS CSPRNG ([`src/crypto/random.ts`](../../src/crypto/random.ts)), one per company, kept with its receipts and never
published. No company name, amount or row leaves Purser; without the salt nobody can tell whose a commitment is, or link
two of them. The company, given its salt and receipts, recomputes it from its own chain.

**The batch.** One run's commitments, sorted, are the leaves of one Merkle tree ([`src/anchor/merkle.ts`](../../src/anchor/merkle.ts));
the statement `{"root", "schema"}` (RFC 8785 canonical JSON) is all a witness sees, and its SHA-256 is the batch digest.
Any other tree can hand its head to the same path (`publishTreeHeads` in [`src/witness/publish.ts`](../../src/witness/publish.ts)):
the approver-key transparency log (merged 4 Dec 2026, [key-transparency.md](key-transparency.md)) can publish its tree heads (size, root)
there, and `verifyTreeHead` checks one of them; a receipt for the same size with another root is a conflict.

**The witnesses.** Each is optional; a run that no witness takes keeps nothing.

| Witness | What it holds | Its time | Against a quantum computer |
|---|---|---|---|
| Sigstore Rekor (public log) | a hashedrekord v0.0.1 entry: the batch digest, signed by Purser's transparency key ([`src/transparency/`](../../src/transparency/)) | the signed entry timestamp (SET) of a v1 entry. Rekor v2 returns none: its log is not a time authority, so the time comes from the TSA below | ECDSA P-256 (the log's and Purser's): broken by Shor |
| An RFC 3161 TSA, beside Rekor | a time-stamp token over the batch digest ([`src/eidas/tsa.ts`](../../src/eidas/tsa.ts)) | the token's `genTime`; its certificate can be pinned (`PURSER_TSA_CERTS`) | RSA or ECDSA, as TSAs sign today: broken by Shor |
| OpenTimestamps | the digest stamped by public calendars, later a path to a Bitcoin block's Merkle root ([`src/witness/ots.ts`](../../src/witness/ots.ts)) | the block header's time, once upgraded (hours later); a pending calendar is a promise, never counted | hashes and proof of work only: holds |
| Named cosigning witnesses | Purser's head log (an RFC 6962 tree of batch digests) cosigned per C2SP tlog-witness after a consistency check ([`src/witness/tlog.ts`](../../src/witness/tlog.ts)) | the cosignature's own timestamp | ML-DSA-44 by default (FIPS 204): holds; Ed25519 optional |

The cosigning witnesses are a list the owner names and pins (`--witnesses witnesses.json`: label, URL, vkey): the
Windows VPS ([witness-vps.md](witness-vps.md)), a Linux node, and a named public witness once one is available. Nothing
is discovered: the public witness network's production list is "not available yet" (witnesses.now, checked 4 Dec 2026),
so independence today means witnesses the owner chose.

**Membership changes are signed (12 December, P14-009).** The list is a chain of signed versions
([`src/witness/membership.ts`](../../src/witness/membership.ts)), anchored outside the file the way the notary policy
is: `PURSER_WITNESS_GENESIS` pins the SHA-256 of version 1; each later version names the one before by its hash and is
signed (Ed25519, over `"purser/witness-list/v1\n"` and the version's RFC 8785 JSON) by `threshold` of the signers the
version before pinned. A witness leaves only by a revocation (its vkey, from when, and why: compromised, retired or
unreachable); revocations are only added, a revoked key never comes back, a retirement cannot reach back before the
version it follows (a compromise may), and the version says how many witnesses must cosign (`quorum`). The verifier
counts a revoked witness's cosignature only when an independent time (Rekor's integratedTime, or the genTime of a TSA
whose certificate is pinned in `PURSER_TSA_CERTS`: an unpinned token anyone can make)
shows its batch existed before the revocation, and the cosignature is dated before the revocation and not before that
time (less five minutes of clock skew): the witness's own clock is never believed alone, since a leaked key can write
any time into it. A revocation is matched by the key ID, not the name (a witness re-keyed under its name keeps its new
cosignatures), and its `from` is never after the version that carries it. With a genesis pinned, a plain
list is refused; without one it is still read, and the command says it is unsigned. `npm run witness -- list-sign
--chain <file> --doc <version.json> --key <pem>...` appends a version; `test/witness-membership.test.ts` holds the
refusals (an edited version 1, too few or the wrong signers, a dropped or rewritten revocation, a revoked key put
back, a cosignature after its revocation, a backdated one from a compromised key, a revocation dated in the future).

### What the verifier proves

`npm run witness -- verify` ([`src/witness/verify.ts`](../../src/witness/verify.ts)) takes the company's checkpoint file,
its pinned checkpoint keys, its salt and receipts, and the batch records, with Rekor's and Purser's committed keys, the
TSA pins, the calendars allowed, the Bitcoin headers kept and the witnesses' vkeys. No network. For each head it says
**witnessed** (and by when), **covered by a later witnessed head** (the later head links to it), or **not witnessed**.

| Refused, with its code | When |
|---|---|
| `rewritten` | checkpoint `n` now is not the head whose commitment was published for `n` |
| `truncated` | a head was published for `n` and the chain now ends before `n` |
| `receipt_mismatch` | a receipt does not lead to its batch's root, or its commitment is not this company's head under its salt: a receipt for another head |
| `unknown_log_key` | a Rekor entry, SET or log checkpoint not signed by the pinned Rekor key; a head-log checkpoint not signed by the pinned log key; a TSA certificate not pinned |
| `bad_witness` | an inclusion proof, an OpenTimestamps proof (a calendar not allowed, a header missing or not matching, a header easier than Bitcoin's minimum difficulty) or a cosignature by a pinned key that fails |
| `not_witnessed` | a head no witness vouches for yet: reported as such, never as fine (exit 3) |

Tested in [`test/witness.test.ts`](../../test/witness.test.ts) (each refusal above), [`test/witness-tlog.test.ts`](../../test/witness-tlog.test.ts)
(the C2SP signed-note example vector; every RFC 6962 consistency proof between sizes 1 and 20; Purser's code and the
witness service produce the same cosignature bytes and the same add-checkpoint answers) and [`test/witness-server.test.ts`](../../test/witness-server.test.ts).

## B. Evidence records (RFC 4998)

`npm run ers -- create --tsa <url> <files>` writes `<file>.ers` (DER) beside each archived file: one hash tree over all
of them, one RFC 3161 time-stamp of its root. A record holds a sequence of chains of archive time-stamps:

```mermaid
flowchart LR
  D["document"] --> A1["chain 1, SHA-256<br/>stamp 1: covers H(document)"]
  A1 --> A2["stamp 2 (timestamp renewal):<br/>covers H(stamp 1)"]
  A2 --> B1["chain 2, SHA3-512 (hash-tree renewal):<br/>covers H(sorted(H'(document), H'(chain 1)))"]
  B1 --> B2["stamp 2 of chain 2 ..."]
```

| Step | Command | When |
|---|---|---|
| Timestamp renewal | `npm run ers -- renew-timestamp --tsa <url> <files>` | before the last TSA certificate expires or its signature algorithm reaches its deadline |
| Hash-tree renewal | `npm run ers -- renew-hashtree --tsa <url> --hash sha3-512 <files>` (or `sha384`, `sha512`, `sha3-256`) | before the tree's hash reaches its deadline: every file and its whole record rehashed under the new hash |
| When is it due | `npm run ers -- due [--policy policy.json] <files>` | on a schedule |
| Verify | `npm run ers -- verify [--policy policy.json] <files>` | any time, offline |

The verifier ([`src/ers/ers.ts`](../../src/ers/ers.ts)) checks that the first stamp covers the document, each renewal
covers the stamp before it, each new chain covers the document with every earlier chain, the stamps are in time order,
each was made while the one before still vouched (its certificate not expired, its algorithms not past their
deadline), and the last one still vouches now. Refused: `document_mismatch` (a modified document), `chain_broken`,
`renewed_too_late`, `out_of_order`, `renewal_overdue`, `bad_timestamp`, `untrusted_tsa` (when TSA certificates are pinned).

**The deadlines are the owner's, not ours.** `policy.json` holds `hashDeadlines`, `signatureDeadlines` (per TSA key:
`ecdsa-p256`, `rsa-2048`, ...) and `trustedTsaCerts`. RFC 4998 leaves "the current definition of the suitability of
cryptographic algorithms" to whoever verifies; nothing inside a record can vouch for it, and this repository assumes
no date. Without a policy only the certificates' validity bounds the renewals, and the verifier says so.

## Why evidence records survive a break of RSA and ECDSA

TSAs sign with RSA or ECDSA today. A large quantum computer running Shor's algorithm would let anyone forge such a
signature, so after that day an RSA- or ECDSA-signed time-stamp on its own proves nothing: a forger could make one
with any time on it.

What survives is the **chain of renewals made before the break**. Suppose the evidence was stamped in 2026 with ECDSA
and renewed in 2031 by a TSA whose algorithm the owner still trusts (one day a post-quantum signature, when TSAs offer
it; none is assumed here). The 2031 stamp covers the hash of the 2026 stamp, so the 2026 stamp existed in 2031, at a
time ECDSA was not yet broken: it was not forged later. A verifier in 2035 checks the 2031 stamp with an algorithm that
still holds, and the chain carries the proof back to 2026. The same holds for the hash: a hash-tree renewal under
SHA3-512, made before SHA-256's deadline, covers the document again with a hash a later collision attack on SHA-256
cannot touch.

Three conditions, and the verifier enforces the first two:

1. **Renewal must happen before the break.** A renewal dated after its predecessor's deadline proves nothing about the
   predecessor (`renewed_too_late`): by then the old stamp could already be forged. The deadline is the owner's
   policy, set with margin before a break is expected, not after one is announced.
2. **The chain must be unbroken** (`chain_broken`, `out_of_order`), and the last link must still vouch on the day of
   verification (`renewal_overdue`).
3. **Someone has to keep renewing.** `npm run ers -- due` says when; nothing renews on its own. The recommended
   schedule is in the owner's guide below.

OpenTimestamps (part A) needs no renewal against Shor: it relies only on SHA-256 and Bitcoin's proof of work. It does
assume SHA-256 stays preimage- and collision-resistant (Grover's search does not undo that in practice) and that the
Bitcoin chain's history is not rewritten; a block header's time can be off by about two hours.

## What this does not do

- **Nothing is live yet.** No head has been published to Rekor, a TSA, OpenTimestamps or a witness; no record exists
  with a real TSA. The figures on this page are the tests'.
- **A head is witnessed only once published.** A history rewritten between two runs, before its head was published,
  is caught only through the next head (its `prev` links) or the company's own copy (its webhook, its evidence sink).
  The schedule's interval is that window.
- **The witness sees commitments, not ledgers.** It proves a head existed and was not rewritten afterwards; it says
  nothing about whether the rows were true when written.
- **The salt and receipts are the companies' and the owner's to keep.** The store holds them outside this repository;
  lose the salt and the commitments can no longer be recomputed.
- **Where the heads come from.** The CLI reads checkpoint files. Purser Cloud keeps each company's checkpoints in its
  Durable Object; an export of them for the scheduled run (the company's evidence sink, or an owner-only endpoint) is
  not built here.
- **Windows administrators can take ownership** of the witness's key file on the VPS: the ACL keeps other accounts and
  services out, not the machine's administrators ([witness-vps.md](witness-vps.md)).
- **Rekor v2.** The client here speaks Rekor's v1 API (`POST /api/v1/log/entries`). A v2 entry has no SET; the TSA's
  token gives the time, and a Rekor entry without a SET is not counted.

## The specifications opened

Opened on 4 December 2026, and only these are cited here:

| Specification | Used for |
|---|---|
| [RFC 4998](https://www.rfc-editor.org/rfc/rfc4998) (ERS), with [RFC 6283](https://www.rfc-editor.org/rfc/rfc6283) 4.2.2 (XMLERS) for the hash-tree renewal's sorted concatenation | part B |
| [RFC 3161](https://www.rfc-editor.org/rfc/rfc3161) (Time-Stamp Protocol) | part B, and the TSA beside Rekor |
| [Rekor's OpenAPI](https://github.com/sigstore/rekor/blob/main/openapi.yaml) (createLogEntry, getLogEntryByUUID, the SET) and [Sigstore's Rekor v2 announcement](https://blog.sigstore.dev/rekor-v2-ga/) (no signed timestamps in v2) | part A |
| OpenTimestamps: [python-opentimestamps](https://github.com/opentimestamps/python-opentimestamps) (`core/timestamp.py`, `op.py`, `notary.py`, `serialize.py`, `calendar.py`), [opentimestamps-server](https://github.com/opentimestamps/opentimestamps-server) (`otsserver/rpc.py`), [opentimestamps-client](https://github.com/opentimestamps/opentimestamps-client) (`otsclient/cmds.py`); Esplora's [API.md](https://github.com/Blockstream/esplora/blob/master/API.md) for block headers | part A |
| C2SP [tlog-witness](https://c2sp.org/tlog-witness), [tlog-cosignature](https://c2sp.org/tlog-cosignature), [tlog-checkpoint](https://c2sp.org/tlog-checkpoint), [signed-note](https://c2sp.org/signed-note) (editor's copies); [RFC 6962](https://www.rfc-editor.org/rfc/rfc6962) 2.1 and [RFC 9162](https://www.rfc-editor.org/rfc/rfc9162) 2.1.4.2 | part A |
| witnesses.now on [Sigstore Rekor](https://witnesses.now/prior-art/sigstore-rekor/) and [transparency-log witnesses](https://witnesses.now/prior-art/transparency-witnesses/) | the TSA beside Rekor; the named witness list |

## For the owner

| Once | Command or step |
|---|---|
| The head log's key (on your own computer, outside the repository) | `npm run witness -- log-key --out <path>`: prints its vkey (public) |
| The witness on the VPS | [witness-vps.md](witness-vps.md) |
| The witness list | `witnesses.json`: `[{"label": "vps-windows", "url": "https://<host>/witness", "vkey": "<printed by the VPS>"}]` (public keys only) |

| On a schedule | Command |
|---|---|
| Publish (every 6 hours) | `npm run witness -- publish --store <store> --sources sources.json --witnesses witnesses.json` |
| Upgrade the OpenTimestamps proofs (daily) | `npm run witness -- upgrade --store <store>` |
| Verify each company (daily) | `npm run witness -- verify --store <store> --source <ref> --checkpoints <file> --trust <key> --witnesses witnesses.json` |
| Evidence records due (monthly) | `npm run ers -- due --policy policy.json <archive>`, then `renew-timestamp` or `renew-hashtree` |

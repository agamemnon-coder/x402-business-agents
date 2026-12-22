<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Post-quantum certificates: where TLS authentication stands

**Purser's key exchange is post-quantum; the certificates that authenticate its hosts are not, measured, and what Merkle Tree Certificates would change.**

[![TLS key exchange: X25519MLKEM768](https://img.shields.io/badge/key_exchange-X25519MLKEM768-007f78?style=flat-square&labelColor=0b1c2c)](post-quantum.md#tls-key-exchange)&nbsp;[![Server authentication: classical, measured](https://img.shields.io/badge/server_authentication-classical_(measured)-46596a?style=flat-square&labelColor=0b1c2c)](#measured-4-december-2026)&nbsp;[![Merkle Tree Certificates: Internet-Draft 09](https://img.shields.io/badge/MTC-draft--09-007f78?style=flat-square&labelColor=0b1c2c)](#what-merkle-tree-certificates-change)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../../README.md#built-with)

[Measured](#measured-4-december-2026) · [What MTC changes](#what-merkle-tree-certificates-change) · [Chrome and Cloudflare](#what-chrome-and-cloudflare-support) · [What Purser would do](#what-purser-would-need-to-do) · [Sources](#sources-opened-on-4-december-2026)

</div>

*4 December 2026. A readiness note: Purser runs no certificate authority and implements no Merkle Tree Certificate CA.*

A TLS 1.3 connection does two things a quantum computer would attack differently. The **key exchange** keeps the
traffic secret: recorded today, it could be opened later (harvest now, decrypt later), so it had to move first, and it
has: both workers.dev hosts and every partner the runner calls negotiate X25519MLKEM768
([post-quantum.md](post-quantum.md#tls-key-exchange)). The **server authentication** proves the host is who it says:
the server's certificate (a CA's signature over the server's key) and the server's own signature over the handshake
(TLS CertificateVerify). Forging those needs a quantum computer **at the moment of the connection**, not later; nothing
recorded today helps. It is still where the web is classical, Purser included, and this page says so with a
measurement rather than leave it implied.

## Measured, 4 December 2026

`scripts/pq-tls-check.ts` now reads, for every certificate of the chain a handshake verified, the algorithm its issuer
signed it with (`signature`, from the certificate's own DER `signatureAlgorithm`), and records `auth`: the leaf's key
(which signs each handshake) and the CA's signature on the leaf. It names ML-DSA, SLH-DSA and the MTC proof algorithm
(`id-alg-mtcProof`, and Cloudflare's experimental OID), so the day one appears the record says `post-quantum` or
`mtc`. Informational: it never fails the run, because no browser trusts a post-quantum public chain yet.

| Host | Key exchange | Leaf key (signs the handshake) | Leaf signed with | The rest of the chain | `auth` |
|---|---|---|---|---|---|
| `kit11.max-31b.workers.dev` | X25519MLKEM768 | ECDSA P-256 | ecdsa-with-SHA384 (Let's Encrypt YE2) | YE2 and ISRG Root YE: ecdsa-with-SHA384; ISRG Root X2 and X1: sha256WithRSAEncryption | classical |
| `purser-try.max-31b.workers.dev` | X25519MLKEM768 | ECDSA P-256 | ecdsa-with-SHA384 (Let's Encrypt YE2) | the same | classical |
| 7 partner hosts (Airwallex sandbox ×2, Anthropic API, Alta ×3, Sigstore Rekor) | X25519MLKEM768 | ECDSA P-256 (3) or RSA 2048 (4) | ecdsa-with-SHA256 or sha256WithRSAEncryption (Google Trust Services, DigiCert/GeoTrust) | ECDSA and RSA | classical (7 of 7) |

Records: [pq-tls-2026-12-04-auth.jsonl](../evidence/pq-tls-2026-12-04-auth.jsonl) (our hosts, `npm run pq-tls-check --
--json`) and [pq-tls-partners-2026-12-04-auth.json](../evidence/pq-tls-partners-2026-12-04-auth.json) (`npm run
pq-tls-partners -- --out`), both measured from a sandbox through a proxy's CONNECT tunnel, every certificate verified
against Node's root store (Node 22.23.5, OpenSSL 3.5.9). `test/pq-tls-check.test.ts` holds both records to the code:
hybrid key exchange, classical authentication, on every host. The [Crypto Steward](post-quantum.md#crypto-steward)
reads them and reports our hosts' classical authentication as one info finding (`tls-classical-auth`), not a failure.

**What a forgery would and would not do.** Someone who could break the leaf's ECDSA key (or the CA's) at connection
time could pose as our host to a browser, and so show the CFO a page of their own. They could not change what Purser
pays: the CFO's passkey signs SHA-256 of the exact terms Purser stored, WebAuthn binds that signature to the origin,
and the execution guard re-checks the stored terms, the signature and the window before any transfer (the money path's
invariants 1 and 2). The passkey itself is classical too (ES256), which is the larger gap
([post-quantum.md](post-quantum.md#passkeys-not-post-quantum-yet)).

## What Merkle Tree Certificates change

[draft-ietf-plants-merkle-tree-certs-09](https://datatracker.ietf.org/doc/draft-ietf-plants-merkle-tree-certs/)
(2 December 2026; a working-group document of the IETF's PLANTS working group, intended for the Standards Track,
expires 5 June 2027) describes a new form of X.509 certificate that is its own transparency log entry:

- **The CA logs, then certifies.** A Merkle Tree CA appends each certificate's `TBSCertificateLogEntry` to its own
  append-only issuance log (a hash of the subject's public key, not the key) and signs views of the log (subtrees);
  independent **cosigners** (mirrors) check and cosign them. A certificate is an inclusion proof plus those
  signatures, carried in the `signatureValue` under `id-alg-mtcProof` (1.3.6.1.5.5.7.6.67 in the draft's IANA section).
- **Two shapes.** A *standalone* certificate carries the CA's and the cosigners' signatures over the subtree: with
  post-quantum signatures that is still several kilobytes, but it replaces the CA signature **and** the two or more
  Certificate Transparency SCTs. A *landmark-relative* certificate, available after a processing delay, carries **no
  signature at all**, only an inclusion proof to a "landmark" subtree the client already trusts (predistributed), so
  its size no longer grows with the signature algorithm. The draft's own figures for today's model: two SCTs and a
  leaf signature add 7,260 bytes with ML-DSA-44 and 9,927 with ML-DSA-65.
- **What it does not change.** The `subjectPublicKeyInfo` is unmodified: the server still proves possession of its
  own key in CertificateVerify. Post-quantum server authentication needs **both** a post-quantum CA side (MTC's
  cosignatures, or a landmark) **and** a post-quantum leaf key (ML-DSA). An MTC over an ECDSA P-256 leaf key is still
  classical where it matters at connection time; `pq-tls-check` calls that `classical`, not `mtc`.
- **Negotiation.** A client says which CAs and landmarks it trusts with TLS Trust Anchor IDs
  (draft-ietf-tls-trust-anchor-ids); a server sends a landmark-relative certificate only when the client signals it,
  a standalone one or a classical chain otherwise.

## What Chrome and Cloudflare support

- **Chrome** announced on 27 February 2026 ([Google Security Blog](https://security.googleblog.com/2026/02/cultivating-robust-and-efficient.html))
  that it has "no immediate plan to add traditional X.509 certificates containing post-quantum cryptography to the
  Chrome Root Store" and will instead build a **Chrome Quantum-resistant Root Store** of MTC CAs. Its phases, as its
  [FAQ](https://googlechrome.github.io/chromerootprogram/cqrp/faq/) gives them on 4 December 2026: **Phase 1
  (underway)**, a feasibility study with Cloudflare in which every MTC connection is backed by a traditional
  certificate; **Phase 2 (target Q1 2027)**, public MTC bootstrapping by operators of Chrome-usable CT logs;
  **Phase 3 (target Q3 2027)**, the Quantum-resistant Root Store and Program, with opt-in downgrade protection for
  sites that want only quantum-resistant certificates. The [program's policy](https://googlechrome.github.io/chromerootprogram/cqrp/draft-policy/)
  is a draft (version 0.4.0). Since Chrome 150, ML-DSA certificates are supported for **private** PKIs only.
- **Cloudflare** ran the experiment with Chrome: a "bootstrap CA" issued MTCs, backed by a traditional chain, for
  selected free-plan domains, served to 50% of Chrome Beta 146; billions served; at the median a landmark MTC was 9%
  faster than a classical chain (mostly from leaving out the intermediate); wound down in August 2026. On 29 September
  2026 it announced it is becoming a public CA that will issue MTCs, "targeting early 2027 for inclusion in Chrome's
  newly launched Quantum-resistant Root Store" ([Cloudflare blog](https://blog.cloudflare.com/pq-ca-with-mtcs/)).
- **Chrome's P-256 CA distrust** (from 15 March 2027) is a separate, classical change, already checked nightly
  ([post-quantum.md](post-quantum.md#the-certificate-chain-chromes-p-256-ca-distrust)).
- **Node.js** (the runner, as a client to partners) has no MTC or Trust Anchor IDs support: the runner's view of its
  partners stays classical until OpenSSL has it, whatever the partners serve.

## What Purser would need to do

1. **A domain whose certificate it can choose.** `kit11` and `purser-try` are `*.workers.dev` hosts: their certificates
   are Cloudflare's (Let's Encrypt YE2 today). An MTC for the CFO's approval page means serving it from a custom domain
   on Cloudflare once Cloudflare's MTC CA issues for it (targeted early 2027), and moving the passkey's relying party
   with it (a new `rp_id`: every CFO re-enrols, so it is a planned migration, not a switch).
2. **A post-quantum leaf key.** Cloudflare's edge would need to hold and use an ML-DSA leaf key for that domain; without
   it an MTC removes the classical CA signature and SCTs but not the classical CertificateVerify.
3. **Downgrade protection.** Once Chrome's Phase 3 offers it, opt the approval domain in, so a browser that knows the
   site refuses a classical chain for it.
4. **Keep measuring.** `npm run pq-tls-check -- --json` and commit the line: `auth` moves from `classical` to `mtc` or
   `post-quantum` only when the handshake shows it. The steward's `tls-classical-auth` finding names the steps.
5. **Not run a CA.** Purser will not implement an MTC CA: issuing publicly trusted certificates needs a CA's
   operations, audits and root-program membership (Chrome's initial eligibility is limited to operators of usable CT
   logs before 1 February 2026), none of which a payments-approval product should take on.

## Sources (opened on 4 December 2026)

- draft-ietf-plants-merkle-tree-certs-09, *Merkle Tree Certificates*, 2 December 2026 (datatracker: Active Internet-Draft, WG Document, PLANTS): <https://datatracker.ietf.org/doc/draft-ietf-plants-merkle-tree-certs/>; text: <https://www.ietf.org/archive/id/draft-ietf-plants-merkle-tree-certs-09.txt> (sections 1, 3, 6, 8 and 13)
- Google Security Blog, *Cultivating a robust and efficient quantum-safe HTTPS*, 27 February 2026: <https://security.googleblog.com/2026/02/cultivating-robust-and-efficient.html>
- Chrome Quantum-resistant Root Program, FAQ (phases) and draft policy 0.4.0: <https://googlechrome.github.io/chromerootprogram/cqrp/faq/>, <https://googlechrome.github.io/chromerootprogram/cqrp/draft-policy/>
- Cloudflare, *Building a post-quantum certificate authority with Merkle Tree Certificates*, 29 September 2026: <https://blog.cloudflare.com/pq-ca-with-mtcs/>
- Google, *Keeping HTTPS Connections Safe in Chrome* (P-256 CA distrust), 3 December 2026: <https://blog.google/security/keeping-https-connections-safe-in-chrome/>

```
npx vitest run test/pq-tls-check.test.ts test/crypto-steward.test.ts
npm run pq-tls-check -- --json
```

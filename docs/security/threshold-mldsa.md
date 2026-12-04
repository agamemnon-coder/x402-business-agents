# Threshold ML-DSA: one post-quantum signature from t of n notaries

*4 December 2026. Status: **research prototype, off by default, not on the money path.** Code:
`src/crypto/threshold/mlDsa.ts` (the protocol) and `src/crypto/threshold/mlDsaRing.ts` (FIPS 204 arithmetic and
encodings). Tests: `test/threshold-mldsa.test.ts`. Measurements: `npm run threshold-mldsa`, recorded in
[docs/evidence/threshold-mldsa-2026-12-04.json](../evidence/threshold-mldsa-2026-12-04.json). Test money only, as
everywhere in Purser.*

> [!IMPORTANT]
> The prototype shows that **2 of 3 parties can produce one ML-DSA-65 signature that the unmodified
> `@noble/post-quantum` `ml_dsa65.verify` accepts under one ordinary 1,952-byte public key**, with no party ever holding
> the whole key after a **trusted dealer** has split it. It does **not** make threshold ML-DSA ready for Purser's
> approvals: no standard exists, the scheme's patents are pending, the dealer is trusted, the code is not constant-time
> and has not been audited. The crypto-agility switch keeps it off and no money-path module imports it.

## Contents

[Today](#today-three-notaries-three-signatures) · [The state of the art](#the-state-of-the-art-read-4-december-2026) ·
[Which scheme, and why](#which-scheme-and-why) · [The scheme as built](#the-scheme-as-built) ·
[What the prototype adds](#what-the-prototype-adds-to-the-paper) · [What it proves](#what-the-prototype-proves) ·
[Measurements](#measurements) · [Security status and limits](#security-status-and-limits) ·
[Why it is not on the money path](#why-it-is-not-on-the-money-path) · [Path to production](#path-to-production) ·
[Sources](#sources)

## Today: three notaries, three signatures

Above the CFO's solo limit a payment also needs approval notaries ([approval-notary.md](approval-notary.md)): tier C
asks for **2 distinct of N1, N2 and N3**. Each notary has its own hybrid key pair (Ed25519 and ML-DSA-65), checks the
CFO's passkey signature and the terms itself, and co-signs alone; Purser counts the distinct pinned keys. That is a
*multi-signature*: k independent standard signatures, k public keys pinned, and the verifier's rule knows the quorum.

A *threshold* signature would let t of the n notaries produce **one** signature under **one** public key: smaller
records (one 3,309-byte ML-DSA-65 signature instead of two), one key to pin, and a verifier that need not know who
signed. The cost is that the notaries must run an interactive protocol together, at the same time, over the same
message.

On the classical side Purser already has this: FROST(Ed25519, SHA-512), RFC 9591, in `src/crypto/frost/` with a
trusted-dealer ceremony (`npm run frost`) and a Pedersen DKG in the library ([key-custody.md](key-custody.md#threshold-signing-frost)).
It is used to put the runner's Ed25519 checkpoint key under 2-of-3 custody, offline, and is not wired into the notaries.
FROST is not post-quantum (RFC 9591 section 7), which is why the ML-DSA half was left to a KMS or HSM
([key-custody.md](key-custody.md#the-post-quantum-half)). This page asks whether that half can now be threshold too.

## The state of the art (read 4 December 2026)

Every source below was opened on 4 December 2026; the dates are the sources' own.

| Work | Standard FIPS 204 verifier accepts it? | Parties | Rounds | Model and proof | Code | Status |
| --- | --- | --- | --- | --- | --- | --- |
| **Celi, del Pino, Espitau, Niot, Prest, *Efficient Threshold ML-DSA*** (ePrint 2026/013, received 5 Jan 2026; to appear at USENIX Security 2026; supersedes ePrint 2025/1166). Previewed to NIST as **Mithril** | Yes: "fully compatible with ML-DSA"; output (c̃, z, h) in the ML-DSA format | T ≤ N ≤ 6 with published parameters (the NIST preview says up to at least 8) | 3 per attempt, K instances in parallel; about half the attempts fail and restart | Dishonest majority (up to T-1 corrupted), static corruption, random oracle; unforgeability reduced to ML-DSA's plus MLWE, for a bounded number of signing queries | Go proof of concept, [github.com/Threshold-ML-DSA/Threshold-ML-DSA](https://github.com/Threshold-ML-DSA/Threshold-ML-DSA), "not intended for production use" | NIST preview #13, **patent flag: yes** (two PQShield applications pending) |
| **Bienstock, de Castro, Escudero, Polychroniadou, Takahashi, *Quorus*** (ePrint 2025/1163, revised 28 Jan 2026) | Yes: "signatures verify under the same ML-DSA implementation", same sizes | Any n | Many: 23 to 79 online plus 37 to 136 offline rounds (as tabulated in Celi et al., Table 1) | Honest majority, MPC with preprocessing; an MPC-friendly variant of ML-DSA signing proven as secure as ML-DSA | Not linked from the abstract | NIST preview #18, patent flag: no |
| **Quorus 2.0** (ePrint 2026/3044, received 25 Nov 2026) | Yes, claimed "exact standardized distribution" | Any n, t < n/2 corrupted | 4 online, fewer than 20 preprocessing | Honest majority; no extra assumption claimed | Not mentioned | A preprint of nine days |
| **TALUS** (Kao, Chang; arXiv 2603.22109, v5 9 Aug 2026) | Yes, "accepted by any unmodified ML-DSA verifier" | Any | 1 online (TEE-assisted) or 2 online (honest-majority MPC) | Reductions claimed for a **bounded number of signatures per key** with mandatory key rotation; v5 a "substantial security revision" after outside cryptanalysis | Rust | Unreviewed preprint; NIST preview #33, patent flag: yes |
| **Kao, *FIPS 204-Compatible Threshold ML-DSA via Shamir Nonce DKG*** (arXiv 2601.20917, v6 3 Mar 2026) | Yes, claimed | Signing sets up to 17 analysed | Coordinator-based or distributed profiles | UC proofs claimed in 98 pages; key privacy of the aggregate left open | Rust | Single-author unreviewed preprint |
| **NIST IR 8214C, *First Call for Multi-Party Threshold Schemes*** (final, 20 Jan 2026) | n/a | | | A call for public submissions of threshold schemes, to build a body of reference material: **not a standard** | | [Submission page](https://csrc.nist.gov/projects/threshold-cryptography/tcall-1) (updated 3 Dec 2026): preliminary packages until 18 Jan 2027, **full packages 1 to 15 March 2027** |

Also in the record, from the same sources: the two-party *Trilithium* needs 234 MB of correlated randomness from a
trusted party and lacks a full unforgeability proof, and generic MPC (Cozzo and Smart) is secure but impractical
(both as summarised in Celi et al., Section 1.2 and Table 1). Raccoon-style threshold schemes (Threshold Raccoon,
now ePrint 2026/419 per the withdrawal note of 2025/1166; Hermine, Ringtail and others on NIST's list) avoid ML-DSA's
rejection sampling and so **do not** produce ML-DSA signatures.

**Which schemes yield signatures a standard FIPS 204 verifier accepts:** Celi et al. (Mithril), Quorus and Quorus 2.0,
TALUS and Kao's scheme all claim it. They differ in what they assume: Mithril tolerates a dishonest majority with a
handful of parties; the Quorus line and TALUS's MPC profile need an honest majority (and TALUS's other profile a TEE);
TALUS bounds the signatures per key.

**Their limits, in common:**

- *Small n or heavy machinery.* Mithril's communication grows roughly as exp(O(√(T·C(N, T-1)))) (its parameter
  section): on average 21 kB to 1,050 kB per party per signature up to N = 6 for ML-DSA-44, and per attempt about 6 MB
  at worst for N = 7 and 70 MB for N = 8.
  The honest-majority schemes scale in n but need MPC preprocessing and many rounds.
- *Rejection sampling.* ML-DSA aborts and retries; a threshold version must decide to abort without revealing the
  rejected candidate. Mithril runs K instances in parallel so that one attempt succeeds with probability about 1/2;
  a failed attempt is a full restart of all three rounds.
- *Interaction.* Every scheme needs all t signers online together for several rounds; none is a one-shot co-signature.
- *Proofs.* Mithril: static corruption, random oracle, game-based (not UC), a bounded number of signing queries
  (its parameters take Q_s = 2^50), a heuristic norm bound B on the partial secrets (13 standard deviations), and the
  signature *distribution* differs from FIPS 204's (hyperball instead of uniform, same support; its Remark 3). Sharing an
  existing ML-DSA key a posteriori costs 7 to 12 bits of security (its Section 3.3). TALUS bounds signatures per key.
  The 2026 preprints are not peer reviewed.

## Which scheme, and why

**Celi et al. (Mithril)**, because it is the best documented scheme that outputs standard ML-DSA signatures for small n:
a peer-reviewed venue (USENIX Security 2026), complete pseudocode for key generation, three signing rounds and combine
(Figures 5 to 7), the share partition (Algorithm 6), **full parameter tables for ML-DSA-44, -65 and -87 and every
2 ≤ T ≤ N ≤ 6** (Figures 9 to 11), and a public reference implementation to compare against. It tolerates any T-1
corrupted parties, which is what Purser's notaries need (a 2-of-3 quorum must hold when one notary is compromised),
with no preprocessing and no correlated randomness. Quorus is also peer reviewed and standard-verifiable, but needs an
MPC engine with preprocessing; Quorus 2.0, TALUS and Kao's scheme are preprints.

Purser's notaries are 2-of-3 (tier C) and the paper's sweet spot is N ≤ 6, so the small-n limit costs nothing here.

## The scheme as built

Followed figure by figure from ePrint 2026/013; parameters (r, r', K, ν) transcribed from its Figures 9 to 11 (for
ML-DSA-65 2-of-3: r = 540,212, r' = 540,378, K = 5, ν = 6). FIPS 204's own algorithms (NTT, ExpandA, SampleInBall,
Power2Round, Decompose, MakeHint, pkEncode, w1Encode, sigEncode) are written out in `mlDsaRing.ts`; a test computes the
public key from `@noble/post-quantum`'s own secret keys at all three levels and gets `@noble`'s public key byte for byte.

```mermaid
sequenceDiagram
  autonumber
  participant D as Dealer (offline, trusted)
  participant P0 as Notary 0
  participant P2 as Notary 2
  participant C as Coordinator (trusted with nothing secret)
  D->>P0: secrets s_{0,1}, s_{0,2}
  D->>P2: secrets s_{0,2}, s_{1,2}
  D->>C: ML-DSA public key (ρ, t1) and verification shares t_I
  Note over P0,P2: one attempt; about half need a second
  P0->>C: R1: H(K commitments w_0j = A·y1 + y2)
  P2->>C: R1: H(K commitments w_2j)
  C->>P0: signing set, message, all R1 hashes
  C->>P2: signing set, message, all R1 hashes
  P0->>C: R2: the K commitments
  P2->>C: R2: the K commitments
  C->>P0: all R2
  C->>P2: all R2
  Note over P0,P2: check every reveal against its hash, derive c_j from μ and HighBits(Σ w), answer only where the hyperball test accepts
  P0->>C: R3: transcript digest, z_0j = c_j·s_part + y (or nothing)
  P2->>C: R3: transcript digest, z_2j (or nothing)
  Note over C: z = Σ z_i; hint from w - (A·z - 2^d·c·t1); ML-DSA bounds; verify with @noble; else restart
```

- **Key generation, trusted dealer** (Fig. 5). For every set I of N-T+1 parties (for 2-of-3: {0,1}, {0,2}, {1,2}) the
  dealer samples an ML-DSA-shaped secret s_I with coefficients in [-η, η] and gives it to the members of I. The public
  key is t = Σ_I (A·s1_I + s2_I), published as an ordinary FIPS 204 public key (ρ, t1). Any 2 notaries hold all three
  secrets; one holds two of three. **The dealer holds the whole key while it runs**: run it offline and destroy its
  memory. A DKG is a [later step](#path-to-production).
- **Partition** (Alg. 6). A signing set uses each s_I exactly once: for {0, 2}, party 0 uses s_{0,1} + s_{0,2} and
  party 2 uses s_{1,2}. The tables are public; a test checks, for every 2 ≤ t ≤ n ≤ 6 and every signing set, that each
  secret is used exactly once by a party that holds it and no party uses more than ⌈C(n, t-1)/t⌉.
- **Signing, three rounds** (Fig. 6), K instances at once. Round 1: each party samples y from a hyperball of radius r'
  (first l coordinates stretched by ν) and sends only a hash of its commitments w = A·y1 + y2 (a full MLWE sample, so
  it may be revealed even when the instance is later rejected). Round 2: it reveals the commitments. Round 3: it checks
  every party's reveal against its hash, computes μ, c̃ = H(μ ‖ w1Encode(HighBits(Σ w))) and c itself, and answers
  z = c·s_part + y only if ‖(c·s1_part/ν + x1, c·s2_part + x2)‖₂ ≤ r (HRej, Fig. 4); otherwise it answers nothing.
- **Combine** (Fig. 7). For the first instance every signer answered: z = Σ z_i, check ‖z‖∞ < γ1 - β, compute
  A·z - 2^d·c·t1, require ‖δ‖∞ < γ2 for δ against Σ w, make the hint and require at most ω ones, encode (c̃, z, h) with
  sigEncode, and verify it with `@noble/post-quantum` before returning. No instance passes: start a new session.

## What the prototype adds to the paper

| Addition | Why |
| --- | --- |
| Session id, party id and level bound into every commitment hash | A reveal cannot be replayed from another session or by another party |
| A transcript digest in every response (session, signing set, μ, all commitments) | A coordinator who shows one signer other terms, or another commitment list, is named (`transcript_mismatch`), as FROST's `commitment_list_mismatch` |
| **Identifiable aborts, optional**: verification shares t_I = A·s1_I + s2_I | Combine recomputes each party's z2 = w_i + c·t_part - A·z_i and names a party whose answer is not short (`bad_share`). Without them a bad answer still never yields a signature: the run aborts. **Beyond the paper's theorem**, whose adversary sees only (ρ, t1). For 2-of-3 a corrupted party lacks one set, and that set's t_I is the full t minus its own sets' t_I, so the shares reveal no more than the full t, whose low bits t0 do not affect ML-DSA's black-box security ([Azevedo Oliveira et al.](https://eprint.iacr.org/2024/1373)); for larger n it is an extra assumption |
| Single-use signer state, its randomness zeroed after round 3 | A second round 2 or round 3 on the same state is refused (`state_reused`); a nonce answers one challenge |
| The paper's norm bound B checked at signing | An instance where ‖c·s_part‖ exceeds B (what Game 1 assumes never happens) is not answered |
| Secrets out of reach of `JSON.stringify`, `util.inspect` and `Object.keys`; every message from another party parsed with zod | CLAUDE.md invariants 6 and 7 |
| The crypto-agility switch, kind `threshold-signature`, ids `purser.thmldsa/ml-dsa-{44,65,87}/v0`, on no committed list | Every entry point refuses, naming the switch, unless a caller passes the prototype's explicit acknowledgement; no override can turn it on ([cryptoAgility.ts](../../src/config/cryptoAgility.ts)) |

## What the prototype proves

`npx vitest run test/threshold-mldsa.test.ts` (30 tests), plus the switch's probes in `test/crypto-agility.test.ts`
and `test/crypto-drill.test.ts`:

| Claim | Test |
| --- | --- |
| 2-of-3 gives one signature the **unmodified** `ml_dsa65.verify` accepts, for each of the three pairs; also ML-DSA-44 and -87 2-of-3, ML-DSA-65 2-of-2 and 3-of-3, ML-DSA-44 2-of-5 and 3-of-5 | `t of n make one standard ML-DSA signature` |
| One share cannot sign: fewer than t refused at every round; a party that plays the second signer with the secrets it holds (the missing one set to zero) is named `bad_share`, and without verification shares every attempt aborts | `one share cannot sign` |
| A malicious share is named or aborts the run, never a wrong signature: a response off by one coefficient, a response replayed from another session, a reveal that does not match its hash (refused by the honest signer and by combine), a coordinator showing a signer other terms | `a cheating party or coordinator` |
| A signature over the terms fails for other terms, another FIPS 204 context and another group's key | `what a signature binds` |
| Transcripts carry no secret: each message has only its public fields; no secret polynomial appears in any message in three encodings; key shares and signer state print redacted | `transcripts carry no secret shares` |
| Off by default and off the money path: the switch refuses all three ids; no module under `src/`, `cloud/src/`, `notary/src/` or `worker/src/` outside `src/crypto/threshold/` imports it | `the kill switch: off by default` |

What it does **not** prove: that the scheme is secure (that is the paper's proof, under its assumptions), that this
code is free of side channels, or that it interoperates byte for byte with the Go implementation (it was read, not
run: no shared test vectors exist yet).

## Measurements

`npx tsx scripts/threshold-mldsa-bench.ts`, 4 December 2026, Node 22.23.5 on a shared 4-vCPU Intel Xeon at 2.10 GHz.
**All parties and the coordinator ran in one process, one after another**: no network latency and no parallelism, so
the per-party CPU times are the useful figures. Samples are small (5 to 20 signatures per case): indicative only.
Every signature was verified by `@noble/post-quantum`. Raw bytes exclude the JSON framing; round 3 carries 32 bytes
plus one response per instance the party answered.

| Case | K | Signatures | Attempts per signature (mean, max) | Round 1 bytes | Round 2 bytes | Round 3 bytes (per answer; worst) | CPU per party, ms (R1 / R2 / R3) | Combine, ms | Whole signature, ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **ML-DSA-65, 2-of-3** | 5 | 20 | 2.15, 5 | 32 | 22,080 | 3,840; 19,232 | 17.0 / 6.9 / 38.3 | 40.7 | 340 |
| ML-DSA-44, 2-of-3 | 3 | 10 | 1.7, 4 | 32 | 8,832 | 3,072; 9,248 | 3.0 / 0.9 / 8.2 | 17.6 | 87 |
| ML-DSA-87, 2-of-3 | 4 | 10 | 1.6, 3 | 32 | 23,552 | 5,376; 21,536 | 11.9 / 2.4 / 27.4 | 38.2 | 206 |
| ML-DSA-65, 2-of-2 | 3 | 10 | 2.3, 4 | 32 | 13,248 | 3,840; 11,552 | 7.8 / 1.3 / 19.7 | 24.8 | 215 |
| ML-DSA-65, 3-of-3 | 9 | 10 | 1.2, 2 | 32 | 39,744 | 3,840; 34,592 | 20.1 / 6.9 / 57.2 | 69.1 | 369 |
| ML-DSA-65, 2-of-5 | 8 | 5 | 1.8, 3 | 32 | 35,328 | 3,840; 30,752 | 14.0 / 4.0 / 34.1 | 36.9 | 268 |
| ML-DSA-65, 3-of-5 | 62 | 5 | 2.0, 4 | 32 | 273,792 | 3,840; 238,112 | 191 / 61 / 438 | 514 | 5,238 |

- **Rounds**: 3 message rounds per attempt (plus combine); with about half the attempts failing at ML-DSA-65 2-of-3
  (20 signatures took 43 attempts), that is about 6.5 rounds per signature on average and 15 in the worst case seen.
- **Size**: per party per attempt at ML-DSA-65 2-of-3, at most about 41 kB (22,080 + 19,232 + 32), against the paper's
  38.1 kB (it packs responses in 20 bits, the prototype in 24). The output is one 3,309-byte signature and one
  1,952-byte public key; today's tier C carries two ML-DSA-65 signatures (6,618 bytes) and pins two keys.
- **Time**: one ordinary ML-DSA-65 signature with `@noble` took a median 9.3 ms on the same machine; a party's work for
  one threshold attempt is about 62 ms of CPU. Over a network the round trips dominate: the paper reports under 1 s per
  attempt across continents.

## Security status and limits

- **Not a standard.** NIST IR 8214C is a call for reference material; full packages are due 1 to 15 March 2027, and
  what follows them has no published timeline. Mithril's signing is *not* FIPS 204's ML-DSA.Sign: its signatures pass
  FIPS 204 verification, but a FIPS 140-3 validation or any "FIPS 204 signing" claim does not cover them.
- **Patents.** The Mithril preview discloses two pending PQShield applications covering the scheme's building blocks
  (PCT/GB2025/051022 and GB 2509575.3); NIST's page flags it. Any product use is a licensing question first.
- **Trusted dealer.** The prototype's dealer sees the whole key. The paper's DKG and a posteriori sharing exist on
  paper; neither is built here.
- **Proof scope.** Static corruption, random oracle, game-based, at most Q_s = 2^50 signing queries per key, a heuristic
  bound B; the identifiable-abort shares above are outside it for n > 3.
- **Robustness.** Any one signer can make every attempt abort (by answering nothing or answering wrongly); with
  verification shares it is named, without them it is not. There is no guaranteed output.
- **Availability.** All t signers must be online together for three round trips per attempt, about two attempts per
  signature. Today N3 is an offline recovery notary; in a threshold quorum it would have to come online for the session.
- **Implementation.** Not constant-time: the hyperball sampler uses floating point (Box-Muller, `Math.log`, `Math.cos`),
  as the paper's Go proof of concept does (the Mithril preview plans fixed-point in its C implementation for constant
  time); coefficients are JavaScript numbers; secrets in typed arrays are zeroed after use but JavaScript gives no
  guarantee against copies. One verifier (`@noble`) checks the output; Node 22 and OpenSSL 3.0 on this machine have
  no ML-DSA to give a second.

## Why it is not on the money path

1. **No standard and an open licensing question** (above). Purser's money path uses standardized primitives only.
2. **The dealer is trusted** and the code is unaudited and not constant-time.
3. **It changes what a notary is.** Today each notary checks the terms, its policy snapshot and the CFO's passkey legs
   *itself* and co-signs *alone* ([approval-notary.md](approval-notary.md#how-it-works)), its payload naming its own
   `policy_sha256` and `notarized_at`. A threshold co-signature needs every signer to agree on one message first, and
   to stay online through the rounds.
4. **The quorum already holds without it.** Two independent standard signatures under two pinned keys already mean no
   single machine can co-sign tier C. A threshold signature saves 3,309 bytes and one pinned key per approval and hides
   which notaries signed; that is worth having, not worth an unstandardized scheme on the money path.
5. **Purser's co-signatures are hybrid.** A threshold quorum would need FROST for the Ed25519 leg *and* threshold
   ML-DSA for the post-quantum leg, run together.

## Path to production

1. **Distributed key generation** (the paper's Appendix D): for each set S of N-T+1 parties, the members of S generate
   s_S together through a commit-and-reveal of their contributions over a shared random oracle, so that no one learns a
   set's secret it is not a member of and honest parties' secrets keep the right distribution; four communication
   rounds and an aggregation step yield t = Σ_S (A·s1_S + s2_S) without a dealer. Each notary would run it on its own
   machine; the result pins one ML-DSA-65 public key. The alternative, **a posteriori sharing** of an existing notary
   key (Section 3.3, Gaussian sampling in a coset of the root lattice), keeps the pinned key but costs 7 to 12 bits.
2. **Identifiable aborts with a proof**: either keep verification shares and get them covered by a proof, or adopt the
   identifiable-abort construction from the Threshold Raccoon line once it covers ML-DSA.
3. **Constant-time implementation**: a fixed-point hyperball sampler, constant-time arithmetic; cross-implementation
   test vectors against the Go code (a seeded, deterministic mode in both) and against the C reference the Mithril team
   is writing.
4. **Audit** by a lattice-cryptography reviewer, of the scheme's parameters as transcribed and of this code.
5. **Standardization and licensing**: follow the NIST packages of March 2027 and their evaluation; settle the patent
   question; prefer a scheme NIST's process ends up recommending.
6. **Integration design**, only then: a common notary payload for threshold co-signing (terms hash, request id, one
   agreed policy hash, a coordinator-proposed time each notary checks within a skew), each notary's six checks run
   *before* round 3 (the only round that uses its secret), the group key pinned beside the individual notary keys, the
   execution guard accepting a threshold co-signature as tier C only under a listed `threshold-signature` id, and a
   crypto-drill probe that turns it off again. Tier B (any one notary) is unchanged.

## Sources

All opened on 4 December 2026.

- S. Celi, R. del Pino, T. Espitau, G. Niot, T. Prest, *Efficient Threshold ML-DSA*, full version, IACR ePrint
  [2026/013](https://eprint.iacr.org/2026/013) (received 5 Jan 2026), to appear at USENIX Security 2026; PDF from
  [brave.com/research/threshold-mldsa](https://brave.com/research/threshold-mldsa/). Figures 4 to 7, Algorithm 6,
  Sections 3.2 to 3.4, Appendices A, B and D.
- G. Borin, S. Celi, R. del Pino, T. Espitau, G. Niot, T. Prest, *Threshold Signatures Reloaded: ML-DSA and Enhanced
  Raccoon with Identifiable Aborts*, IACR ePrint [2025/1166](https://eprint.iacr.org/2025/1166) (received 19 Jun 2025,
  withdrawn 7 May 2026, superseded by 2026/013 and 2026/419).
- Mithril Team, *Mithril: Efficient Threshold ML-DSA from Secret Sharing with Short Shares*, preview writeup v1.0
  (2026-01-19), [NIST](https://csrc.nist.gov/csrc/media/Projects/threshold-cryptography/documents/TCall-1/Mithril-PW01.pdf);
  G. Niot, [MPTS 2026 talk](https://csrc.nist.gov/presentations/2026/mpts2026-3b7) (28 Jan 2026).
- Threshold-ML-DSA, Go proof of concept, [github.com/Threshold-ML-DSA/Threshold-ML-DSA](https://github.com/Threshold-ML-DSA/Threshold-ML-DSA)
  (read at commit 4b73be5f, 3 Dec 2026; its parameters and share partition match the paper's).
- A. Bienstock, L. de Castro, D. Escudero, A. Polychroniadou, A. Takahashi, *Quorus: Efficient, Scalable Threshold
  ML-DSA Signatures from MPC*, IACR ePrint [2025/1163](https://eprint.iacr.org/2025/1163) (revised 28 Jan 2026).
- A. Bienstock, L. de Castro, A. Polychroniadou, A. Shah, A. Takahashi, *Quorus 2.0*, IACR ePrint
  [2026/3044](https://eprint.iacr.org/2026/3044) (received 25 Nov 2026).
- L. Kao, R. Chang, *TALUS: FIPS-204-Exact Threshold ML-DSA via Boundary Clearance*, [arXiv 2603.22109](https://arxiv.org/abs/2603.22109) (v5, 9 Aug 2026).
- L. Kao, *FIPS 204-Compatible Threshold ML-DSA via Shamir Nonce DKG*, [arXiv 2601.20917](https://arxiv.org/abs/2601.20917) (v6, 3 Mar 2026).
- NIST, [IR 8214C, *NIST First Call for Multi-Party Threshold Schemes*](https://csrc.nist.gov/pubs/ir/8214/c/final) (final, January 2026);
  [Threshold Call submission page](https://csrc.nist.gov/projects/threshold-cryptography/tcall-1) (updated 3 Dec 2026).
- P. Azevedo Oliveira, A. Calle Viera, B. Cogliati, L. Goubin, *Uncompressing Dilithium's public key*, IACR ePrint
  [2024/1373](https://eprint.iacr.org/2024/1373) (CRYPTO 2025): t0 "has no impact on the black-box cryptographic
  security of Dilithium".
Not reopened for this page: FIPS 204 (August 2024), whose algorithms `mlDsaRing.ts` writes out (checked against
`@noble/post-quantum` instead), and RFC 9591 (FROST), as cited in [key-custody.md](key-custody.md).

# Further post-quantum families for Purser: research and recommendation

4 December 2026. Which mathematical families beyond the ones Purser already uses could be added, how mature each is,
what it would cost, and which to build. Every source below was opened on 4 December 2026; its own date is given.
Figures not in a cited source are not claimed. Related: [post-quantum.md](post-quantum.md) (signatures, TLS, the
kill switch), [pq-encryption.md](pq-encryption.md) (the KEM suites), [cbom.cdx.json](cbom.cdx.json).

**Families today.** Module lattices (ML-DSA-44/65/87, ML-KEM-768 inside X-Wing), hash-based signatures (SLH-DSA-SHA2-192s
on the anchor seal), elliptic curves (Ed25519, X25519, P-256) and classical pairings. A code-based KEM (HQC) and
FN-DSA, LMS/XMSS and Merkle Tree Certificates are another branch's work (`pq-families`) and are not covered here.

**Out of this document's scope**: deciding anything about a live key. Purser handles test money only.

## Summary

| Family | Scheme(s) | Standing (4 Dec 2026) | Hardness assumption | Smallest set: pk / sig or ct (bytes) | Adds to Purser | Verdict |
|---|---|---|---|---|---|---|
| Unstructured lattice | **FrodoKEM** | **ISO/IEC 18033-2:2006/Amd 2:2026** (5 Jun 2026); BSI TR-02102-1 recommends 976 and 1344; ANSSI names it | plain LWE | 976: 15,632 / 15,792 | a second lattice family with no ring or module structure, for KEMs | **Built** (experimental, off) |
| Binary Goppa codes | Classic McEliece | ISO (same amendment); BSI advises against new use (29 Sep 2026) | Goppa-code indistinguishability + syndrome decoding | 348864: 261,120 / 96 | a code-based KEM | **Not built** |
| Multivariate (UOV) | UOV, MAYO, QR-UOV, SNOVA | NIST on-ramp round 3; NIST expects a further round | UOV / MQ with hidden structure | MAYO one: 1,456 / 464; UOV Is-pkc: 66,576 / 96 | a new signature assumption | **Watch** |
| MPC-in-the-head (symmetric) | FAEST | NIST round 3 | AES (one-wayness of a block cipher) | 128s: 32 / 4,066 | little: SLH-DSA already rests on symmetric primitives alone | **Watch** |
| MPC-in-the-head | MQOM, SDitH | NIST round 3 | random MQ; syndrome decoding of random binary codes | MQOM L1 gf2: 52 / 2,492; SDitH L1 gf2: 70 / 3,721 | new signature assumptions | **Watch** |
| MPC-in-the-head | Mirath, PERK, RYDE | not selected for round 3 (May 2026) | MinRank; permuted kernel; rank syndrome decoding | (no longer tracked) | n/a | **No** |
| Code-based signatures | CROSS, LESS | not selected for round 3 (May 2026) | restricted syndrome decoding; code equivalence | LESS cat. 1: 13,940 / 2,625 to 97,484 / 1,329 | n/a | **No** |
| Isogeny | SQIsign | NIST round 3 | endomorphism ring / isogeny path problem | I: 83 / 200 | the most different assumption of all | **Watch** (signing not constant-time; slow) |
| Lattice (LIP) | HAWK | withdrawn 29 Jul 2026 after a key-recovery attack | module lattice isomorphism, one-more-SVP | 512: 1,024 / 555 | n/a | **No** |
| Isogeny (SIDH) | SIKE | broken (Castryck and Decru, July 2022) | SIDH with torsion points | n/a | n/a | **Broken** |
| Multivariate (layered) | Rainbow | broken (Beullens, Feb 2022) | rectangular MinRank structure | n/a | n/a | **Broken** |
| Korea (KpqC) | HAETAE, AIMer; SMAUG-T, NTRU+ | national selection, January 2025 | module lattice; AIM (symmetric); MLWE/MLWR; NTRU | HAETAE-2: 992 / 1,474; AIMer-128s: 32 / 4,704 | nothing beyond families already held | **No** |

Sizes for the round-3 candidates and the KEMs are from the PQShield NIST Signatures Zoo (data of 2 December 2026,
benchmarks of 18 November 2026 on an EC2 c8i.4xlarge, reference or optimised C; [zoo]); LESS's from NIST IR 8610.

**Recommendation, ranked.** (1) **FrodoKEM-976-SHAKE**, as the second leg of an archive suite with X-Wing, off by
default: the only candidate here that is both standardised (ISO) and recommended by two national agencies, with a
stable specification and official known-answer files, and simple enough to port and check byte for byte. Built.
(2) **No new signature family now.** Every on-ramp candidate is still moving (round-3 tweaks were due 14 August 2026;
NIST plans a conference in the first half of 2027), the multivariate family lost parameter sets during round 2 and is
still being attacked (2 December 2026), and the one that is most conservative, FAEST, adds no assumption Purser does
not already rest on through SLH-DSA. When a signature is added, the order would be: SQIsign or a multivariate scheme
(a genuinely new assumption) as a third, verify-capable leg of the anchor seal, once NIST selects one; see
[What would trigger a signature leg](#what-would-trigger-a-signature-leg).

## The NIST additional signature on-ramp

**Round 2** (14 candidates, announced October 2024 [ir8610, table 1]; the round-2 page lists them by family): code-based CROSS, LESS;
isogeny SQIsign; lattice HAWK; MPC-in-the-head Mirath (MIRA and MiRitH merged), MQOM, PERK, RYDE, SDitH; multivariate
MAYO, QR-UOV, SNOVA, UOV; symmetric-based FAEST [r2].

**Round 3** (9 candidates, NIST IR 8610, published 14 May 2026): FAEST, HAWK, MAYO, MQOM, QR-UOV, SDitH, SNOVA,
SQIsign, UOV [ir8610]. The round-3 page (updated 13 October 2026) marks HAWK withdrawn by its team [r3]; HAWK's site
dates the withdrawal 29 July 2026, "because Anthropic discovered a new attack that approximately halves the block size
required in lattice reduction to recover an (equivalent) private key" [hawk]. No selection has been made: round-3
changes were due by 14 August 2026, and NIST "plans to host another NIST PQC Standardization Conference in the first
half of 2027" [ir8610, section 4]. For the multivariate schemes NIST "anticipates a longer timeline for the potential
standardization of any of these multivariate schemes and is unlikely to standardize them without a further round of
evaluation" [ir8610, 2.3].

Why five were dropped, in NIST's words [ir8610, 2.3 and 3]:

- **CROSS**: "small public keys but very large signatures, much like SLH-DSA", a hardness problem with "a much shorter
  history of study", and "an attack during the second round that led the team to update its parameters".
- **LESS**: attacked in round 2, cutting the concrete cost "by amounts ranging from 12 bits for the category 1
  parameters to 24 bits for the category 5 parameters"; very large public keys (13,940 to 97,484 bytes at category 1).
- **Mirath, PERK, RYDE**: no attack; NIST narrowed the MPC-in-the-head field to FAEST (most confidence: relies only on
  AES), MQOM (best performance) and SDitH (syndrome decoding of random binary codes, "one of the most conservative").

### Each round-3 family

**Multivariate: UOV, MAYO, QR-UOV, SNOVA.** Assumption: inverting a quadratic map whose secret is a hidden oil subspace
(UOV and its structured variants). Maturity: UOV dates from 1999 [ir8610 ref. 12]; NIST keeps it because "a
fundamental attack on its structure would likely imply an attack on all multivariate candidates". Record: in round 2
the wedge attack (ePrint 2025/1143) and a small-field attack (ePrint 2026/298) took three of UOV's four parameter sets
"below their target security strengths", MAYO2 lost "roughly 30 bits", and a wedge variant (ePrint 2026/237) "broke
most of SNOVA's proposed parameter sets, often by a large margin"; QR-UOV (odd characteristic) was unaffected
[ir8610, 2.1, 3.11 to 3.14]. UOV's round-3 specification (30 August 2026) re-parameterised uov-Ip, -III and -V
[uov-r3]. The attacks continue: on 2 December 2026 a divided-power wedge attack lowered the round-3 UOV estimates by
two bits (Ip 2^144 to 2^142) [zoo]. Sizes and speed [zoo]: UOV Is-pkc 66,576-byte key, 96-byte signature, verify
48 µs; MAYO one 1,456 / 464, verify 17 µs; QR-UOV I 11,041 / 541; SNOVA I-S 1,016 / 272. Implementations: C reference
and AVX2 code with KAT files in each round-3 package (QR-UOV's KATs alone are 222 MB) [r3]; nothing in JavaScript
that Purser could pin. Adds: the first non-lattice, non-hash signature assumption, with very small signatures.

**MPC-in-the-head / VOLE-in-the-head: FAEST, MQOM, SDitH.** Assumptions: FAEST only AES ("relies primarily on
well-established symmetric primitives ... the overall design is considered conservative"); MQOM random multivariate
quadratic systems; SDitH syndrome decoding of random binary linear codes. Maturity: the designs were "substantially
revised during the second round" (TCitH, VOLEitH), and their QROM proofs are recent; NIST calls MQOM's proofs possibly
"not ... mature or complete" [ir8610, 3.5, 3.7, 3.10]. Record: no break; side-channel and fault attacks on a masked
FAEST implementation, with countermeasures [ir8610, 3.5]. Sizes and speed [zoo]: FAEST-128s 32 / 4,066, sign 2.9 ms,
verify 2.6 ms; FAEST-128f 32 / 5,170, verify 0.29 ms; MQOM L1 52 / 2,492 to 64 / 3,316; SDitH L1 70 / 3,721 to 4,914.
Implementations: C with KATs in the round-3 packages [r3]. Adds: FAEST, little (SLH-DSA already reduces to hash
functions alone, a family of the same kind); MQOM and SDitH, new assumptions, but on designs still settling.

**Isogeny: SQIsign.** Assumption: computing endomorphism rings of supersingular curves (the isogeny path problem).
Record: no attack on the assumption in round 2; it "avoids the auxiliary torsion-point information" that broke SIKE;
side-channel leakage in signing is a known problem, "fully constant-time implementation challenging" [ir8610, 3.3].
Maturity: redesigned between rounds onto higher-dimensional isogenies (signing about 20 times faster). Sizes and speed
[zoo]: SQIsign I 83-byte key, 200-byte signature (round-3 data), sign 24.7 ms, verify 3.2 ms. Implementations: C in
the round-3 package; none in JavaScript. Adds: the most independent assumption of any candidate, and the smallest
key plus signature; a verify-only leg would be feasible later.

**Lattice: HAWK.** Withdrawn (above). It is listed for the record: a reminder that a second lattice scheme does not
diversify against lattice attacks.

## KEMs outside NIST: FrodoKEM and Classic McEliece

**FrodoKEM.** Standing: standardised in ISO/IEC 18033-2:2006/Amd 2:2026, published 5 June 2026 (ISO stage 60.60)
[iso; frodo]; a NIST round-3 alternate, not selected by NIST [frodo]. BSI TR-02102-1 (version 2026-01, 23 January 2026)
finds FrodoKEM-976 and FrodoKEM-1344 "cryptographically suitable for the long-term protection of confidential
information" and calls it "the more conservative choice" than ML-KEM because its lattices are unstructured, to be used
hybrid [bsi-tr]. ANSSI (follow-up position paper, 11 October 2023) "would encourage including FrodoKEM as a valid and
conservative option in high security applications where the resulting performance penalty ... is not prohibitive"
[anssi]. The BSI's Classic McEliece note names FrodoKEM, ML-KEM and (once standardised) HQC as the KEMs to use instead
[bsi-mce]. Assumption: plain (unstructured) LWE. Maturity: specification stable since the salted update of 2023; the
CFRG security-considerations draft (June 2026) says the Internet-Draft is "fully aligned with the ISO standard, with
the sole exception that the FrodoKEM-640 parameter set is *not* included", recommends the standard (salted) variant
and 976 or 1344 for most uses, and reports estimates of 212.6 bits (976) and 266.8 bits (1344) [frodo-sec].
Cryptanalysis record: the draft reports no attack that lowers those estimates; its implementation guidance is about
timing side channels (the ciphertext comparison and the choice of k' or s in constant time), which the reference
follows [frodo-sec]. Sizes [zoo]: FrodoKEM-976 public key 15,632 bytes,
ciphertext 15,792; FrodoKEM-1344 21,520 / 21,696. Speed [zoo]: 976-SHAKE about 1.1 ms per operation, 976-AES about
0.5 ms (optimised C). Implementations: the team's reference and optimised C and a Python reference, with KAT files
for every parameter set, MIT-licensed [frodo; lweke]; Botan has one [frodo-sec, 5.6]. Adds to Purser: a KEM whose
lattice has no algebraic structure. Both FrodoKEM and ML-KEM are LWE: an attack that needs ML-KEM's module structure
does not reach FrodoKEM; a general advance on LWE reaches both. It hedges structure, not lattices; HQC's code-based
slot is the one that hedges lattices as a whole.

**Classic McEliece.** Standing: in the same ISO amendment [bsi-mce]. The BSI note of 29 September 2026 says it "should
currently no longer be used in new developments or when planning new cryptographic applications", limits its current
recommendation to hybrid use, and will revise it in the next TR-02102-1, expected early 2027 [bsi-mce]. (Purser's
[pq-encryption.md](pq-encryption.md) dates the BSI advice 1 October 2026 from a secondary source; the BSI's own PDF is
dated 29 September 2026.) Cryptanalysis record, as the BSI summarises it: for decades the best structural attack cost
over 2^3000; in 2024 to 2026 a series of distinguishers and key-recovery algorithms on binary Goppa codes appeared, the
lowest stated at 2^99 to 2^102 operations for key recovery on the recommended sets (not yet peer reviewed), while "so
far, the results do not enable a practical attack" [bsi-mce]. Sizes [zoo]: public keys from 261,120 bytes
(mceliece348864) to 1,357,824 (mceliece8192128); ciphertexts 96 to 208 bytes. ANSSI's 2023 paper does not list it
[anssi]. Verdict: not for Purser's ERS (evidence record) archive keys or anything else now; the BSI's advice and a
megabyte public key in every recipient file outweigh its tiny ciphertext.

## National selections

**Korea (KpqC).** The National Intelligence Service announced on 16 January 2025 the end of the KpqC competition (run
since November 2021): two signatures, HAETAE and AIMer, and two KEMs, SMAUG-T and NTRU+ [newsis; zoo-kpqc]. Families:
HAETAE module lattice (MLWE/MSIS), AIMer symmetric (the AIM one-way function), SMAUG-T module lattice (MLWE/MLWR),
NTRU+ NTRU lattice [zoo]. None adds a family Purser lacks.

**China (ICCS NGCC).** A round 1 of a next-generation commercial cryptographic algorithms programme lists dozens of
signatures and KEMs [zoo]. Too early for Purser.

**ISO.** The same amendment standardised FrodoKEM and Classic McEliece alongside ML-KEM [frodo; bsi-mce].

## Broken families, and why

**SIKE (2022).** Castryck and Decru (ePrint 2022/975, received 30 July 2022) gave "an efficient key recovery attack"
on SIDH, polynomial-time under a stated assumption, which "strongly relies on the torsion point images that Alice and
Bob exchange" [sike]. The flaw was the extra information SIDH published, not isogenies as such: SQIsign does not
publish it [ir8610, 3.3].

**Rainbow (2022).** Beullens (ePrint 2022/214, received 25 February 2022) recovered a Rainbow SL 1 secret key "after on
average 53 hours (one weekend) of computation time on a standard laptop" [rainbow]. Rainbow's extra layers gave a
MinRank structure to exploit; UOV, the single-layer scheme beneath it, was not broken by it, but in 2025 and 2026 the
wedge attacks cut its margins [ir8610].

**HAWK (2026).** See above: a key-recovery improvement halving the lattice-reduction block size; repair would have
made it "uncompetitive compared to other (standardized) lattice candidates" [hawk].

The lesson Purser takes (as the BSI does [bsi-mce]): combine families so that every one must fall, and keep each new
one behind a switch that can turn it off in one change.

## What was built, and where it sits

- `src/crypto/pqenc/frodokem.ts`: FrodoKEM-976-SHAKE and FrodoKEM-1344-SHAKE (standard, salted; the two ISO sets the
  BSI recommends), a port of the reference C of github.com/microsoft/PQCrypto-LWEKE at `e1edeb3a` (15 September 2026).
  `test/frodokem.test.ts` replays **all 100 counts** of each official KAT file (`PQCkemKAT_31296_shake.rsp`,
  `PQCkemKAT_43088_shake.rsp`) through the NIST KAT DRBG: public key, secret key and ciphertext compared through
  SHA-256 of their bytes, the shared secret in full, encapsulation and decapsulation both. `npm run frodokem-kat`
  rebuilds the committed fixture from the downloaded files and checks each file's SHA-256 first.
- `purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1` in `src/crypto/pqenc/suites.ts`: X-Wing AND FrodoKEM-976,
  through the existing two-family combiner (`combineFamilies`), for archives meant to last 10+ years (exports, audit
  packs, invoice archives sealed to a recipient). X-Wing is always the first leg: FrodoKEM never replaces ML-KEM.
- **Off by default.** The suite is in the kill switch's `KNOWN_SCHEMES` and **not** in `CRYPTO_ALLOW_LIST`
  (`src/config/cryptoAgility.ts`); the overrides only narrow, so nothing but a reviewed change to that file turns it
  on. Tests: a sealed archive does not open and nothing is sealed once the switch does not list the suite
  (`suite_disabled`, fail closed); an envelope or key with either family removed is refused (`downgrade`,
  `suite_mismatch`, `bad_key`); the right X-Wing key with the wrong FrodoKEM key does not open it.
- Listed in the CBOM (`FrodoKEM-976-SHAKE`, and `SHAKE128` for its matrix) with `purser:status` experimental and the
  kill-switch entry, and seen by the Crypto Steward: an info finding while off, medium once listed.

**Not built.** FrodoKEM-1344 in a suite (implemented and KAT-tested, not wired: X-Wing is level 3, so 976 matches it);
the AES variants; eFrodoKEM (a recipient key is static); any signature family (above); Classic McEliece for ERS
keys (the BSI advice). Before enabling the suite for real: an outside review of `frodokem.ts`, a measurement of its
cost on the runner (`npm run pq-cost` does not cover it yet), and the CLI's suite option for `export-sealed`.

## What would trigger a signature leg

The anchor seal's suites are AND-combinations of families ([post-quantum.md](post-quantum.md#family-diversity-the-anchor-seal)).
A third family would join as an extra, verify-capable leg when all of these hold: NIST selects a round-3 candidate
(expected after the 2027 conference at the earliest) or a national agency recommends one; its specification is frozen
with official KATs; a JavaScript implementation can be held to those KATs byte for byte, as FrodoKEM's is here. The
first candidates would be SQIsign (smallest, most independent assumption, verification simpler than signing) or a
UOV-family scheme in odd characteristic, after the wedge attacks settle.

## Sources (all opened on 4 December 2026)

- [r2] NIST, *Round 2 Additional Signatures* (page): <https://csrc.nist.gov/projects/pqc-dig-sig/round-2-additional-signatures>
- [r3] NIST, *Round 3 Additional Signatures* (page updated 13 October 2026): <https://csrc.nist.gov/projects/pqc-dig-sig/round-3-additional-signatures>
- [ir8610] NIST IR 8610, *Status Report on the Second Round of the Additional Digital Signature Schemes* (14 May 2026): <https://nvlpubs.nist.gov/nistpubs/ir/2026/NIST.IR.8610.pdf> (landing page <https://csrc.nist.gov/pubs/ir/8610/final>)
- [hawk] HAWK, *Timeline* (withdrawn 29 July 2026; round 3 on 14 May 2026): <https://hawk-sign.info/>
- [uov-r3] *UOV: Unbalanced Oil and Vinegar, Algorithm Specifications*, version 3.0 (30 August 2026): <https://csrc.nist.gov/csrc/media/Projects/pqc-dig-sig/documents/UOV_Specification_R3.pdf>
- [zoo] PQShield, *NIST Signatures Zoo*, signatures and KEMs pages (data last changed 2 December 2026; benchmarks 18 November 2026): <https://pqshield.github.io/nist-sigs-zoo/>, <https://pqshield.github.io/nist-sigs-zoo/signatures/>, <https://pqshield.github.io/nist-sigs-zoo/kems/>
- [zoo-kpqc] the same, *KpqC programme*: <https://pqshield.github.io/nist-sigs-zoo/programmes/kpqc/>
- [iso] ISO, *ISO/IEC 18033-2:2006/Amd 2:2026* (published 2026-06-05, stage 60.60): <https://www.iso.org/standard/86890.html>
- [frodo] FrodoKEM team, *FrodoKEM* (standardisation, BSI and ENISA, specifications, code): <https://frodokem.org/>
- [frodo-sec] P. Longa et al., *draft-longa-cfrg-frodokem-security-considerations-00* (June 2026): <https://datatracker.ietf.org/doc/html/draft-longa-cfrg-frodokem-security-considerations-00>
- [lweke] microsoft/PQCrypto-LWEKE, commit `e1edeb3a` (15 September 2026): `FrodoKEM/src/`, `FrodoKEM/KAT/`, `FrodoKEM/tests/rng.c`: <https://github.com/microsoft/PQCrypto-LWEKE>
- [bsi-tr] BSI, *TR-02102-1 Cryptographic Mechanisms: Recommendations and Key Lengths*, version 2026-01 (23 January 2026), sections 2.4.1 and 2.4.2: <https://www.bsi.bund.de/SharedDocs/Downloads/EN/BSI/Publications/TechGuidelines/TG02102/BSI-TR-02102-1.pdf>
- [bsi-mce] BSI, *Notes on recent developments concerning Classic McEliece* (29 September 2026): <https://www.bsi.bund.de/SharedDocs/Downloads/EN/BSI/Crypto/Notes_Classic_McEliece.pdf>
- [anssi] ANSSI, *Follow up position paper on Post-Quantum Cryptography* (11 October 2023): <https://messervices.cyber.gouv.fr/documents-guides/follow_up_position_paper_on_post_quantum_cryptography.pdf>
- [newsis] Newsis, *정부, 한국형 양자내성암호 알고리즘 4종 확보* (20 January 2025): <https://mobile.newsis.com/view/NISX20250120_0003039185>
- [sike] W. Castryck, T. Decru, *An efficient key recovery attack on SIDH*, ePrint 2022/975 (received 30 July 2022; EUROCRYPT 2023): <https://eprint.iacr.org/2022/975>
- [rainbow] W. Beullens, *Breaking Rainbow Takes a Weekend on a Laptop*, ePrint 2022/214 (received 25 February 2022): <https://eprint.iacr.org/2022/214>

The ePrint papers on UOV, MAYO and SNOVA (2025/1143, 2026/237, 2026/298) are cited as NIST IR 8610 summarises them,
not from the papers themselves.

# Post-quantum encryption: what Purser seals, and with what

*4 December 2026. Code: `src/crypto/pqenc/`, `src/cli/exportSealed.ts`, `src/cli/ledgerBackup.ts`. Tests:
`test/pq-encryption.test.ts`, `test/pq-encryption-cli.test.ts`. Test money only, as everywhere in Purser.*

Purser's post-quantum work began with signatures (hybrid Ed25519 + ML-DSA-65 checkpoints, the SLH-DSA anchor seal) and
TLS ([post-quantum.md](post-quantum.md)). This page is the other half: **data Purser stores or hands out**, which an
attacker can record today and try to open in ten years (*harvest now, decrypt later*). Audit packs, evidence
archives, proof bundles with their terms, exports and backups carry invoices and bank details that are kept for 7 to 10
years. Their bulk encryption was already AES-256-GCM, which a quantum computer does not break (Grover's search leaves
about 128 bits). What was missing is the part that *gives the key to someone else*: until now a file handed to an
auditor was either plain or protected by whatever the two sides agreed out of band, and the runner's ledger had no
encrypted backup at all.

## What is encrypted with what

| What | Before | Now | Rests on |
|---|---|---|---|
| An export handed to someone (audit pack, evidence archive, proof bundle, invoice archive, compliance evidence) | plain JSON or PDF; transport left to the two sides | `npm run export-sealed -- --to <recipient.pub>`: RFC 9180 HPKE, X-Wing + HKDF-SHA256 + AES-256-GCM, sealed to the recipient's public key | ML-KEM-768 **or** X25519 (X-Wing); AES-256-GCM |
| An audit pack of a period | written to disk in the clear by `npm run audit-pack` | `npm run export-sealed -- --audit-pack <from>..<to>`: built in memory and sealed; its plaintext never touches the disk | as above, and the pack's own hybrid Ed25519 + ML-DSA-65 signature inside |
| The runner's ledger (`KIT11_DB`), backed up | no encrypted backup | `npm run ledger-backup -- seal`: a consistent SQLite snapshot taken in memory, sealed with the owner's 256-bit key (env or a TPM-sealed file), or to the owner's X-Wing key (`--to`) | the local key (AES-256-GCM, HKDF-SHA256); or X-Wing |
| The runner's live ledger file | plain SQLite | **unchanged**: still plain while the runner uses it; an encrypted volume is the owner's ([asvs-l2.md](asvs-l2.md), V6.1.1) | the disk's encryption, if any |
| Purser Cloud's sealed fields (OAuth tokens, webhook secrets, alert targets) | AES-256-GCM under a Worker secret (`cloud/src/sealed.ts`, v1/v2) | **unchanged** (symmetric, fine against quantum); a v3 is a design note below | the Worker secret |
| Long-term archives (10+ years), two families | none | **pre-standard, off**: X-Wing **and** HQC-5 of the HQC specification v5.1 (`purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1`, [below](#hqc-v51-pre-standard)), both must be broken; the FIPS 207 slot waits for the standard | (when on) lattices **or** codes **or** X25519 |

## Harvest now, decrypt later

An envelope recorded today opens later only if its recipient's secret key leaks, or **both** halves of X-Wing fall:
X25519 to Shor's algorithm on a large quantum computer, which is expected, *and* ML-KEM-768 (FIPS 203, module lattice)
to a cryptanalytic advance, which is not. So recorded exports and backups sealed this way are covered **while module
lattices hold**. The same is true of the TLS that carries them (X25519MLKEM768), so a lattice break would open both at
once: that single family is the residual risk this page's two-family mode exists for.

The local-key suite has no public-key part at all: it is as strong as the 256-bit key and AES-256-GCM, and as safe as
the place the key is kept.

## Family diversity for KEMs

The signature side already has three families on its long-lived roots ([post-quantum.md](post-quantum.md#family-diversity-the-anchor-seal)):
an elliptic curve, a module lattice (ML-DSA) and hashes alone (SLH-DSA), all of which must verify. Encryption has the
same exposure in the other direction: today every post-quantum key exchange Purser uses, in TLS and here, is ML-KEM.
The two-family suite closes it.

| Family | KEM | Falls to | Status here |
|---|---|---|---|
| Elliptic curve | X25519 (inside X-Wing) | Shor's algorithm | in use, in X-Wing |
| Module lattice | ML-KEM-768 (inside X-Wing) | an advance on Module-LWE | in use, in X-Wing |
| Quasi-cyclic codes | HQC-256 (NIST category 5), FIPS 207 | an advance on quasi-cyclic syndrome decoding | **slot kept for the standard, unavailable** |
| Quasi-cyclic codes | HQC-5 of the HQC specification v5.1 (`hqc-256-v5.1`) | the same | **built, pre-standard, off** ([below](#hqc-v51-pre-standard)) |
| Binary Goppa codes | Classic McEliece mceliece6688128f | an advance on Goppa codes (2026: see below) | refused for the HQC slot; **built, experimental, off** as its own suite (4 Dec 2026, the owner's decision) |
| Unstructured lattice | FrodoKEM-976-SHAKE (ISO/IEC 18033-2:2006/Amd 2:2026) | an advance on plain LWE (a general LWE break takes ML-KEM too) | **built, experimental, off** |

**How the two families combine** (`combineFamilies`, `src/crypto/pqenc/kems.ts`): both KEMs encapsulate, and the
shared secret is HKDF-SHA256 (RFC 9180 LabeledExtract under its own label) over **both** shared secrets, **both**
ciphertexts and **both** public keys. Knowing one shared secret gives nothing about the result, so the archive stays
secret while either KEM holds. Unlike X-Wing's own combiner, this one assumes nothing about either KEM, and binds
every ciphertext and key; the X-Wing draft (section 6) warns that leaving the post-quantum ciphertext out is only
known safe for ML-KEM. The suite id (`purser.pqenc/x-wing+hqc-256-aes256gcm/v1`) is Purser's own: no HPKE codepoint
exists for such a pair, so it uses the RFC 9180 key schedule under its own `suite_id` and claims no interoperability.

**Why HQC, and why the standard's slot waits.** NIST selected HQC on 11 March 2025 as a second KEM "based on different math than
ML-KEM", a backup if ML-KEM were weakened. On 4 December 2026 its standard, FIPS 207, has not been published, not even
as an initial public draft (draft-preussmattsson-tls-hqckem-03, October 2026, says so in its section 1; re-checked on
4 December 2026: NIST's CSRC post-quantum news lists no FIPS 207 draft, and its post-quantum project page, updated 2
December 2026, says HQC's standardization "is underway"), and the HQC specification itself changed on 2025-08-22, on
2026-10-12 and again on 2026-11-09 (v5.1, pqc-hqc.org), with "an improved and unified sampling algorithm" announced
for the FIPS 207 draft's comment period (the HQC team on the pqc-forum, 12 October 2026). An archive meant to last ten
years, sealed under a pre-standard HQC, could need that exact pre-standard code to open. The JavaScript candidates,
each looked at:

| Candidate | Why not |
|---|---|
| `@oqs/liboqs-js` 0.15.1 (Open Quantum Safe, WebAssembly) | bundles liboqs 0.15.1, whose HQC predates the 2025-08-22 specification that answered CVE-2025-48946 (liboqs adopted it in 0.16.0, 9 July 2026; no JavaScript build of that has been published); OQS itself says not to rely on liboqs in production; about 17 MB unpacked |
| `@webpqc/hqc` 0.1.0 (TypeScript, by the author of hpke-js) | 0.0.1 on 28 November 2026, 0.1.0 on 3 December 2026; implements the v5.1 specification (2026-11-09); its own README: "at an early stage ... has not been audited", and its outputs "will change if the standard differs". Not the standard's, so not under `hqc-256`; **used pre-standard under its own id** after it passed the HQC team's v5.1.0 known answers here ([below](#hqc-v51-pre-standard)) |
| `@lib-q/hqc` 0.0.12 | a 0.0.x release from a single maintainer; no outside review |
| `hqc` 1.0.5 (cyph, WebAssembly, 2023) | a superseded round-4 specification |

So the standard's slot exists with its interface, its combiner, its downgrade refusals and their tests (run with a
*test stand-in*, ML-KEM-1024 under the slot's id, which is **not** a second family and says so), the suite is known to
the code and **not** in the kill switch's list, and `UNAVAILABLE` in `src/crypto/pqenc/kems.ts` gives these reasons in
every refusal. To switch it on: a pinned, reviewed implementation of the final FIPS 207; its reference KATs in the
tests, byte for byte, as X-Wing's are; an entry in `SECOND_FAMILY_KEMS`; the suite added to
`PQ_ENCRYPTION_ALLOWED_SUITES`; `npm run cbom`. The pre-standard v5.1 below never fills this id.

### HQC v5.1 (pre-standard)

*4 December 2026.* The owner wanted a code-based family before FIPS 207. It is shipped **pre-standard, off by
default**, as `purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1`: X-Wing **and** HQC-5 of the HQC team's specification
v5.1 (2026-11-09), KEM id `hqc-256-v5.1` (`src/crypto/pqenc/hqc.ts`).

- **Why it is safe as an extra leg.** X-Wing is always the first KEM, and the envelope's key is HKDF over **both**
  shared secrets, both ciphertexts and both public keys (`combineFamilies`). A recorded archive opens without the key
  only if ML-KEM-768 **and** HQC **and** X25519 all fall. A flaw in v5.1 HQC, or in its unaudited JavaScript, leaves
  X-Wing's protection whole: the suite is never weaker than X-Wing alone.
- **What it risks: availability.** An archive sealed under it needs HQC exactly as v5.1 defines it to open. FIPS 207
  will change HQC's sampling ("an improved and unified sampling algorithm", the HQC team, 12 October 2026), so the
  standard's outputs will differ. Designed for: the version is in the envelope (the header's `suite`,
  `recipient.kems` and each `enc[].kem` name `hqc-256-v5.1`, and all of them are bound into the HPKE info and the AEAD
  data, so a header cannot be relabelled); the library is pinned exactly; and when FIPS 207 lands its HQC fills the
  standard's slot (`hqc-256`) **beside** this one, listed first for new archives, while `hqc-256-v5.1` stays known so
  old archives keep opening (`test/hqc.test.ts`, "archive compatibility").
- **The library, evaluated.** `@webpqc/hqc` 0.1.0: by Ajitomi Daisuke (author of `hpke-js` and `mlkem`), MIT, pure
  TypeScript with no dependencies; the npm tarball's integrity matches the lockfile and its npm provenance (SLSA v1)
  says GitHub Actions built it from `github.com/dajiaji/webpqc` at commit `e303bd06` (tag `webpqc-hqc-0.1.0`); its
  source was read for anything beyond computation (no network, no `eval`, no dynamic code). Its constant-time claims:
  the reference's countermeasures (no use of the secret vectors' sparsity, no secret-dependent memory indices,
  decoders that run the same operations for any word, constant-time ciphertext comparison), and its own caveat that
  JavaScript cannot ensure side-channel resistance. Not audited, days old. Alternatives refused above
  (`@oqs/liboqs-js`: pre-2025-08-22 HQC; `@lib-q/hqc`: 0.0.x, no review; `hqc` 1.0.5: round 4). Implementing HQC
  ourselves was not needed: the library passed the KATs and its provenance is clear.
- **Known answers, run here.** The HQC team's own KAT files for v5.1, `kats/ref/hqc-{1,3,5}/PQCkemKAT_32.rsp` at the
  reference implementation's tag v5.1.0 (`gitlab.com/pqc-hqc/hqc`, commit `06567ccb`), each SHA-256 pinned
  (`scripts/hqc-kat.ts` → `test/fixtures/hqc/kat-v5.1.json`); building that reference C at the tag and running its
  `test_kat_hqc_N` regenerates the three files byte for byte. Through Purser's adapter and the NIST KAT DRBG: **100 of
  100 counts for each of HQC-1, HQC-3 and HQC-5**, key generation, encapsulation and decapsulation, byte for byte.
- **Why HQC-5.** The slot was designed for category 5 for archives meant to outlive their keys' holders; sizes do not
  matter for one envelope per archive (public key 7,237 bytes, ciphertext 14,421; with X-Wing 8,453 and 15,541).
  HQC-1 and HQC-3 are implemented and KAT-tested beside it (`hqc-128-v5.1`, `hqc-192-v5.1`), in no suite.
- **How it runs.** The library's operations return promises, so this suite runs through `sealToRecipientAsync`,
  `openWithRecipientAsync`, `generateRecipientAsync` and `parseSecretKeyFileAsync`; the synchronous functions refuse
  it by name (`suite_unavailable`). The library is loaded only when the suite is used. `npm run export-sealed` still
  makes X-Wing keys only.
- **Off, fail closed.** Known to the switch and not listed; the overrides only narrow; a malformed override refuses
  every suite; an envelope with one family's ciphertext removed, or a key of one family, is a `downgrade` or `bad_key`.
  Turning it on is adding it to `PQ_ENCRYPTION_ALLOWED_SUITES` in one reviewed change; the Crypto Steward then reports
  it every day as a medium finding (`pre-standard-asset`), and the CBOM marks it `pre-standard`.

No McEliece known-answer test is committed, because no implementation is.

**Why not Classic McEliece.** ISO/IEC 18033-2:2006/Amd 2:2026 (June 2026) standardises it, but on 1 October 2026 the
BSI advised against using it in new developments, after a series of key-recovery estimates on Goppa codes (ePrint
2026/1630, 2026/1747, 2026/1786, 2026/1984) that fall below the claimed levels; no real parameter set has been broken,
and the BSI names ML-KEM, FrodoKEM and HQC as not affected. liboqs turns it off by default in 0.17.0 and removes it in
0.18.0. In JavaScript only a 2023 WebAssembly build and the unaudited liboqs-js exist, and its public keys (0.26 MB to
1.36 MB) would sit in every recipient file.

**Classic McEliece after all, as an experimental leg** (later on 4 December 2026). The owner decided to have every
family; the BSI's note is advice, not a rule for this company, and the BSI itself keeps Classic McEliece for hybrid
use. `purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1` joins X-Wing AND Classic McEliece mceliece6688128f
(`src/crypto/pqenc/mceliece.ts`, liboqs 0.17.0-rc1 in WebAssembly, all 10 counts of the official KAT file matched)
through the same combiner, never alone; known to the kill switch and not listed. Its 1,044,992-byte public key lives
only in the recipient's key files; an envelope carries a 208-byte ciphertext. Why this set, and the risks:
[post-quantum.md](post-quantum.md#classic-mceliece) and [pq-families-research.md](pq-families-research.md#the-experimental-families).

**FrodoKEM: built, experimental, off** (4 December 2026; [pq-families-research.md](pq-families-research.md)). A
second lattice family with no algebraic structure, standardised by ISO in June 2026 and recommended by the BSI
(TR-02102-1, at 976 and 1344) and ANSSI, but not by NIST. `src/crypto/pqenc/frodokem.ts` is Purser's own port of the
reference C, held to all 100 counts of the official FrodoKEM-976-SHAKE and FrodoKEM-1344-SHAKE KAT files
(`test/frodokem.test.ts`). It joins X-Wing in `purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1` through the same
combiner, never alone. It hedges an attack on ML-KEM's module structure, not lattices as a whole: both are LWE. The
suite is known to the kill switch and not listed, and the overrides only narrow, so a reviewed change to
`src/config/cryptoAgility.ts` is the only way to turn it on.

## The suites, and the kill switch

`PQ_ENCRYPTION_ALLOWED_SUITES` in `src/config/cryptoAgility.ts` is the one list of suites an envelope may be sealed or
opened under. An envelope under a suite not listed is refused (`suite_disabled`, fail closed, naming the file); the
list can only narrow what `src/crypto/pqenc/suites.ts` knows (`suite_unknown` first) and can run (`suite_unavailable`).

| Suite | Construction | Listed |
|---|---|---|
| `purser.pqenc/x-wing-aes256gcm/v1` | RFC 9180 HPKE base mode, single shot: KEM X-Wing (`0x647a`), KDF HKDF-SHA256 (`0x0001`), AEAD AES-256-GCM (`0x0002`) | yes |
| `purser.pqenc/local-aes256gcm/v1` | the same key schedule under its own `suite_id`, over HKDF-Extract(fresh 32-byte salt, the owner's 256-bit key) | yes |
| `purser.pqenc/ml-kem-1024-hkdf-sha384-aes256gcm/v1` | RFC 9180 HPKE base mode: KEM ML-KEM-1024 alone (`0x0042`, FIPS 203 category 5), KDF HKDF-SHA384 (`0x0002`), AEAD AES-256-GCM (`0x0002`): the CNSA 2.0 suite (11 Dec 2026), its KEM held to NIST's ACVP vectors and its KDF to node:crypto's HKDF (`test/pq-encryption-cnsa.test.ts`) | **no**: a company that must meet CNSA 2.0 turns it on; it has no classical leg, as CNSA 2.0 asks |
| `purser.pqenc/x-wing+hqc-256-aes256gcm/v1` | the same, over the two-family KEM above, with FIPS 207's HQC-256 | **no** (no FIPS 207) |
| `purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1` | the same, over X-Wing AND HQC-5 of specification v5.1 (public key 8,453 bytes, ciphertexts 1,120 + 14,421) | **no** (pre-standard) |
| `purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1` | the same, over X-Wing AND FrodoKEM-976-SHAKE (public key 16,848 bytes, ciphertexts 1,120 + 15,792) | **no** (experimental) |
| `purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1` | the same, over X-Wing AND Classic McEliece mceliece6688128f (public key 1,046,208 bytes, ciphertexts 1,120 + 208) | **no** (experimental) |

Were ML-KEM to fall, removing the first line stops every new seal to a recipient (X25519 alone would not keep a
recording secret) until the two-family suite can take its place.

**X-Wing exactly as drafted.** `@noble/post-quantum` 0.7.1's `ml_kem768_x25519` implements
draft-connolly-cfrg-xwing-kem-11: `SHA3-256(ss_M || ss_X || ct_X || pk_X || "\.//^\")`. Purser does not change the
combiner (the draft's security argument depends on it as written). The tests hold it to the draft's appendix C vectors
byte for byte, recompute the combiner from ML-KEM-768 and X25519 independently, and reproduce
draft-ietf-hpke-pq-05's appendix A.5 (the HPKE vector for codepoint `0x647a` with HKDF-SHA256): its key, base nonce,
exporter secret and ciphertexts. So the X-Wing suite *is* RFC 9180 HPKE; another HPKE implementation with X-Wing can
open an envelope given the `info` and `aad` below.

## Archives: a second family (X-PLAN-028, 12 December 2026)

What is kept ten years or more is what a harvest-now attacker records first. Behind one setting, the archive path seals
under two KEM families combined (`src/crypto/pqenc/archive.ts`):

| `PURSER_ARCHIVE_SECOND_FAMILY` | An archive is sealed under |
| --- | --- |
| unset or `off` | the recipient key's own suite (X-Wing for every key Purser makes by default), as before |
| `frodokem-976` | `purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1`: X-Wing (ML-KEM-768 + X25519) AND FrodoKEM-976-SHAKE, combined by `combineFamilies`; X-Wing is always the first leg |

Archives are the purposes `invoice-archive`, `ledger-backup`, `d1-backup`, `backup-manifest`, `compliance-evidence` and
`evidence`: `npm run export-sealed` (seal and open; `keygen --suite` makes a two-family key) and the off-site backups
(`src/ops/offsiteBackup.ts`, data and manifest) go through it. Any other value of the setting is refused, never read as off.

Set, it is a floor both ways, and every downgrade is refused (`downgrade`; `test/pq-archive-second-family.test.ts`):
sealing an archive to a one-family key; opening a one-family archive where the setting wants two; a two-family header
stripped of its FrodoKEM ciphertext or relabelled X-Wing (refused by every open, setting or not). Either leg's ciphertext
changed, and the archive does not open: the key needs both.

**The setting does not switch the suite on.** FrodoKEM is experimental (an ISO standard, not a NIST one; Purser's own port,
held to the reference KATs, not independently audited), so the suite stays off in the kill switch until an independent
review lists it (`src/config/experimentalGate.ts`, `docs/security/experimental-reviews.json`). Until then a two-family key
is not made and nothing is sealed or opened under it: refused, fail closed (`suite_disabled`). The archive path is ready
for the second family; turning it on in production is that review's decision, not this setting's.

## The envelope

```
"purser.pqenc\n" || I2OSP(len(header), 4) || header (canonical JSON) || AES-256-GCM ciphertext || 16-byte tag
```

The header is not secret (suite, tenant, purpose, content type, time, plaintext length, recipient key id, and each KEM
ciphertext named by its KEM). It is authenticated twice:

- **AAD**: the AEAD's additional data is the whole frame up to the ciphertext, as written. One changed byte of the
  header (a tenant, a purpose, a time, a KEM ciphertext) and nothing opens.
- **HPKE `info`**: the key itself is derived from the transcript: every header field, SHA-256 of all KEM ciphertexts
  (ML-KEM's and X25519's, and HQC's in two-family) and SHA-256 of the recipient's full public key. X-Wing's combiner
  already binds `ct_X` and `pk_X`, and ML-KEM binds its own ciphertext through its Fujisaki-Okamoto transform; the
  `info` binds the rest without touching the combiner.

Opening refuses, before decrypting, with a code: `malformed` (no magic, cut short, a header that does not parse or is
not byte-for-byte canonical: no duplicate keys, no extra fields, no reordering), `suite_unknown`, `suite_disabled`,
`suite_unavailable`, `suite_mismatch` (the caller expects another suite: an archive opened where two families are
required), `tenant_mismatch`, `purpose_mismatch` (the caller always states both; the tenant and purpose are also in
the key), `downgrade` (the KEM ciphertexts are not exactly the suite's: a two-family envelope carrying only X-Wing, or
one of the wrong length), `wrong_recipient`, `bad_key`; and after: `decrypt_failed`. Header text is data, never an
instruction: it is parsed with zod and only compared.

## Keys

- **A recipient** runs `npm run export-sealed -- keygen --out <dir>` on their own machine: `<name>.pub` (share it) and
  `<name>.key` (the 32-byte X-Wing decapsulation key; mode 0600, never inside a git working tree, never over an
  existing file). A key file is parsed with zod, its key id recomputed from its key, and a secret key must give its
  public key again. A secret key is read only from a file no one else can read.
- **The owner's local key** for ledger backups: `npm run ledger-backup -- keygen --out <file>` writes 32 random bytes
  (base64url). `PURSER_LEDGER_KEY_FILE` names it. On a server, seal it to the TPM and keep no plain copy:
  `systemd-creds encrypt --with-key=tpm2 --name=purser-ledger-key <file> /etc/credstore.encrypted/purser-ledger-key`,
  `LoadCredentialEncrypted=purser-ledger-key` in the unit, and `PURSER_LEDGER_KEY_FILE=${CREDENTIALS_DIRECTORY}/purser-ledger-key`:
  systemd decrypts it for that service only. `PURSER_LEDGER_KEY` may carry the key itself (less good: an environment
  is seen by more than a file). Never in the repository, a log or what is sent to a model.
- **Better still for backups**: `--to <owner.pub>`. The machine that makes backups then holds no key that opens them.

## Commands

```sh
npm run export-sealed -- keygen --out ~/purser-keys --name auditor          # the recipient, on their machine
npm run export-sealed -- --to auditor.pub --tenant <company> --audit-pack 2026-11-01..2026-11-30
npm run export-sealed -- --to auditor.pub --tenant <company> --in evidence.zip --purpose evidence
npm run export-sealed -- inspect purser-audit-pack-2026-11-01_2026-11-30.json.pqenc
npm run export-sealed -- open --key auditor.key --in <file>.pqenc --tenant <company> --purpose audit-pack --out pack.json

npm run ledger-backup -- keygen --out /etc/purser/ledger.key                # or seal to the owner's .pub with --to
npm run ledger-backup -- seal --out /backups/kit11-2026-12-04.pqenc
npm run ledger-backup -- verify --in /backups/kit11-2026-12-04.pqenc
npm run ledger-backup -- restore --in /backups/kit11-2026-12-04.pqenc --out /srv/purser/kit11-restored.sqlite
```

`verify` and `restore` check the opened bytes are a SQLite database whose `PRAGMA integrity_check` is `ok`; `restore`
never overwrites a file.

## Purser Cloud: a v3 for `sealed.ts` (design note only)

`cloud/src/sealed.ts` is not changed: v1 and v2 (AES-256-GCM under HKDF subkeys of a Worker secret) are symmetric and
fine against a quantum computer. A v3 would matter only where a sealed value must be opened by someone other than the
Worker, for example an offline escrow of the per-company subkeys, or a company's own recipient key so that a copy of
D1 alone is useless even with the Worker secret. Its shape would be `v3.<key id>.<suite>.<enc>.<ciphertext>` with the
X-Wing suite above, the company, table and field as `info` and AAD (as v2 binds them today), read beside v1 and v2 and
resealed by the daily job. Not built: nothing today needs a party other than the Worker to open a sealed field.

## Limits

- **Not audited.** `@noble/post-quantum` 0.7.1 is pinned exactly, self-audited at 0.6.1 (April 2026), not
  independently audited. JavaScript gives no constant-time guarantee; these are offline tools on the owner's machine,
  not a network service an attacker can time.
- **Drafts.** X-Wing is an individual Internet-Draft (independent submission stream, -11, September 2026); its HPKE
  codepoint `0x647a` is requested, not yet registered; draft-ietf-hpke-pq is a working-group draft (-05, July 2026).
  The suite ids are versioned: if the final texts change a byte, the vectors fail and a new id follows.
- **One family by default.** Recorded envelopes rest on ML-KEM-768 (and X25519 until a quantum computer exists) unless
  a reviewed change turns on the pre-standard HQC v5.1 suite.
- **HQC v5.1 is pre-standard and unaudited** (`@webpqc/hqc` 0.1.0): held to the HQC team's KATs, not to FIPS 207,
  which does not exist yet.
- **Metadata is visible**: tenant, purpose, time, content type and size are in the clear header (authenticated, not
  hidden).
- **No forward secrecy for archives**, by their nature: a recipient's secret key opens everything ever sealed to it.
  Keep it offline; make a new key for a new auditor or year.
- **Whole files in memory**, one recipient per envelope, single-shot HPKE (no streaming, no multi-recipient).
- **The live ledger stays plain** on disk while the runner uses it; these are its backups.

## Sources (opened on 4 December 2026)

- draft-connolly-cfrg-xwing-kem-11, *X-Wing: general-purpose hybrid post-quantum KEM*, September 2026 (independent submission, Informational, "Submission Received"): <https://datatracker.ietf.org/doc/draft-connolly-cfrg-xwing-kem/>; text and appendix C vectors: <https://www.ietf.org/archive/id/draft-connolly-cfrg-xwing-kem-11.txt> (SHA-256 of the text in `test/fixtures/pqenc/xwing-kem-11-vectors.json`)
- draft-ietf-hpke-pq-05, *Post-Quantum and Post-Quantum/Traditional Hybrid Algorithms for HPKE*, July 2026 (HPKE working group): <https://datatracker.ietf.org/doc/draft-ietf-hpke-pq/>; appendix A.5 vector: <https://www.ietf.org/archive/id/draft-ietf-hpke-pq-05.txt>
- RFC 9180, *Hybrid Public Key Encryption*: <https://www.rfc-editor.org/rfc/rfc9180>
- NIST, *NIST Selects HQC as Fifth Algorithm for Post-Quantum Encryption*, 11 March 2025: <https://www.nist.gov/news-events/news/2025/03/nist-selects-hqc-fifth-algorithm-post-quantum-encryption>
- draft-preussmattsson-tls-hqckem-03 (October 2026), section 1, on FIPS 207 not yet published and on the BSI and Classic McEliece: <https://www.ietf.org/archive/id/draft-preussmattsson-tls-hqckem-03.html>
- CVE-2025-48946 (liboqs, HQC design flaw): <https://nvd.nist.gov/vuln/detail/CVE-2025-48946>; liboqs releases (0.14.0, 0.15.0, 0.16.0, 0.17.0-rc1): <https://github.com/open-quantum-safe/liboqs/releases>
- liboqs-js (README, warnings): <https://github.com/open-quantum-safe/liboqs-js>
- *Classic McEliece key recovery and the BSI* (2 October 2026; summarises the BSI note of 1 October 2026, ISO/IEC 18033-2:2006/Amd 2:2026 and ePrint 2026/1630, 2026/1747, 2026/1786, 2026/1984): <https://postquantum.com/security-pqc/classic-mceliece-key-recovery-bsi/>
- `@noble/post-quantum` 0.7.1 README (hybrid presets; `ml_kem768_x25519` is X-Wing; audit status), in `node_modules/@noble/post-quantum/README.md`
- the npm registry entries of `@oqs/liboqs-js`, `@webpqc/hqc`, `@lib-q/hqc`, `hqc` and `mceliece` (versions, first publication dates, maintainers); re-read on 4 December 2026: `@webpqc/hqc` 0.1.0 published 2026-12-03T20:21Z, `@oqs/liboqs-js` still 0.15.1
- `@webpqc/hqc` 0.1.0 README (specification v5.1, known-answer claim, warnings): <https://www.npmjs.com/package/@webpqc/hqc>; its npm provenance (SLSA v1, commit `e303bd06`, tag `webpqc-hqc-0.1.0`): <https://registry.npmjs.org/-/npm/v1/attestations/@webpqc%2fhqc@0.1.0>; source: <https://github.com/dajiaji/webpqc>
- the HQC reference implementation at tag v5.1.0 (commit `06567ccb`, 26 October 2026), its `kats/ref/` files and `tools/kat_generator.sh`: <https://gitlab.com/pqc-hqc/hqc/-/tree/v5.1.0>
- HQC specifications, 2026-11-09, and the reference implementation's tags (v5.0.0 2025-08-22, v5.1.0 2026-10-26): <https://pqc-hqc.org/resources.html>, <https://gitlab.com/pqc-hqc/hqc>
- *Update of HQC*, the HQC team on the pqc-forum, 12 October 2026 (FIPS 207 IPD still to come; a new sampling algorithm for its comment period): <https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/8frP-TxHTzo>
- NIST CSRC, post-quantum cryptography news (no FIPS 206 or FIPS 207 draft listed; the latest, NIST IR 8547 final, 27 October 2026): <https://csrc.nist.gov/news?topics-lg=27651%7Cpost-quantum+cryptography>; project page (updated 2 December 2026): <https://csrc.nist.gov/projects/post-quantum-cryptography>

```
npx vitest run test/pq-encryption.test.ts test/pq-encryption-cli.test.ts test/cbom.test.ts
```

# A STARK proof per payment

*4 December 2026. Self-contained: what is proven and what is not, the trust assumptions, the toolchain and why, the
measured costs, and the limits. Test money only: the fixtures are a /try test company's terms.*

For an executed payment, Purser can publish a proof that the payment met its company's policy, without the amount,
the currency, the payee or the policy in what is published. Anyone holding the proof (an auditor, a partner, a
regulator) verifies it offline, in Node or in a Cloudflare Worker, with no key and no trusted setup.

The proof is a STARK: hash-based throughout (SHA3-256 and Rescue-Prime), so it rests on **no lattice and no
elliptic-curve assumption**. Beside the families of [post-quantum.md](post-quantum.md#beyond-post-quantum) (Ed25519,
ML-DSA on module lattices, SLH-DSA on SHA-2), it is one more family for a different job: an attestation that a rule
held, not a signature over a record.

It is **an additional public attestation, never a control**. No payment waits on a proof and no proof lets money move:
the execution guard (`src/policy/approvals.ts` `beginExecution`, `src/policy/signedApproval.ts`) re-checks the hash,
the CFO's signature and the window before every transfer, as before (money-path invariants 1 and 2). This change
touches none of it.

## What is proven

**Public inputs** (`stark/src/statement.rs` `PublicStatement`):

| Input | What it is |
|---|---|
| `terms_sha256` | SHA-256 of the canonical terms (RFC 8785), exactly what the CFO's passkey signs or code approves |
| `terms_commitment` | Rescue over `terms_sha256`, the amount, the currency, the payee and a salt (below) |
| `tenant`, `policy_version`, `policy_commitment` | the company, its policy version, and its commitment to that policy (below) |
| `cfo_signed` | the approval-tier bit: the CFO's passkey signature over `terms_sha256` is claimed |
| `checkpoint` | `{n, entries, head}` of the signed audit checkpoint the payment is in |

**The statement.** The prover knows an amount, a currency, a payee digest and a salt that open `terms_commitment`, and
a policy (limit, currencies, allowlist root, salt) that opens `policy_commitment` for this tenant and version, such that:

| | Rule in Purser's code | In the proof | Exact? |
|---|---|---|---|
| (a) | the terms that run hash to `terms_sha256` (`src/lib/terms.ts`) | `terms_commitment` binds the fields to `terms_sha256`; SHA-256 itself is **not** computed in the proof (see "How (a) is bound") | weaker: the binding is code's, not the proof's |
| (b) | paid alone only when `aloneDecision` is "within": the amount a plain amount, in the limit's own currency, `cents <= limit` (`src/policy/withinLimit.ts`); otherwise the CFO signs | `WITHIN·(CCY − LCCY) = 0`, `WITHIN·(LIM − AMT)` is 40 bits, `(1 − WITHIN)·(1 − TIER) = 0`; no limit in force is committed as limit currency 0, which no payment has | yes, integer cents, the same reading |
| (c) | the payee is an ACTIVE beneficiary, and a cooling account is paid no more than the small amount (`src/policy/payeeCooling.ts`) | the payee's leaf is in the committed allowlist's Merkle tree (depth 16) | stricter: the allowlist holds only payees **clear** of cooling-off, so a payment to a cooling account within the small amount gets no proof |
| (d) | the payment's currency | `(CCY − CA0)(CCY − CA1)(CCY − CA2)(CCY − CA3) = 0` and `CCY ≠ 0`, the four committed currencies | yes, for the currencies committed |

Also proven: the amount is below 2^40 cents. The fields are read exactly as the policy code reads them
(`stark/src/statement.rs` `terms_fields`): `amount` a plain two-decimal string of 1 to 9 integer digits (`plainCents`,
the same regular expression, with a test of the edge cases), `currency` three capital letters, `beneficiary_id` a
string, `kind` one a payment is paid alone under (`invoice_payment`, `supplier_payment`: `ALONE_KINDS`), schema v1 or
v2. Anything else: no statement, no proof.

### How (a) is bound

SHA-256 over 1 to 2 KB of JSON and a JSON parser inside a hand-written AIR were beyond this change's budget (a zkVM
that runs both natively could not be installed here: see the toolchain). So:

1. The prover (`stark/src/prover.rs` `witness`) refuses unless the canonical text hashes to `terms_sha256`, then reads
   the amount, currency and `beneficiary_id` from **that** text with the policy code's rules.
2. `terms_commitment = Rescue(TAG_TERMS; terms_sha256 as eight 32-bit limbs ‖ amount_cents ‖ currency ‖
   Rescue(beneficiary_id) ‖ 4-element salt)`, the first permutation's input asserted from the public `terms_sha256`.
   The AIR absorbs the very registers its checks use, so (b), (c) and (d) are about the committed fields.
3. **Whoever holds the terms** (a proof bundle carries them) re-derives the commitment from the canonical text and the
   salt and compares (`starkCheck` with a binding; the bundle's `stark.opening.terms_salt`): (a) is then fully checked.
4. **Whoever holds only the proof** relies on Purser's code having read the fields from the terms whose hash is
   `terms_sha256`: a dishonest prover could commit other fields. That is the honest limit of (a) here.

## The policy commitment, and how it is published

`policy_commitment = Rescue(TAG_POLICY; Rescue(tenant) ‖ version ‖ limit_cents ‖ limit_currency ‖ four currencies ‖
allowlist root ‖ 4-element salt)`. `src/proof/starkPolicy.ts`:

- `starkPolicyOpening(db)` reads the opening: the limit to pay alone in force (`aloneLimitInForce`: signed by the CFO
  with the passkey, or a labelled test default; none: nothing is within), the latest policy version, the currencies the
  policy keeps a reserve floor for (or those the caller names; 1 to 4), and the allowlist: ACTIVE beneficiaries with no
  cooling row, or whose wait is over, no micro-verification owed and the change behind it EXECUTED. A fresh 32-byte salt.
- `recordStarkPolicyCommitment` writes the audit row `policy.stark_commitment` `{tenant, version, commitment}`, never the
  opening. The hash chain links it and the next signed audit checkpoint (Ed25519 + ML-DSA, `src/audit/checkpoint.ts`)
  covers it: a verifier who trusts the company's checkpoint keys knows which policy a proof was made against, and pins
  it (`npm run stark:verify -- proof.json --tenant <id> --policy-commitment <hex>`).
- `starkPaymentRecord(db, proposalId, …)` builds the private record the prover reads: only for an EXECUTED proposal
  whose stored terms still hash to the approved hash, approved by passkey (tier bit 1) or by the policy (tier bit 0).

## What is not proven

- **SHA-256 inside the proof** (above): (a) is a binding by code for a holder of the proof alone.
- **The CFO's signature.** `cfo_signed` is a public claim; the proof shows the amount needed no tier bit only when it is
  0. When it is 1, check the passkey assertion over `terms_sha256` (a proof bundle does, and fails without it).
- **The other holds** the code applies before paying alone or paying at all: four eyes, the second key, the company-wide
  caps, the anomaly and structuring holds, task mandates, the canary, the confirmation channel, the cooling-off's small
  amount (stricter here, above), the payee check, the execution window. The proof covers four named rules, not "the
  policy" as a whole.
- **That the payment was paid**, or paid once: that is the ledger's, the bank's record and the proof bundle's.
- **What the commitments contain**: the policy behind `policy_commitment` is whatever the tenant's code committed; the
  proof says the payment met *that* policy. Its meaning (which payees, which limit) rests on `starkPolicyOpening`.
- **The checkpoint.** It is bound into the proof's transcript (Fiat–Shamir: a proof does not verify under another
  checkpoint), but membership in it is the signed checkpoint's to show, not the STARK's.
- **Zero knowledge, formally.** Winterfell 0.13.1 has no zero-knowledge mode (`winter-air` `ProofOptions` has none).
  The prover masks the trace: rows 256..511 of the 512-row trace are uniformly random field elements, exempt from every
  constraint, so no trace column is a constant (a constant register would otherwise be opened in the clear) and the
  ~66 evaluations per column a proof opens are masked by 256 random values. The composition polynomial is not masked.
  This is an informal argument, not a proof of zero knowledge: treat the amount and the payee as hidden from casual
  reading, not as cryptographically secret. The commitments are salted with 256 bits each.

## Trust assumptions

- **SHA3-256** (FIPS 202): the STARK's Merkle commitments and its Fiat–Shamir transcript. Soundness is in the random
  oracle model; Winterfell's estimates assume 128-bit collision resistance, its ceiling.
- **Fiat–Shamir**: every public input, the checkpoint included, is absorbed into the transcript before any challenge
  (`PublicInputs::to_elements`), so a proof is bound to all of them.
- **FRI**: Winterfell reports **128 bits conjectured** and **128 bits proven** in the list-decoding regime (78 in the
  unique-decoding regime) for the pinned options: 64 queries, blowup 16, 20 bits of grinding, the cubic extension of
  the Goldilocks field, FRI folding 8, remainder degree at most 31 (`stark/src/verify.rs` `OPTIONS`). The verifier
  accepts exactly these options and exactly this trace shape (512 × 40), nothing weaker; a proof's bytes must be
  exactly one proof (trailing bytes are refused, a finding of the tests).
- **Rescue-Prime** (`Rp64_256`, Rescue-XLIX, 7 rounds over Goldilocks, winter-crypto's parameters): collision and
  preimage resistance for the commitments and the allowlist tree; hiding of the commitments with their salts. Algebraic
  and less analysed than SHA-2 or SHA-3; every construction has its own domain tag in the capacity.
- **The implementations**: winter-prover/winter-verifier 0.13.1 (not audited by us), and the AIR in `stark/src/air.rs`
  (ours: 95 transition constraints and 40 assertions, tested below, not independently reviewed).

## Toolchain: Winterfell, and why

Checked on this machine (4 vCPU Intel Xeon @ 2.10 GHz, 15 GiB RAM shared with other agents, 4.3 GB of free disk):

| Option | What was checked | Verdict |
|---|---|---|
| RISC Zero (zkVM) | Its datasheet (dev.risczero.com/datasheet.pdf): RAM grows with cycles, 1.87 GB at 256k, 3.75 GB at 512k, 7.5 GB at 1M; proofs about 200–270 kB. `risczero.com/install`, `github.com/risc0/risc0` and the GitHub API answered 403 through this environment's proxy | Not installable here (its toolchain is downloaded from GitHub), and its build and target would not fit the free disk; would fit the RAM only for a small guest |
| SP1 (zkVM) | Installed the same way (from GitHub) | Not attempted: same download path |
| Plonky3 | `cargo search p3-uni-stark`: the crates on crates.io are a 0.9.0-rc.2 pre-release | Not chosen: an API in flux |
| **Winterfell** | `cargo search winterfell`: 0.13.1 on crates.io (MIT); its README and `src/lib.rs` example; `winter-air` `options.rs` (security discussion, no ZK option); winter-crypto's `Rp64_256` (Rescue-XLIX, "128-bit security with 40% security margin", eprint 2020/1143); Winterfell's security estimate follows eprint 2021/582 | **Chosen**: a custom AIR, a pure-Rust verifier that compiles to `wasm32-unknown-unknown` with no imports, a few MiB to prove |

Pinned: `stark/rust-toolchain.toml` (Rust 1.97.0, the `wasm32-unknown-unknown` target), `stark/Cargo.lock`, every
crate with `=` versions in `stark/Cargo.toml`, and the WebAssembly file by SHA-256 (`STARK_WASM_SHA256` in
`src/proof/stark.ts`; a file that differs is refused). `npm run stark:wasm` rebuilds it with `--locked` and the paths
remapped; rebuilding the crate from clean here gave the same SHA-256 (not yet checked on a second machine).

## Measured

On the machine above while other agents were running (load average about 19 on 4 vCPUs, so the times vary), Rust
1.97.0 release builds, Node 22.23.5:

| | Measured |
|---|---|
| Prove (`npm run stark:prove`), 10 runs of the fixture | 232 to 3,845 ms, median about 1.0 s; the 20 bits of grinding dominate and vary at random |
| Prover peak memory (VmHWM) | 9 MiB (the budget was 3 GB) |
| Proof | 88,107 to 92,377 bytes (about 120 kB as the JSON file, base64url) |
| Verify, native Rust | 1.6 to 17 ms |
| Verify, WebAssembly in Node | 53 ms the first time, then a median of 16 to 20 ms over 50 runs |
| Verify, WebAssembly in a Worker (workerd 1.20261127.1 through Miniflare 5.20261127.1-beta) | 16 to 50 ms; the forged fixtures refused there too |
| The WebAssembly verifier | 496 kB, no imports |
| Security (Winterfell's estimate) | 128 bits conjectured, 128 proven (list decoding), 78 proven (unique decoding) |

## How to run it

```sh
npm run stark:prove -- stark/fixtures/record-within.json -o proof.json   # Rust; refuses a false statement
npm run stark:verify -- proof.json --tenant t_try_fixture --policy-commitment <hex>
npm run verify-bundle -- bundle-with-stark.json                          # a bundle's optional `stark` part
npm run stark:wasm                                                       # rebuild the verifier, then re-pin its SHA-256
(cd stark && cargo test -j2 && cargo test -j2 --release)                 # the AIR's tests, debug and release
npx vitest run test/stark-proof.test.ts test/stark-policy.test.ts
```

## Tests, refusals first

`stark/src/tests.rs` (debug, where Winterfell checks the trace itself, and `--release`, where it does not and the
verifier alone must refuse): a payee outside the allowlist; an amount over the limit without the tier bit (both with
`WITHIN` 0 and a false `WITHIN` 1); a currency the policy does not name; terms that do not hash to `terms_sha256`; a
proof checked against terms one cent different, another policy commitment, another tenant, version, terms commitment,
tier bit or checkpoint; a flipped proof byte at four places; a byte more or less; a real proof of another tenant
presented as this one's; then both fixtures proven and verified, the commitments re-derived, the masking rows random,
and `plainCents`' edge cases.

`test/stark-proof.test.ts` (committed fixtures, the pinned WebAssembly; no Rust needed): terms one cent different;
another policy commitment and version; a dishonest prover's proof for a payee not in the allowlist
(`stark/fixtures/forged-payee.json`) and for an amount over the limit claiming to be within it (`forged-limit.json`,
made with the `forge` feature in a release build); the CFO-signed proof with its tier bit cleared; tampered bytes;
another tenant; another checkpoint, format, AIR or an extra field; the WebAssembly file against its pin. The bundle:
a forged proof, a salt that does not re-derive the commitment, terms one cent different, and no verifier handed in
(NOT checked, never a pass); then the bundle passes with its own payment's proof. Last, each fixture matches the record
it was made from (hash, tenant, version, checkpoint, tier bit, both commitments re-derived).

`test/stark-policy.test.ts`: a replaced account and a cooling payee stay out of the allowlist; too many currencies or
no policy version are refused; no record for a payment that did not run, whose stored terms changed, that has no
approval or was approved by another method; the commitment row names the commitment and never the opening.

## Limits

- One payment per proof; the allowlist holds at most 65,536 payees; the policy at most 4 currencies.
- Kinds: `invoice_payment` and `supplier_payment` only. A batch, a bank file payment or an MCP firewall call has no proof.
- Not wired into the engine: proofs are made offline from a record (`npm run stark:prove`), the commitment row is
  written by `recordStarkPolicyCommitment` when a caller runs it, and the engine does not attach proofs to bundles. The
  /verify page does not load the WebAssembly verifier, so a bundle's `stark` part is NOT checked there (never a pass);
  `npm run verify-bundle` checks it.
- (a) without SHA-256 in the proof, the other holds, the cooling-off's small amount and formal zero knowledge, as
  above. A next step for (a) would be a zkVM that runs SHA-256 and the canonical parse natively, on a machine where its
  toolchain installs and with a guest small enough for the memory budget.
  [zk-engine.md](zk-engine.md) (4 December) is that step for the guard's decision: a RISC Zero guest computes SHA-256
  over the canonical terms and runs the verified guard core on them, so its public `terms_sha256` is computed inside
  the proof.

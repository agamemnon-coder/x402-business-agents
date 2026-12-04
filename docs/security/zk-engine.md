# Zero knowledge for the guard's decision, binding SHA-256

*4 December 2026. Self-contained: what the zkVM proves, what it hides and what it does not, the toolchain and how it
was installed here, the measured costs, and the limits. Test money only: the fixtures are a test company's terms.*

[stark-proofs.md](stark-proofs.md) names its own gap: the per-payment STARK binds the terms by a Rescue commitment,
and "SHA-256 itself is **not** computed in the proof", so a holder of the proof alone relies on Purser's code to have
read the fields from the terms whose hash is `terms_sha256`. This closes that gap for the guard's decision: a RISC Zero
zkVM runs **the verified guard core** ([verified-core.md](verified-core.md)) and **SHA-256 over the canonical terms**
inside the proof. Its public `terms_sha256` is the hash the guest computed over the very bytes whose fields the guard
read: the hash the CFO's passkey signs.

It is **an additional public attestation, never a control**. No payment waits on a proof and no proof lets money move:
`beginExecution` decides, as before (money-path invariants 1 and 2).

## What is proven

The guest (`verified/zk/methods/guest/src/main.rs`) runs `prove_statement` (`verified/zk/statement/src/lib.rs`) on a
private input and commits its journal.

**Private input (the witness)**, `ZkIn`: the guard core's whole input (the stored canonical terms text, the hash
column, the approval row, the stored signatures as facts, the passkeys table, the approver-key log, the notary
co-signature rows, the payee's cooling-off, the payout ledger, the clock, the policy) and a 32-byte salt.

**Public output (the journal)**, `purser.zk-guard/v1`:

| Field | What it is |
|---|---|
| `terms_sha256` | SHA-256 computed **in the guest** over the stored canonical terms text (RFC 8785, `canonicalTerms`) |
| `policy_commitment` | SHA-256("purser/zk-policy/v1\0" ‖ the JSON of {the policy the guard applied, the passkeys table, the approver-key log, the salt}) |
| `ok`, `verdict`, `may_send` | the verified guard core's decision on that input: `begin` or `resume`, or the refusal's name (`Hash`, `Key`, `Legs`, `Quorum`, `Payee`, …) |

**The statement.** The prover knows an input such that the guard core, run on it, decided `verdict`, where the terms
it read hash to `terms_sha256` and the policy and approvers it applied open `policy_commitment`. The core's decision
includes the CFO's signature over SHA-256("purser/approve/v1" ‖ that same hash) (as a stored-signature fact: below),
the hash column and the approved hash equal to it, the key not revoked, the notary quorum over that hash, the payee's
cooling-off, the bill's other payouts, expiry and the time gates. What those checks are, in full, and which of them
Kani proved: [verified-core.md](verified-core.md).

**The guest is pinned by its image id** (`ZK_GUARD_IMAGE_ID` in `src/verified/zkGuard.ts`): a receipt of any other
program, or of this one changed by a byte, does not verify under it.

## What it closes, and what it does not

- **Closed: (a) of stark-proofs.md.** The hash is computed inside; there is no commitment beside it to trust. A verifier
  who holds only the receipt and a terms hash (from a bundle, an audit row, the CFO's own record) knows the guard ran on
  terms with exactly that hash.
- **The signatures are facts, not verified inside.** ES256 and ML-DSA verification are not in the guest: the input
  says which stored signature verifies over which message, as the core's input does. A dishonest prover could claim a
  signature fact that is false. The proof then shows "the guard would pass **if** these signatures verify", and the
  CFO's passkey assertion over `terms_sha256` must still be checked against it, as a proof bundle does for the STARK's
  `cfo_signed` bit. Verifying P-256 (and ML-DSA) inside the guest is the next step (RISC Zero has accelerated P-256 in
  its patched crates, which are distributed from GitHub repositories this machine cannot reach).
- **The same for the ledger, the clock and the key log.** They are the witness; the proof shows the decision on them,
  not that they are the company's real ledger. The policy and approvers are pinned by the commitment, which the company
  publishes (as `recordStarkPolicyCommitment` does for the STARK's).
- **Zero knowledge.** RISC Zero's receipts are zero-knowledge for the witness (the private input never leaves the
  prover; the journal is what is public). The journal reveals the terms hash, the policy commitment and the verdict.
  The salt hides the policy behind its commitment.

## Toolchain: tried in the order asked

Checked on this machine (4 vCPU, 15 GiB RAM shared with other sessions, load average 14 to 35, 6 to 8 GB of free disk):

| zkVM | What was tried | Result |
|---|---|---|
| **RISC Zero** | `cargo install --locked cargo-risczero` from crates.io (3.1.0): it downloads and builds; stopped at its one-hour limit while still compiling the C++ prover kernels (`risc0-sys`, `risc0-circuit-*-sys`) on the loaded machine. `cargo install --locked rzup` (0.6.0) installs; `rzup install rust 1.88.0` fails on `https://api.github.com/repos/risc0/rust/releases/tags/r0.1.88.0`: api.github.com answers **403** through this proxy (and rzup's rustls rejects the proxy's CA). The release assets themselves are reachable: `github.com/<owner>/<repo>/releases/download/…` redirects (302) to `release-assets.githubusercontent.com`, which serves them. So the two assets rzup would have fetched were downloaded from those URLs and placed where rzup puts them: `risc0/rust` `r0.1.88.0` `rust-toolchain-x86_64-unknown-linux-gnu.tar.gz` (SHA-256 `222651797ba58f0bafd959191a48d23b35b3266d9e082fc49fb4d84733064fce`) in `~/.risc0/toolchains/v1.88.0-rust-x86_64-unknown-linux-gnu`, and `risc0/risc0` `v3.1.0` `cargo-risczero-x86_64-unknown-linux-gnu.tgz` (SHA-256 `415ca205d4408f5d768b9e4d623f2aac6b869329a6cf965f0c57a88a6dbb5871`, holding `r0vm` 3.1.0) in `~/.risc0/extensions/`. GitHub publishes no checksum this proxy lets us read (the API is blocked), so these hashes are as computed on download, not checked against a published one | **Used**: the guest builds with `risc0-build` 3.0.7, the host with `risc0-zkvm` 3.1.0 (client), proving by `r0vm` |
| SP1 | Not tried: RISC Zero worked. `sp1-sdk` 6.10.0 is on crates.io; its guest toolchain is a GitHub release asset too | |
| Jolt, Nexus | Not tried: RISC Zero worked. Jolt is not on crates.io under that name (`jolt_core` there is an unrelated JavaScript runtime); Nexus's zkVM is not on crates.io (`nexus-sdk` there is another project's SDK) | |

The guest's crates resolve to versions that support Rust 1.88 (the RISC Zero toolchain): `resolver = "3"` with
`rust-version = "1.88"` in the guest, and its `Cargo.lock` committed; without it, `ruint` 1.21 and `enum-ordinalize`
4.4 (Rust 1.89 and 1.90) were picked and the build failed.

## Measured

From [`verified/zk/zk-record.json`](../../verified/zk/zk-record.json), written by `verified/zk/record.sh` from the
runs themselves (RISC Zero 3.1.0, `r0vm` 3.1.0's CPU prover, no GPU; 4 vCPU shared with other sessions, load average
5 to 35 during the runs, so the times are this machine's, not RISC Zero's):

| | Measured |
|---|---|
| Guest cycles (user), the signed payment | **460,757** (the refusals: 441,368 to 468,281); executing them takes 61 to 71 ms |
| Proof (composite), segments of 2^16 cycles | 22 segments, 1,392,640 cycles with paging and padding; **1,852 s** to prove (31 minutes) |
| Prover peak memory (`r0vm`, sampled) | **629 MB** proving; **1.5 GB** compressing. Both within the 3 GB budget |
| Compression to one succinct receipt (recursion) | **1,732 s** (29 minutes) |
| Receipt | composite **4,843,460 bytes**; succinct **223,714 bytes** (the committed fixture) |
| Verify, native Rust | composite 346 ms; succinct **17 ms** |
| Verify, WebAssembly in Node (succinct) | 99 ms the first time, then a median of **89 ms** over 19 runs |
| Verify, WebAssembly in a Worker (local workerd through Miniflare 5.20261127.1-beta, succinct) | **verifies; a flipped receipt refused**; 39 to 82 ms as the Worker reported them |
| The WebAssembly verifier | **1,218,653 bytes**, no imports |

So **the verifier runs in Workers**: RISC Zero's receipt verification compiles to `wasm32-unknown-unknown` with no
imports, and a succinct receipt verifies in local workerd in tens of milliseconds, within a paid Worker's CPU limit.
(The composite receipt also verifies in WebAssembly, in about 1.8 s in Node: too slow for a free plan's 10 ms.)

Segments of 2^18 cycles were tried first: `r0vm` was killed by this session's memory cgroup at about 2.4 GB RSS (the
kernel's OOM log), when other sessions held most of the machine's memory. Segments of 2^16 bound the prover to a few
hundred megabytes at the cost of more segments; a dedicated machine with several cores would prove this guest in
minutes, and RISC Zero's accelerated SHA-256 (its patched `sha2`, distributed from GitHub repositories this proxy
blocks) would cut the cycles the hashes take.

**The image id is this build's.** A guest built outside RISC Zero's Docker build is not reproducible across machines
(paths and toolchain enter the ELF): `ZK_GUARD_IMAGE_ID` pins the guest built here, from `verified/zk/methods/guest`
with its committed `Cargo.lock` and the toolchain above. A reproducible image id needs `risc0-build`'s Docker build,
which we did not run.

## How to run it

```sh
npx tsx scripts/zk-fixtures.ts                        # the inputs: signed, and the refusals
(cd verified/zk/statement && cargo test -j2)          # the statement natively: refusals first
(cd verified/zk/host && RISC0_BUILD_LOCKED=1 cargo build -j2 --release)   # needs the RISC Zero toolchain (above)
bash verified/zk/prove.sh verified/zk/fixtures/signed.input.json receipt.bin --po2 16
verified/zk/host/target/release/purser-zk verify receipt.bin
bash verified/zk/record.sh prove-output.json          # journals and zk-record.json
npx vitest run test/zk-guard.test.ts                  # the committed receipt, the pinned WebAssembly verifier
```

## Tests, refusals first

`verified/zk/statement/tests/statement.rs` (native): a cent changed proves a refusal (`Hash`) about **other** terms
(the guest hashes the edited text), and the journal check refuses it; a wrong policy (a looser quorum, another
approver, another salt) gives another commitment, refused against the published one; a revoked key proves `Key`; a
malformed input proves nothing ok; then the signed payment passes, deterministically.

`test/zk-guard.test.ts` (in the normal suite; no Rust): the WebAssembly verifier against its pin and with no imports;
a receipt with a byte flipped at four places, cut short or empty; the right receipt under another image id; a valid
receipt checked against terms one cent different and against another policy commitment; receipts whose guard refused
(they prove the refusal, never a pass); then the committed receipt verifies, its `terms_sha256` is `termsHash` of the
fixture's terms, and every recorded journal is exactly what the guard core decides on the same input outside the zkVM.

## Limits

- One payment per proof; the guard core's own limits (what it does not port: [verified-core.md](verified-core.md)).
- Signatures, ledger, clock and key log are facts in the witness, not verified inside (above).
- Not wired into the engine or the proof bundle: proofs are made offline from an input file.
- The verifier is RISC Zero's (risc0-zkvm 3.1.0, not audited by us); its soundness is RISC Zero's STARK and FRI
  parameters for composite receipts. No Groth16 wrapping (it needs a trusted setup and a Docker or x86 prover we did
  not run).

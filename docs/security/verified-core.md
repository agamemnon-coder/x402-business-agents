# A verified core of the execution guard's decision

*4 December 2026. Self-contained: what was ported, what is proven and how, what the proofs assume and leave out,
the three-way differential test, the tools tried, and one finding the proofs made in the TypeScript. Test money only.*

The execution guard decides, before any transfer, whether a payment may begin: `beginExecution`
(`src/policy/approvals.ts`), with the checks of `hashFirst` (`src/policy/hashFirst.ts`) and
`approvalSignatureRefusal` (`src/policy/signedApproval.ts`). Its decision is now also written as a small `no_std`
Rust crate, [`verified/guard-core/`](../../verified/guard-core/), and five properties of it are proven with **Kani**,
a bounded model checker for Rust, for every input within the stated bounds. A differential test holds it to the TLA+
model's verdicts ([formal-model.md](../evidence/formal-model.md)) and to the TypeScript guard.

It is **a second implementation, not the money path**. `beginExecution` decides, as before; the core runs in the
tests and inside the zkVM guest ([zk-engine.md](zk-engine.md)).

## What the core is

`decide(input, terms_text, loosens) -> Result<Go, Refusal>` (`verified/guard-core/src/lib.rs`), about 700 lines (and 300 for the terms reader), no
allocation, no I/O, `#![forbid(unsafe_code)]`:

- **It hashes the terms itself.** `terms_text` is the stored canonical terms; the core computes their SHA-256, reads
  their facts from that same text (`src/terms.rs`: the schema, the kind, `plainCents`, `ISO_UTC`, no JSON number,
  `two_people`, by the TypeScript's rules), and derives the approval challenge
  SHA-256("purser/approve/v1" || the 32 bytes of the hash) (`src/lib/challengeDomain.ts`).
- **Signatures are facts.** ES256 and ML-DSA verification stays with the caller; a `StoredSig` says "this stored
  signature by this key verifies over this 32-byte message". The core decides which message each must be over. This is
  the TLA+ model's view (`formal/ApprovalGuard.tla`: "signatures are facts, not bits").
- **The checks, in `beginExecution`'s order**: expiry (the earlier of the signed expiry and the column, on the later of
  the clock and the verified floor); secure time (`time.secure_required`); the audit chain; the signed checkpoint; the
  cancel window (on the earlier of the clock and the verified ceiling); the status (APPROVED or FAILED, or a restart's
  resume of EXECUTING); an approval on record; the hash (stored terms = hash column = approved hash); the signature
  (a sealed passkey, ACTIVE while the payment has not begun, active in a consistent approver-key log, of a type the
  tenant allows, every leg its type needs over exactly the challenge, as many people as the approval names or four
  eyes needs; or a code approval within the limit to pay alone; or a typed prefix while no passkey was ever enrolled:
  the TypeScript refuses it always since 22 December, `src/policy/typedApproval.ts`, and the core does not yet);
  the notary quorum; the new-payee cooling-off; another live payout for the same bill. A payment whose payout may be
  out keeps the signatures it began on but `may_send` is false (`signerStopped`): it may adopt that payout, never send.

**Not ported** (the TypeScript checks them; the core neither checks nor claims them): the canary, the hub gate, the
payee check of v2 terms, the second channel, the measured engine, the AP2 mandate chain, the browser-confirmed (SPC)
rule, the high-risk security key, batches and `owners_execute` (refused as `NotPorted`), and `loosens()` (the caller
states whether a policy change loosens). Where the core differs on purpose it is stricter, except on a typed prefix, which
it still counts with no passkey row at all and the TypeScript never does (22 December); at most two keys of one approval are read; a payee with no record is refused here, where
the TypeScript refuses it in the executor's precondition (`src/executors/invoicePayment.ts`, "no longer the active
account").

## What is proven (Kani)

Each harness (`verified/guard-core/src/proofs.rs`) states one property of `decide_facts` for **every** input within
the bounds: every status, kind, approval method, hash, time, policy, key row, log entry, stored signature,
co-signature and ledger row that Kani's `kani::any()` can produce. Kani compiles the Rust to CBMC's input and checks
it symbolically. It is not a set of sampled tests. Unwinding assertions are on, so a loop the bound cuts short fails
the proof rather than passing it.

| # | Property (harness) | Statement |
|---|---|---|
| 1 | never Ok when the signed hash differs from SHA-256 of the terms (`ok_only_when_the_signed_hash_is_the_terms_hash`) | Ok ⇒ an approval on record with decision APPROVED, and the SHA-256 the core computed over the stored terms equals the hash column and the approved hash |
| 2 | never Ok without the CFO's signature above the limit (`begin_needs_the_cfo_signature_above_the_limit`) | Begin ⇒ (passkey) a key the approval names, sealed, with a stored ES256 signature over exactly the challenge of these terms; or (code) a kind paid alone, no `two_people`, its record over these terms, a signed limit, the amount in the limit's currency and at most the limit; or (typed) no passkey row at all |
| 3 | never Ok for a revoked key (`never_ok_for_a_revoked_key`) | every key of a passkey approval revoked (row not ACTIVE, or a revocation in the key log) ⇒ never Ok from APPROVED, and never `may_send`; and `may_send` ⇒ a key of the approval, not revoked, sealed, signed exactly these terms |
| 4 | never Ok twice for one bill (`never_ok_twice_for_one_bill`) | after a Begin, with its payout row SUBMITTING on the ledger (invariant 3): the same proposal, now EXECUTING, never begins again (only a restart's resume, which never sends anew without its keys); and **any** other proposal for the same bill or under the same request id, whatever its own rows say, is refused |
| 5 | a policy change is never refused by the time or notary gates (`a_stop_is_never_refused_by_time_or_notary`) | a `policy_change` that only tightens is never refused by secure time, the cancel window, the notary quorum, the payee cooling-off, the checkpoint, the audit chain or the bill check (it still needs its signature, its hash, its status and its signed expiry) |
| + | `only_runnable_statuses_go`, `expired_never_begins` | Begin only from APPROVED or FAILED, Resume only for an EXECUTING proposal a restart resumes; never Begin at or after either expiry, on the clock or the verified floor |

**The bounds.** Two of each kind of row: signatures, log entries, co-signatures, ledger rows (fixed-length arrays of
arbitrary rows: a case with fewer rows equals one whose extra rows are irrelevant, such as a signature by a key the
approval does not name or a cancelled payout row), passkey rows and the approval's keys of length 0 to 2, one cooled
key, notary tiers 0 to 2. Hashes are arbitrary 32-byte values; times arbitrary 64-bit integers. The challenge is an
arbitrary 32-byte value too, so the proofs hold whatever hash function computes it; the core's own `decide` passes
SHA-256 (`approval_challenge`), and a test holds that to the TypeScript's tag and byte order.

### Each proof fails without its control

A cargo feature removes exactly one control (`mut_*` in `verified/guard-core/Cargo.toml`); with it, Kani must report
the property violated. `bash verified/guard-core/kani.sh` runs the five and writes whether each was caught.

| Feature | Control removed | Harness that must fail |
|---|---|---|
| `mut_no_hash` | the hash triple | 1 |
| `mut_no_signature` | the signature check | 2 |
| `mut_no_revocation` | ACTIVE and the log's revocation | 3 |
| `mut_no_bill` | another payout for the same bill | 4 |
| `mut_no_policy_exempt` | the exemption of a tightening policy change from secure time (the TypeScript before this change) | 5 |

### Measured

From [`verified/guard-core/kani-record.json`](../../verified/guard-core/kani-record.json), written by `kani.sh` (Kani 0.68.0, CBMC with CaDiCaL; 4 vCPU shared with other sessions, load average 17 to 35):

| # | Harness | Result | Checks | Time | CBMC peak RSS |
|---|---|---|---|---|---|
| 1 | `ok_only_when_the_signed_hash_is_the_terms_hash` | verified | 0 failed of 2533 | 209 s | 1.1 GB |
| 2 | `begin_needs_the_cfo_signature_above_the_limit` | verified | 0 failed of 2649 | 258 s | 1.5 GB |
| 3 | `never_ok_for_a_revoked_key` | verified | 0 failed of 2738 | 222 s | 2.4 GB |
| 4 | `never_ok_twice_for_one_bill` | verified | 0 failed of 2580 | 251 s | 2.8 GB |
| 5 | `a_stop_is_never_refused_by_time_or_notary` | verified | 0 failed of 2618 | 170 s | 0.9 GB |
| + | `only_runnable_statuses_go` | verified | 0 failed of 2525 | 219 s | 0.9 GB |
| + | `expired_never_begins` | verified | 0 failed of 2536 | 210 s | 0.9 GB |

| Mutation | Harness | Result | Time |
|---|---|---|---|
| `mut_no_hash` | 1 | **caught**: the harness's own assertion fails | 170 s |
| `mut_no_signature` | 2 | **caught**: the harness's own assertion fails | 134 s |
| `mut_no_revocation` | 3 | **caught**: the harness's own assertion fails | 252 s |
| `mut_no_bill` | 4 | **caught**: the harness's own assertion fails | 298 s |
| `mut_no_policy_exempt` | 5 | **caught**: the harness's own assertion fails | 110 s |

Every check Kani generates counts: the property assertions, and the arithmetic overflow, bounds, unwinding and pointer checks of the code and the harness. A harness was run more than once when the shared machine's memory ran out under it (CBMC killed by the session's cgroup, not refuted); the record keeps the last complete run of each.

## The Purser Key's core, bounded proofs (P19-017)

Since 26 December Kani also runs over the code that decides to sign inside the
[Purser Key](../../hardware/purser-key/firmware/README.md): the same Rust that goes into the firmware, not a model of it
(`hardware/purser-key/firmware/purser-key-core/src/proofs/`). Five harnesses:

| Harness | What it holds, and for which inputs |
| --- | --- |
| `no_signature_without_the_button` | A confirmation exists exactly when the panel showed this request, the person was verified and pressed, and the screen was up long enough; what may be signed is what was drawn. Every hash, every action |
| `only_the_challenge_of_the_drawn_hash` | A text is taken for the challenge exactly when it is the one of the hash made from what is drawn, never for another hash. Every pair of hashes, every text of up to 44 bytes |
| `the_counter_never_goes_back` | Each value given is above every one before it, and written before it is used. Every state, five uses in a row, a power cut at any write |
| `the_pin_limit_holds` | A try is written off before the PIN is compared; only the right PIN gives tries back. Every state, every PIN, a power cut at any write |
| `a_length_never_reads_past_the_end` | The head of an item and as many bytes as it says are read within the input, or refused. Any place in every input of up to 12 bytes, every length up to 2^64 |

Six planted faults, each one control taken away under Kani only, make their proof fail. `bash
hardware/purser-key/firmware/kani.sh` runs both and writes
[`kani-record.json`](../../hardware/purser-key/firmware/kani-record.json); `test/purser-key-proofs.test.ts` holds the
record to the source it was made from, so a change of the core asks for a new run.

Outside these proofs: the two readers as a whole (they call themselves for what is in a list, and the proof needed more
memory than this machine has). Every input of up to 3 bytes is tried on both instead (`every_short_input`, in the core's own
tests), which is a test, not a proof. Also outside: the signature algorithms, the panel, the chip, its storage and the
bootloader. Nothing here ran on a chip.

## A finding: the emergency stop was held by the secure-time gate

Property 5 failed on a faithful port of `beginExecution` as it stood: with `time.secure_required` on and no fresh
Roughtime quorum, **a policy change that only tightens, the emergency stop included, was refused** ("nothing begins
until one is measured"). The audit-chain gate and the checkpoint gate already let such a change through in an
incident ("a policy change … moves no money and must still work in an incident"); the secure-time gate, added later,
did not. So a CFO whose Roughtime servers were unreachable could not stop payments or pause an agent until a quorum
answered (payments themselves stayed refused, fail closed).

Fixed in `beginExecution` (`src/policy/approvals.ts`). The money-path review found the same gap (its B1) and its fix is
the one the code keeps, `secureTimeExempt`: a `policy_change` with at least one change, none of which loosens anything
(`loosens`, an unreadable change loosens), is not held by the secure-time gate; nor is one whose only loosening is
switching secure time off, approved with the CFO's passkey (so the CFO can leave a dead Roughtime quorum). Its expiry,
its hash and the CFO's signature over it are checked as before. Tests, refusals first (`test/secure-clock.test.ts`): a
stop bundled with another loosening change is still refused without a quorum, as is switching secure time off without a
passkey; the stop alone runs; an unsigned stop does not. The mutation `mut_no_policy_exempt` is the code as it was,
and Kani's counterexample for it is that case.

**Where the core and the kept rule differ (integration, 4 December 2026).** The core's exemption is
`kind == PolicyChange && !loosens` (`exempt_from_secure_time`, `verified/guard-core/src/lib.rs`), with `loosens` the
caller's input, and it uses the same input for the checkpoint gate. The TypeScript rule adds one exemption the core
does not model: the passkey-approved switch-off of secure time alone, which the checkpoint gate still treats as a
loosening. The core is therefore stricter there (it refuses that change without a quorum), never weaker; matching it
needs a second input to the core and a rebuilt, re-proven WASM, which is not done in this merge.

**Why they stay different (B1 follow-up, 4 December 2026).** Either direction was open; neither is taken, on purpose:

- *The TypeScript is not tightened to the core.* Refusing the passkey switch-off without a quorum would lock a CFO
  whose Roughtime servers are unreachable into secure time for good: every payment refused, and the one change that
  ends it refused too. That is a legitimate flow, the reason the exemption exists, and it is tested
  (`test/secure-clock.test.ts`, "with no quorum, switching secure time off runs on the CFO's passkey"; and its
  refusals: bundled with another loosening, or on a code approval, it waits for a quorum).
- *The core is not loosened to the TypeScript.* It would need a second input (the approval method, and that the only
  loosening is `time.secure_required` on to off), a new exemption in `decide_facts`, re-run Kani harnesses, a rebuilt
  and re-pinned WASM (`GUARD_CORE_WASM_SHA256`) and, since the zkVM guest compiles this crate, a new guest image id
  (`ZK_GUARD_IMAGE_ID`) and receipts. The zkVM toolchain is not on the machine this was decided on, and a core that is
  stricter than the money path can only refuse more, never pay more.

So the one difference is pinned by tests on both sides: the core refuses the switch-off without a quorum
(`b1_the_core_refuses_switching_secure_time_off_without_a_quorum`, `verified/guard-core/tests/decide.rs`, and through
the pinned WASM in `test/verified-guard-core.test.ts`), runs it with a fresh quorum, and runs a change that only
tightens without one, as the TypeScript does.

## The differential test: model, TypeScript and core

`test/verified-guard-core.test.ts` (in the normal suite; no Rust needed: the core runs as
`verified/guard-wasm/purser_guard_core.wasm`, pinned by SHA-256 in `src/verified/guardCore.ts`, no imports):

- **All 376 conformance vectors** (`formal/vectors/approval-guard.json`: base 72, hybrid 16, keylog 24, notary 256,
  payee 8) through the core: each vector's view becomes the core's input (the stored terms canonicalised by
  `canonicalTerms`, real SHA-256 and challenges, the log, the co-signature rows, the payee's state; every check the
  model does not have set to pass), and the core's verdict and first refusal must be TLC's. **376 of 376 agree.**
- **The 72 base vectors through all three**: TLC's verdict, `hashFirst` and `beginExecution` on a ledger built to the
  vector (`test/support/formalWorld.ts`, shared with `test/formal-approval-conformance.test.ts`), and the core.
  **72 of 72 agree** (2 pass, 70 refuse).
- The core hashes canonical terms exactly as `termsHash` does.
- Refusals first, through the core: a cent changed (the terms, then also the hash column, then also the approval
  row), a wrong policy (a code approval in another currency, over the limit or on an unsigned limit; a quorum missing
  or a notary policy that does not stand), a revoked key (in the table or in the log) and an unsealed one, a second
  payout for the bill, a proposal already begun, malformed input (decides nothing), and the module itself tampered.

**Not three-way yet: the hybrid, keylog, notary and payee groups (304 vectors).** Their TypeScript code is on this
branch, but `test/formal-approval-conformance.test.ts` has no ledger builder for them; its tripwire fails on
`pq-integration` for that reason (it failed before this change too). Those vectors are checked model-to-core only.

## The tools, in the order the brief asked

| Tool | What happened here | Used? |
|---|---|---|
| **Kani** 0.68.0 | `cargo install --locked kani-verifier` from crates.io, then `cargo kani setup`, which downloaded the release bundle from `github.com/model-checking/kani/releases/download/…` (GitHub's release-asset path is open through this proxy; its repository pages and `api.github.com` answer 403) and the pinned nightly `nightly-2026-08-21` from static.rust-lang.org | **Yes** |
| Creusot, Prusti | Not tried: Kani worked | |
| hax to F* | Not tried: Kani worked | |

Kani's first runs were stopped by the machine's memory: CBMC reached 10 GB and the session's cgroup killed it. Two
causes, both fixed in the harnesses: a 32-byte `==` compiles to a byte loop (`memcmp`) that needs 33 unwindings,
now `eq32`, four 64-bit words; and symbolic slice lengths, now fixed-length arrays of arbitrary rows. Each run is
capped at 6 GB of virtual memory by `kani.sh`.

## How to run it

```sh
npm run guard-core:test                 # cargo test: the core's and the zk statement's tests
npm run guard-core:kani                 # every harness and mutation; writes verified/guard-core/kani-record.json
bash verified/guard-core/kani.sh never_ok_for_a_revoked_key   # one harness
npm run guard-core:wasm                 # rebuild the WebAssembly, then re-pin GUARD_CORE_WASM_SHA256
npx vitest run test/verified-guard-core.test.ts test/formal-approval-conformance.test.ts test/secure-clock.test.ts
```

**Rebuilding it (X-PLAN-055, 26 December 2026).** The committed file is what `npm run guard-core:wasm` builds from this
source, whatever machine builds it: SHA-256 `23492666612b5414ad9e3765e810d650b809c33be7a47a206a17ca195d1ba69a`. Built
twice from two folders, with two Cargo homes, one of them with a personal configuration that asks for other flags: the
same file. What made earlier builds differ: Cargo names a crate outside the package it builds by its absolute path, and
that name decides the order of the functions. The script now copies the three crates into one folder, where every name is
relative, remaps the registry's and the Rust library's paths, and sets the profile and the linker itself. The lock file
was brought in line with `verified/guard-core/Cargo.toml` (sha2 0.11.3), so the file is built with the SHA-256 crate the
core names. `binary-artifacts.yml` builds it again on GitHub's machine on every change to it and every week, and fails on
one different byte.

## What this does not prove

- **The TypeScript.** Kani proves the Rust core. The TypeScript guard is tied to it by the differential test on the
  72 base vectors and by the refusal tests, not by proof.
- **Beyond the bounds.** Two rows of each kind; an attack that needs three signatures, log entries or payout rows at
  once is not excluded by these runs (the TLA+ model has its own bounds).
- **Cryptography.** Signature verification is the caller's (facts in, as in the model); SHA-256 is assumed
  collision-resistant (the proofs hold for any challenge function, and property 1 compares the core's own hash).
- **The terms reader** (`src/terms.rs`) is tested, not model-checked: the proofs take its facts as arbitrary.
- **What is not ported** (above).

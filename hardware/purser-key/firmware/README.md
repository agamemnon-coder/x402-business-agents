# Purser Key firmware

The Purser Key's firmware, and an emulator that runs it on a computer. What it does, what it proves and what only
hardware can give: [docs/security/purser-key.md](../../../docs/security/purser-key.md). Software only: nothing here ran
on a board. Test money only.

| Crate | `no_std` | What it is |
|---|---|---|
| [purser-key-core](purser-key-core/src/lib.rs) | yes, no allocator, no floating point | The decision to sign, the screen, the bytes signed |
| [purser-key-app](purser-key-app/src/lib.rs) | yes | The authenticator as a Trussed app, the Purser ML-DSA extension and its backend |
| [purser-key-emulator](purser-key-emulator/src/lib.rs) | no | The app on Trussed's service on a computer; PNG screens; framed stdio |
| [p256-host](p256-host/src/lib.rs) | yes | P-256 for the emulator: the calls Trussed makes to `p256-cortex-m4`, on RustCrypto's `p256` 0.14 (RUSTSEC-2026-0387) |
| [size-probe](size-probe/src/main.rs) | yes | Not firmware: a Cortex-M33 binary linked only to measure the core's flash size |
| [stack-probe](stack-probe/src/main.rs) | yes | Not firmware: the core's jobs on an emulated Cortex-M33 (QEMU), peak stack by painting |
| [targets/solo2](targets/solo2/README.md) | yes | The Purser app in the SoloKeys Solo 2 firmware (a Hacker key): patch, build script, flash steps, checklist |

```sh
# On a shared machine, wait for 4 GB free (free -g) before building, and build with two jobs.
cargo test -j2 --workspace                                        # core, app and emulator tests, screen snapshots
cargo clippy -j2 --workspace --all-targets
bash kani.sh                                                      # the bounded proofs of the core and their planted faults; writes kani-record.json
cargo check -j2 -p purser-key-core --features ml-dsa,ml-dsa-87 --target thumbv8m.main-none-eabihf   # Cortex-M33
cargo check -j2 -p purser-key-core --features ml-dsa,ml-dsa-87 --target thumbv7em-none-eabihf       # Cortex-M4F
cargo check -j2 -p purser-key-app --target thumbv8m.main-none-eabihf                       # the app, without the backend
PURSER_KEY_UPDATE_SNAPSHOTS=1 cargo test -j2 -p purser-key-emulator --test emulator display_snapshots   # after a screen change, once looked at

# The emulator
cargo build -j2 --release -p purser-key-emulator
target/release/purser-key-emulator render --terms ../renders/emulator/sample-terms.json --out /tmp/screen.png --scale 3
target/release/purser-key-emulator serve --rp-id purser.localhost --origin https://purser.localhost   # framed stdio; see src/main.rs

# Measure (measurements.json)
target/release/purser-key-emulator ram-report                     # stack and heap of ML-DSA signing and of check + render
(cd size-probe && cargo build -j2 --release --target thumbv8m.main-none-eabihf \
  && node sections.mjs target/thumbv8m.main-none-eabihf/release/purser-key-size-probe)
(cd stack-probe && cargo run -j2 --release \
  && cargo run -j2 --release --config 'profile.release.package.libcrux-ml-dsa.opt-level=3')   # qemu-system-arm
targets/solo2/build.sh && python3 targets/solo2/stack-budget.py targets/solo2/build/solo2/target/thumbv8m.main-none-eabi/release/runner

# Cross-check the ML-DSA-87 leg against Purser's own verifier (@noble/post-quantum, after npm ci at the root):
PURSER_KEY_VECTOR_OUT=/tmp/v.json cargo test -j2 -p purser-key-core --features ml-dsa,ml-dsa-87 mldsa
cd ../../.. && node hardware/purser-key/firmware/cross-check.mjs /tmp/v.json
```

The host side of the bound legs, the counters and the attestation is `src/passkey/purserKeyPair.ts`, tested by
`npx vitest run test/purser-key-binding.test.ts` against a recorded output of this firmware
(`purser-key-emulator/tests/vectors/paired-approval.json`; `PURSER_KEY_UPDATE_VECTORS=1 cargo test -p
purser-key-emulator --test emulator the_two_legs` rewrites it, and the Rust test checks the committed one).

From the repository root: `npm run purser-key:emulate` (enrol, bind and approve a fictional payment against Purser's
own code; `-- --interactive` makes you the finger) and `npx vitest run test/purser-key-emulator.test.ts`.

All of the above ran on 4 December 2026 with Rust 1.97.0 and passed; the cross-check printed
`{"noble_verifies":true,"noble_refuses_changed_message":true}`. Dependencies are pinned exactly in `Cargo.toml` and
locked in `Cargo.lock`; Trussed 0.2.1 with only the P-256, SHA-256 and TRNG mechanisms.

| Module | What it decides | Tests of the refusal |
|---|---|---|
| core `jcs` | The terms are RFC 8785 canonical JSON (the bytes shown are the bytes hashed) | Whitespace, order, duplicates, numbers, non-canonical escapes, non-ASCII names, depth, trailing bytes |
| core `sanitize` | Untrusted text: control, bidi and invisible characters refused; lookalikes drawn inverted and counted; long text cut with a visible `+N` | Every bidi control, C0 and C1 controls, zero-width and tag characters; Cyrillic and full-width lookalikes; cuts |
| core `display` | What the screen says; IBAN mod-97, integer cents, unknown kinds and members refused | Bad IBANs, malformed amounts, lower-case currency, unsafe payee |
| core `render` | The screen for the 250 × 122 e-paper and the 240 × 135 TFT, from one layout | Ink where it belongs on both targets; snapshots |
| core `approval` | The challenge is SHA-256("purser/approve/v1" ‖ the hash of the shown terms, or of the binding of its own two keys); origin, RP, type, cross-origin; a confirmation only after the screen | One cent changed, other terms, the raw hash, a bidi payee, wrong RP, `webauthn.create`, foreign origin, cross-origin, duplicate member, unknown member, not drawn, not verified, no press, a press too soon, another leg's binding |
| core `approval::pair_sha256` | Both legs of one approval carry, in their signed authenticator data (`purser-pair`), the hash of the client data, both credential ids and both counters: neither leg pairs with any other (#378) | `the_pair_hash_names_both_legs_and_nothing_else` (swapped roles, another counter, other client data, another id); emulator `the_two_legs_of_an_approval_are_bound_to_each_other` |
| core `counter`, `pin`; app `state::Counter` | One counter per credential, stored before it is used, never repeats; a credential from firmware with one device-wide counter continues above it; a PIN try is spent before the compare | An unwritable counter signs nothing; exhausted, it stops; eight wrong PINs block; emulator `each_credential_has_its_own_counter_and_none_goes_back` (power cycle, earlier firmware's counter) |
| app attestation | "none" by default; `packed` self attestation for ES256 when the host asks first (#322; [docs/03-protocol.md](../docs/03-protocol.md) section 2.3) | `attests_itself_only_when_asked_and_only_for_es256` (never ML-DSA, "none" first wins, unknown formats skipped) |
| core `cbor`, `webauthn` | CTAP2's CBOR; authenticatorData, COSE EC2 and AKP | Non-shortest forms, floats, tags, indefinite lengths, duplicate keys, trailing bytes |
| core `mldsa` (features `ml-dsa`, `ml-dsa-87`) | ML-DSA-65 (and -87 with its feature) over the message, empty context, expanded key wiped; `sign_with` signs with the expanded keys in a static scratch | One bit changed; a non-empty context does not verify as RFC 9964's; the low-stack path from a dirty buffer; -87 refused without its feature |
| app `Config::algorithms` | The algorithms a board makes keys for (the Solo 2: ES256 and ML-DSA-65) | `a_board_without_ml_dsa_87_neither_offers_nor_makes_it` |
| app `authenticator` | CTAP commands, the PIN token (one use), approval credentials never sign blind, both legs in one press | In `purser-key-emulator/tests/emulator.rs`: see the table in docs/security/purser-key.md |
| app `backend` | ML-DSA seeds stay in the Trussed keystore; every signature verified before it leaves | Through the emulator tests |

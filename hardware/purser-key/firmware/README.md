# Purser Key firmware: what exists

`purser-key-core` is the part of the firmware that decides whether to sign, in `no_std` Rust with no hardware in it
(no USB, BLE, NFC, display driver or secure element). A skeleton: see [../docs/04-dev-kit.md](../docs/04-dev-kit.md)
for the stages that follow.

```sh
cd hardware/purser-key/firmware/purser-key-core
cargo test --features ml-dsa                                              # 14 tests + 1 compile-fail doctest
rustup target add thumbv8m.main-none-eabihf thumbv7em-none-eabihf
cargo check --features ml-dsa --target thumbv8m.main-none-eabihf         # Cortex-M33 (nRF54L, STM32U5)
cargo check --features ml-dsa --target thumbv7em-none-eabihf             # Cortex-M4F (nRF52840)
cargo clippy --all-targets --features ml-dsa

# Cross-check the ML-DSA-87 leg against Purser's own verifier (@noble/post-quantum, after npm ci at the root):
PURSER_KEY_VECTOR_OUT=/tmp/v.json cargo test --features ml-dsa
cd ../../../.. && node hardware/purser-key/firmware/cross-check.mjs /tmp/v.json
```

All of the above ran on 4 December 2026 with Rust 1.97.0 and passed; the cross-check printed
`{"noble_verifies":true,"noble_refuses_changed_message":true}`. Dependencies are pinned exactly in `Cargo.toml` and
locked in `Cargo.lock`.

| Module | What it decides | Tests of the refusal |
|---|---|---|
| `jcs` | The terms are RFC 8785 canonical JSON (the bytes shown are the bytes hashed) | Whitespace, order, duplicates, numbers, non-canonical escapes, non-ASCII names, depth, trailing bytes |
| `display` | What the screen says; IBAN mod-97, integer cents, unknown kinds and members refused | Bad IBANs, malformed amounts, lower-case currency |
| `approval` | The challenge matches the shown terms; origin, RP, type, cross-origin; a confirmation only after the screen; one signature per leg | One cent changed after the screen, wrong RP, `webauthn.create`, foreign origin, cross-origin, duplicate member, non-canonical terms, unknown member, not drawn, no fingerprint, no press, a press too soon |
| `pin` | The try is spent before the PIN is compared; 8 tries | Eight wrong tries block (even the right PIN after); a power cut after the compare still costs the try; an unwritable counter compares nothing |
| `mldsa` (feature) | ML-DSA-87 over the approval message, empty context | One bit changed; a non-empty context does not verify as RFC 9964's |

Not here, and not claimed: side-channel protection (libcrux is not masked), timing on a real core, a display, a
transport, a secure element.

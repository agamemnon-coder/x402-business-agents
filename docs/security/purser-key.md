# Purser Key: the firmware emulator

*4 December 2026. Software: the Purser Key's firmware run on a computer. Nothing here ran on hardware, and no figure
below was measured on a microcontroller. On 19 December the same firmware ran on a development key
([record](../runs/2026-12-19-purser-key-solo2-hardware.md)). Test money only: every screen shows fictional terms.*

The Purser Key is Purser Security's own approval device: it shows a payment on its own screen and signs only what it
shows, with a classical and a post-quantum signature in one press. Its design (hardware, architecture, protocol,
threat model) is in [hardware/purser-key](../../hardware/purser-key/README.md). This page is about the first working
software of it: the firmware, built as it would run on the device, and an emulator that runs that firmware on a
computer so the design is proven before a board exists.

![The emulator's screen for a fictional payment: APPROVE PAYMENT, until 12-04 18:00Z; Demo Supplier GmbH; EUR 1,850.00; to DE89 masked IBAN; invoice DS-2026-0042, payee check MATCH; terms 0f2bc96f...b266b1b5; footer: PIN OK, press to sign; EMU](../../hardware/purser-key/renders/emulator/approval-epaper.png)

*The emulator's 250 × 122 e-paper screen for the sample terms, drawn by the firmware and written as PNG (shown at 3×).
`EMU` in the corner of every screen: a picture of the emulator is never a picture of the device.*

## What you see is what you sign

The property the device exists for, and how the firmware holds it:

1. The host sends the canonical terms (RFC 8785, the bytes Purser hashes) and the browser's full clientDataJSON, in
   the `purser` extension of a CTAP2 getAssertion.
2. The device checks that SHA-256(clientDataJSON) is the clientDataHash it is asked to sign.
3. It refuses terms that are not canonical, that hold a member it cannot show, or untrusted text with a control,
   bidi or invisible character.
4. It computes terms_sha256 **from the bytes it will draw**, then SHA-256("purser/approve/v1" ‖ terms_sha256), and
   refuses unless that is exactly the challenge in clientDataJSON (and the origin is Purser's, not cross-origin).
5. It draws the payee, the amount and currency, the masked IBAN, the invoice number, the payee check, the expiry and
   the first and last 8 hex characters of terms_sha256, from those bytes and nothing else.
6. It signs only after a press that comes at least 1.5 s after the screen finished drawing, by a person verified
   with the device PIN, and then signs **both legs** over the same challenge: ES256 and ML-DSA-65 or -87, each with
   a counter value stored before it is used.

The order is enforced by types: `approval::check` gives a `Checked`, `Checked::show` a `Shown`, `Shown::confirm` a
`Confirmed`, and only `Confirmed::messages` gives the bytes to sign. `Confirmed` has no public constructor (a
compile-fail doctest holds that).

## Architecture

```
 host (browser + Purser PQ Authenticator, or the test bridge)        Purser Key firmware
 ─────────────────────────────────────────────────────────           ───────────────────────────────────────────────────
 writes clientDataJSON                                                purser-key-app: the authenticator (a Trussed app)
 CTAP: getAssertion + purser{terms, clientDataJSON, pq} ──USB/stdio──▶   parse CBOR, clientDataHash check, PIN token
                                                                         purser-key-core: canonical terms, sanitise,
                                                                         recompute hash, challenge, screen model
                                                                       Panel (secure world): draw ◀── render (core)
                                                                                             button ──▶ press, ms
                                                                         Trussed service: P-256 key (ES256 leg)
                                                                         Purser ML-DSA backend: seed in the keystore
 ◀─── ES256 assertion + unsignedExtensionOutputs.purser (ML-DSA leg) ─┘
 POST /approve {credential, pq}: Purser verifies both, the execution guard re-verifies both before any transfer
```

| Crate | `no_std` | What it is |
|---|---|---|
| [purser-key-core](../../hardware/purser-key/firmware/purser-key-core/src) | yes, no allocator, no floating point | The decision to sign: JCS canonical terms, untrusted-text rules (`sanitize`), the screen model (`display`), the renderer for two targets of one layout (`render`), the challenge and binding checks and the typestate (`approval`), CTAP2 CBOR (`cbor`), authenticator data and COSE keys (`webauthn`), the signature counter (`counter`), the PIN retry counter (`pin`), ML-DSA via libcrux (`mldsa`) |
| [purser-key-app](../../hardware/purser-key/firmware/purser-key-app/src) | yes | The authenticator as a Trussed app: getInfo, makeCredential, getAssertion with the `purser` extension, a clientPIN subset; the Purser ML-DSA extension and its backend; the `Panel` trait for the screen and button |
| [purser-key-emulator](../../hardware/purser-key/firmware/purser-key-emulator/src) | no (std) | The app on Trussed's service with the OS's random numbers, a frame-buffer panel written as PNG, a framed stdio protocol, and the RAM report |
| [scripts/purser-key/emulator.ts](../../scripts/purser-key/emulator.ts) | (TypeScript) | The host bridge: starts the emulator, plays the WebAuthn client and the finger, returns the JSON a browser hands the page |

**Trussed.** The app is built on Trussed 0.2.1, the service the Nitrokey 3 firmware runs on: keys are made and used
inside it (P-256 through its mechanism, ML-DSA through a Purser backend), and the app only ever holds key ids. It
builds within the memory budget here (about 30 s incremental with two jobs, peak compiler memory about 475 MB). Only
the mechanisms the device uses are compiled in (P-256, SHA-256, the TRNG), so no client call can wrap or export a key.
Two limits of Trussed shaped the design: it has no ML-DSA mechanism (trussed-core 0.2.3 has a feature for ML-DSA-44
only), and a serde-extension reply holds at most 1280 bytes (`Reply::Sign` 1024), while an ML-DSA-87 public key is
2592 bytes and a signature 4627. So the Purser ML-DSA extension leaves its output in the backend's per-client buffer
and the app reads it in chunks of 1024; only public keys and signatures pass through it. The seed is stored as an
internal, sensitive, locally generated, non-serializable secret, expanded only for one signature, and every copy is
wiped; every ML-DSA signature is verified before it leaves (a faulted signature can leak the key).

**CTAP2-style commands.** getInfo (versions, the `purser` and `purser-approval` extensions, the AAGUID, max message
7609, algorithms -50, -49, -7); makeCredential (ES256, ML-DSA-65 or ML-DSA-87 in the RP's order; COSE EC2 or RFC 9964
AKP; attestation "none"; `purser-approval: true` makes an approval credential); getAssertion; clientPIN
(getPinRetries, setPIN, getPinToken). Every refusal of the approval check has its own vendor status (0xF1 to 0xF9),
and the screen says why in plain words.

**Approval credentials never sign blind.** A getAssertion for an approval credential without terms to show (what a
browser's own WebAuthn would send) is refused with `0xF6`, so malware cannot route an approval challenge's
clientDataHash past the screen.

**Binding the two legs.** Purser binds a post-quantum leg to the passkey by both keys signing pqBindHash(passkey id,
leg id, SHA-256 of the leg's SPKI) (src/passkey/pqLeg.ts). The device computes that hash itself from its own two
credentials and shows "LINK KEYS" with both key ids, so the host cannot have it bind a key it does not hold.

**The screen.** One layout, two targets: the Purser Key's 2.13-inch e-paper (250 × 122, 1 bit) and the first
hardware prototype's 240 × 135 TFT (M5Stack Cardputer). Untrusted text is drawn cell by cell: control, bidi and
invisible characters are refused before anything is drawn; a letter of another script that looks Latin (Cyrillic
`і`, Greek `Ο`, full-width `Ａ`) is drawn as that Latin letter in an inverted cell, any other character the font cannot
draw as an inverted `?`, and the warning row says how many and the first code points; a name longer than its two
lines ends with an inverted `+N` and the warning row says "NAME CUT +N". Nothing is cut or replaced silently.

![A forged payee name with a Cyrillic i and H, and too long for two lines: the two letters drawn inverted, the name ending in an inverted +9, and the warning row: 2 FLAGGED: U+0456 U+041D, NAME CUT +9](../../hardware/purser-key/renders/emulator/payee-flagged-epaper.png)

**The host side, no special path.** The emulator reports its own AAGUID (`6c1a7e4d-2f83-4b95-a0d7-5e9c3b18f2a6`,
labelled "Purser Key emulator: software"), added to `PURSER_PQ_AAGUIDS` beside the PQ Authenticator's and the TPM key
host's. Its ES256 credential enrols as a hardware passkey and its ML-DSA credential as the post-quantum leg exactly as
any authenticator's; as one of Purser's own, its legs must say how they verified (`purser-uv: "pin"`), which counts
only where the company allows a PIN (`pq_policy pin_fallback`). The device itself gets its own AAGUID when it exists.

## Run it

```sh
cd hardware/purser-key/firmware
cargo build -j2 -p purser-key-emulator           # wait for 4 GB free first on a shared machine
cargo test -j2 --workspace                        # core, app and emulator tests, display snapshots
cd ../../.. && npm run purser-key:emulate         # enrol, bind, approve a fictional payment; screens as PNG
npm run purser-key:emulate -- --interactive       # you are the finger: Enter presses, c cancels
npx vitest run test/purser-key-emulator.test.ts   # the emulator against Purser's server code
```

## What the emulator proves

Each line is a test; refusals first. Rust: [purser-key-emulator/tests/emulator.rs](../../hardware/purser-key/firmware/purser-key-emulator/tests/emulator.rs)
and the core's unit tests. TypeScript: [test/purser-key-emulator.test.ts](../../test/purser-key-emulator.test.ts).

| Property | Device side (Rust) | Server side (vitest) |
|---|---|---|
| Terms whose hash is not the challenge are refused | `refuses_terms_whose_hash_is_not_the_challenge` (other terms; the raw hash without the tag) | the device refuses; terms it was made to sign under their own challenge are refused by Purser for the proposal |
| A cent changed after the display is refused | `refuses_a_cent_changed_after_the_display` | `the device refuses terms whose hash is not the challenge` |
| A bidi override in the payee name is refused | `refuses_a_bidi_override_in_the_payee_name` (also a zero-width space and a C1 control) | `the device refuses a payee name with a bidi override` |
| No user presence, no signature | `no_user_presence_means_no_signature` (timeout, cancel, a press too soon, `up: false`, no PIN token), and the counter did not move | `no press, no signature` |
| A replayed challenge is handled by the counter | `a_replayed_challenge_gets_a_new_counter_every_time` (1..6, strictly increasing; a PIN token works once) | `a replayed assertion is refused by its counter` |
| ES256 alone and ML-DSA alone are refused | - | `Purser refuses the ES256 leg alone and the ML-DSA leg alone` |
| Approval credentials never sign blind | `refuses_to_sign_blind_and_other_misuse` (also a wrong clientDataJSON, origin, cross-origin, an unknown member, a key it does not hold, a wrong PIN) | - |
| Both legs verify, independently | `signs_both_legs_over_exactly_the_terms_it_shows` (ES256 with RustCrypto p256, ML-DSA-65 and -87 with libcrux; flags UP, UV, ED; `purser-uv: "pin"`) | the bind and approve go through Purser's own verifiers and the execution guard |
| The device binds only its own two keys | `binds_its_own_two_keys_as_purser_expects` | `finishPqLeg` accepts the binding |
| What the screen shows | `display_snapshots`: three PNGs compared byte for byte | - |
| A board that cannot hold ML-DSA-87 neither offers nor makes it | `a_board_without_ml_dsa_87_neither_offers_nor_makes_it` (getInfo lists -49 and -7; asking only for -50 is refused before any press; ML-DSA-65 signs both legs); core `without_the_feature_ml_dsa_87_signs_nothing` | `labels the Purser Key's development devices` (their AAGUIDs held to purser-uv) |
| The low-stack signer signs the same bytes and keeps no secret | core `the_low_stack_path_signs_the_same_bytes_and_keeps_no_secret` (same signature as `sign`, from a dirty output buffer; the expanded key wiped; one bit changed refused) | - |

The ML-DSA-87 leg was also cross-checked against `@noble/post-quantum`, Purser's verifier (`cross-check.mjs`).

## RAM and size

Recorded in [measurements.json](../../hardware/purser-key/firmware/measurements.json) (4 December 2026, Rust 1.97.0):

| | Figure | Where |
|---|---|---|
| ML-DSA-65 sign, core only | **292 KiB** of stack (299,008 bytes), **0** bytes of heap | Host x86_64, release (opt-level s, LTO); the smallest thread stack, in 4 KiB steps, that completes it |
| ML-DSA-87 sign | 344 KiB of stack (352,256 bytes), 0 heap | as above |
| Check the terms and draw the screen | 8 KiB of stack (the measurement's floor), 0 heap | as above |
| Flash of check, render, both messages and ML-DSA-65/87 signing | **206,064** bytes of `.text`, 15,128 of `.rodata` (fonts) | Cortex-M33 (`thumbv8m.main-none-eabihf`), opt-level s, LTO: `size-probe/` |
| ML-DSA-65 sign on a Cortex-M33 | 245,212 bytes of stack; 220,516 through libcrux's `_mut` variants (`mldsa::sign_with`); **112,780** with libcrux built at opt-level 3 | QEMU `mps2-an505`, stack painted: `stack-probe/` |
| ML-DSA-87 sign on a Cortex-M33 | 255,340 (`sign_with`); 164,076 at opt-level 3 | as above |
| Check the terms and draw the TFT screen on a Cortex-M33 | 11,728 bytes of stack | as above |
| The emulator binary | 1,265,248 bytes (text 1,022,086) | Host x86_64, release, with std, Trussed and littlefs |

Stack on the host is not stack on a Cortex-M core, and an emulated core is not a board: QEMU paints the stack
faithfully but gives no time or power. libcrux's locals are what LLVM overlaps or not, so the optimisation level of
that one crate halves the signer's stack (and adds about 90 KB of flash). Nothing here is from an Xtensa core.

## Two development devices

The firmware is ported to two devices the owner has or is buying. Each reports its own AAGUID, labelled by Purser
(src/passkey/pqLeg.ts) and listed in `PURSER_PQ_AAGUIDS`, so its legs must say how they verified and count only where
the company allows a PIN; each is self-asserted (attestation "none"). Neither is a product: both are for test money.

| | M5Stack Cardputer (ESP32-S3) | SoloKeys Solo 2 Hacker (LPC55S69) |
|---|---|---|
| AAGUID, label | `6b025f82-4b65-42c3-9780-775578eaf1e6`, "Purser Key (Cardputer, dev kit)" | `b7e32be4-9f7b-4120-affa-7eb8bafd3f2a`, "Purser Key (Solo 2 Hacker, dev)" |
| Screen | 240 × 135 TFT: what you see is what you sign | **none**: the host shows the terms |
| Confirm | a key held 1.5 s, PIN on the keyboard | the touch button, ≥ 1.5 s after the request |
| Keys at rest | encrypted flash, no secure element | Trussed keystore in PRINCE-encrypted internal flash, no secure element |
| Status, 4 December 2026 | **not built**: the toolchain download was blocked | **builds** (470,448-byte image), not run on a key |

### Solo 2 Hacker

The Purser authenticator as one more app of the Solo 2 firmware, on CTAPHID vendor command `0x50` beside the admin
app, with the Purser ML-DSA backend in Solo's Trussed dispatch: [targets/solo2](../../hardware/purser-key/firmware/targets/solo2/README.md)
(a patch against solokeys/solo2 `45311f0`, a build script, the owner's flash steps and test checklist).

**What it protects against**: everything the device checks before it signs holds as on the emulator (canonical and
showable terms, the challenge of exactly these terms, origin, RP, PIN with 8 tries, counters stored before use, no
signing blind, a real touch: a Purser build with `no-buttons` does not compile); its keys are made and kept by
Trussed in the LPC55S69's PRINCE-encrypted flash, and never leave it; malware on the computer cannot sign without the
touch, nor have Purser accept a signature for a proposal it is not.

**What it does not**: it has no screen, so **"what you see is what you sign" is lost**: malware on the computer can
show the expected payee and have the key sign another pending proposal's terms. No secure element, no attestation,
libcrux not masked against side channels, and a Hacker is unlocked: whoever holds it can flash firmware that reads
its storage unless it is sealed (irreversible). A development key, never a CFO's.

**RAM**: ML-DSA-65 fits the 272 KiB only after two changes, with a thin margin: libcrux at opt-level 3 (signing
220,516 → 112,780 bytes of stack on a Cortex-M33) and a build of only the admin and Purser apps (static RAM 86,484
bytes, leaving 192,044). The approval's worst chain by static analysis of the image is 180,608 bytes, 11,436 to
spare before interrupts; a USB interrupt fits, a whole CTAPHID message or the NFC interrupt arriving during the
signature would not (a HardFault: no signature, no corruption, as the image links with flip-link). ML-DSA-87 (164 KB
to sign) does not fit, so this build makes ES256 and ML-DSA-65 keys only (`Config::algorithms`). To be measured on
the EVK before the Hacker is flashed (checklist step 3). Flash: 470,448 of 524,288 bytes.

### M5Stack Cardputer

**5 December 2026: the target's code, host-tested; the board glue not yet.** [targets/cardputer](../../hardware/purser-key/firmware/targets/cardputer/README.md)
holds what sits between the board and the core, with no board crate so it runs on the host: CTAPHID over 64-byte USB
HID reports (every limit), the confirm key (Enter held 1.5 s, pressed only after the terms show), PIN entry on the
keyboard, and the TFT's RGB565 mapping with a fixed "DEV KIT - NO SECURE ELEMENT" strip; 9 tests. The Xtensa toolchain
(about 2 GB) did not fit the build machine's free disk, so the esp-hal glue (USB OTG HID, the ST7789 panel, the
keyboard matrix) is written on the owner's machine; the README has the exact `espup`, `cargo +esp` and `espflash`
commands. **Dev kit, no secure element.**

**Earlier, not built.** `espup` (0.19.0, from crates.io) could not install the Xtensa Rust toolchain: its version query,
`GET https://api.github.com/repos/esp-rs/rust-build/releases?page=1&per_page=100`, was refused by this environment's
proxy with 403 ("GitHub access to this repository is not enabled for this session"), which espup reports as a GitHub
rate limit. The port stops there until that host is reachable (or the toolchain is installed on the owner's machine).
What is ready for it: the core's 240 × 135 TFT layout and snapshot, the low-stack signer (`mldsa::sign_with`), the
algorithm list per board, the AAGUID, and the Cortex-M33 figures above, which suggest ML-DSA-65 fits the ESP32-S3's
SRAM; an Xtensa core (windowed registers) will differ and must be measured on the board.

Its security setup, for when it is built (**each eFuse step is irreversible**; on a board you will keep): ESP32-S3
secure boot v2 (RSA-PSS, the key digest burned into eFuse) and flash encryption in **release** mode (a key generated
on the chip, readable by nothing; ROM download mode then disabled or secure), with JTAG disabled. That protects the
keys at rest against someone who reads or swaps the flash chip and against unsigned firmware; it does **not**
protect against fault injection or side channels on the ESP32-S3 itself (published glitch attacks recover the flash
encryption key from earlier ESP32 parts), against a compromised signing key, or the way a secure element would (no
PIN counter in hardware, no attestation key). Until then, a Cardputer is a development kit for test money.

### The pilot ceremony on a real key

`npm run purser-key:pilot` ([scripts/purser-key/pilot.ts](../../scripts/purser-key/pilot.ts)) runs what a pilot CFO
does with a Purser Key against Purser's own approval code, on the key itself over USB (CTAPHID vendor command `0x50`,
[hid.ts](../../scripts/purser-key/hid.ts)): enrol the ES256 credential as the passkey, make the ML-DSA credential and
bind it (`finishPqLeg`; the company's signed policy change that accepts a PIN-verified leg first), see one cent
changed refused by the key (`0xF1`) and by Purser, approve the exact terms and run the execution guard. The PIN's
tries are read first and the run never asks below four, asks once and stops at a wrong PIN, so it cannot block the
owner's key. `npm run purser-key:emulate` runs the same ceremony ([ceremony.ts](../../scripts/purser-key/ceremony.ts))
on the emulator; `test/purser-key-hid.test.ts` runs it over the HID framing against the firmware (the emulator behind
a fake HID device) and checks every refusal. The owner's step on the Solo 2 Hacker is checklist item 11 in
[targets/solo2](../../hardware/purser-key/firmware/targets/solo2/README.md).

What a pilot CFO needs beyond that, in Purser Cloud's browser: a host for the Purser extension that reaches the key
over HID and returns both legs from one touch (the native messaging protocol `purser.pq-key-host/v1` returns the
post-quantum leg only; a browser's own WebAuthn cannot reach an approval credential, which refuses to sign without
terms, `0xF6`), and a firmware image built with Purser Cloud's RP and origin (`PURSER_RP_ID`, `PURSER_ORIGIN`) instead
of `purser.localhost`. Without a screen the Solo 2 stays a development key (above).

## Toward the first hardware prototype (M5Stack Cardputer)

The owner's M5Stack Cardputer (ESP32-S3, 240 × 135 TFT, keyboard, USB-C) is the first real-hardware target after
the emulator. Nothing is built for it yet; the choices above are made not to block it:

- **The core is `no_std` without even an allocator** (`alloc` is allowed by the plan; the core does not need it), and
  has no floating point: no `f32`/`f64` operation appears in its LLVM IR for Cortex-M33, the renderer included.
- **The renderer is abstract**: one layout over a `Geometry`, drawn on any `DrawTarget<Color = BinaryColor>`; the
  240 × 135 TFT is already a target, with its own snapshot (`approval-tft.png`). On the TFT, a colour-converting
  adapter maps ink to black and paper to white.
- **RAM**: the ESP32-S3 has 512 KB of SRAM and no PSRAM on this budget. ML-DSA-65 signing measured 292 KiB of stack on
  the host and 220,516 bytes on an emulated Cortex-M33 through `mldsa::sign_with` (libcrux's `_mut` variants, the
  expanded keys in a static `Scratch`), 112,780 with libcrux at opt-level 3; an Xtensa core is still to be measured.
- **libcrux-ml-dsa features**: the crate is `no_std` itself. Its `std` feature only adds `tls_codec` serialisation with
  `std::io` (with `codec`); `simd128` (NEON) and `simd256` (AVX2) are CPU-specific, not std, and do not apply to
  Xtensa. The firmware uses `default-features = false` with `mldsa65` and `mldsa87`: the portable code.
- **What is not portable as is**: Trussed's P-256 mechanism goes through `p256-cortex-m4` (Cortex-M assembly; in
  this workspace `p256-host/` stands in its place, on RustCrypto's `p256` 0.14), and littlefs2 compiles C. The core is unaffected; the app crate builds for Cortex-M
  (checked for `thumbv8m.main-none-eabihf` and `thumbv7em-none-eabihf`); the backend, with Trussed and littlefs, is
  built for a Cortex-M33 inside the Solo 2 firmware (`thumbv8m.main-none-eabi`, targets/solo2).

## What only hardware can give

The emulator proves the logic: what is checked, drawn and signed, and what is refused. It cannot prove isolation,
which is the point of a device:

- **A secure element.** Here the keys live in Trussed's RAM store on the computer; anyone with the process's memory or
  its state directory has them. The device keeps the attestation key, the PIN counter and the key that wraps the
  ML-DSA seeds in a certified secure element (02-architecture.md).
- **A trusted path.** Here whoever holds the emulator's stdin can press the button, and the screen is a PNG any program
  can draw over. On the device, the panel and the switch are secure-world peripherals the USB stack cannot reach.
- **Side-channel resistance.** libcrux's ML-DSA is formally verified for correctness, not masked; constant time is
  its aim, not a guarantee. The product needs a masked ML-DSA or ML-DSA inside a secure element, and lab tests.
- **Tamper evidence.** No mesh, no seal, no tamper flag in an attestation.
- **Attestation.** The emulator uses attestation "none", so every property it claims is self-asserted; the server
  labels its legs as software.
- **A fingerprint sensor and a trusted clock.** Here the PIN is the only user verification, and the 1.5 s reading time
  is measured on the computer's clock (or, in tests, given with the press).

## Path to a hardware prototype

1. **M5Stack Cardputer (ESP32-S3)**: the core and the app over a USB HID transport, the 240 × 135 TFT as the panel,
   a key of its keyboard as the confirm button; measure ML-DSA-65 stack, time and power on the board.
2. **nRF52840 kit** (hardware/purser-key/docs/04-dev-kit.md, Kit A): the e-paper panel on SPI, the SE050 behind
   Trussed's secure-element backend for ES256, the attestation key and the PIN counter.
3. **STM32U5 or nRF54L**: the secure-world split (panel, switch and ML-DSA in the secure world).
4. Masked ML-DSA, side-channel lab tests, reproducible SLH-DSA-signed images, packed attestation with a Purser root.

## Limits, said plainly

- The PIN crosses the local pipe in clear (`newPin`, `pinHash`), without CTAP PIN/UV auth protocol 2's ECDH key
  agreement and AES; the token's MAC is protocol 2's (HMAC-SHA-256, 32 bytes). The product runs protocol 2 or
  verifies the person on its sensor.
- One credential pair per device and RP is what was tested; resident credentials, credential management, reset and
  attestation other than "none" are not implemented.
- `ram-report` measures on the host; the flash figure is for a probe binary, not a firmware image with a USB stack.
- Line wrapping is by character, not by word, so every cell shows exactly the next character of the name.
- The server side is unchanged apart from the AAGUID and its label: the emulator's legs count only where the company
  allows a PIN-verified leg (`pin_fallback`), as for the PQ Authenticator.

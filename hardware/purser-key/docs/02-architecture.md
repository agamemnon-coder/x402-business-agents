# Purser Key: architecture options and feasibility

*4 December 2026. Every figure below comes from a source opened for this design ([sources.md](sources.md)); a figure
computed from one is marked "computed". Nothing was measured on hardware.*

![Purser Key exploded view: cover glass, e-paper and fingerprint sensor, NFC coil, main board with MCU and secure element, tamper mesh, battery, enclosure](../renders/purser-key-exploded.svg)

## 1. What the silicon must do

| Need | Why | Size of it |
|---|---|---|
| ML-DSA-87 (and -65) signing | The post-quantum leg; Purser's PQ Authenticator makes -87 when offered (docs/security/pq-passkey.md, branch `pq-native-passkey`) | pqm4, Cortex-M4, `m4f`: 7.95 M cycles on average to sign (29.4 M at most over 1000 runs), 107,892 bytes of stack; `m4fstack`: 33.4 M cycles (170.9 M at most), 8,144 bytes of stack |
| ML-DSA-65 signing | Smaller signatures (3309 bytes) | `m4f`: 6.19 M cycles average (26.0 M max), 68,872 bytes; `m4fstack`: 24.4 M cycles, 6,616 bytes |
| Key generation from a 32-byte seed | RFC 9964 stores the seed; the expanded key exists only for one signature | ML-DSA-87 `m4f`: 4.28 M cycles, 97,688 bytes; `m4fstack`: 4,408 bytes |
| SLH-DSA verification at boot | Firmware signatures (FIPS 205) | SPHINCS+-SHA2-192s-simple (`clean`): 13.5 M cycles, 3,700 bytes |
| HSS/LMS verification at boot (4 Dec 2026) | The second firmware signature, beside SLH-DSA (RFC 8554, SP 800-208; context `purser.key-firmware/v1`, `scripts/lms-sign.ts`): both must verify | Purser's set (two levels of H10/W4) is at most about 2,100 SHA-256 compressions per signature (per level: 67 chains of up to 15 steps, the 2 KB public-key hash, 10 path nodes), a few ms on a Cortex-M33, a 60-byte key and a 5,076-byte signature: verify-only on the device, the stateful signing stays on the owner's offline machine. Not measured on hardware |
| ES256 | The classical leg and attestation | In the secure element |
| A trusted path to screen, sensor and switch | What you see is what you sign | Peripherals assignable to the secure world |
| USB full speed or better, NFC, BLE | The three transports | - |

What that means in time (computed from pqm4's cycle counts, assuming the same counts on a Cortex-M33 with the DSP
extension, which runs the same instructions; libcrux's portable Rust will be slower and has not been measured):

| | at 64 MHz (nRF52840) | at 128 MHz (nRF54L) | at 160 MHz (STM32U5) |
|---|---|---|---|
| ML-DSA-87 sign, `m4f`, average / worst seen | 124 ms / 459 ms | 62 ms / 229 ms | 50 ms / 183 ms |
| ML-DSA-87 sign, `m4fstack`, average / worst seen | 521 ms / 2.67 s | 261 ms / 1.33 s | 208 ms / 1.07 s |
| ML-DSA-87 key expansion before signing | 67 ms | 33 ms | 27 ms |
| SLH-DSA-SHA2-192s verify (boot) | 211 ms | 105 ms | 84 ms |

The variance is the rejection loop of ML-DSA signing: some messages need many tries. A person waiting after a press
notices a second, not 60 ms, so even the stack-saving variant on the slowest part is usable; masking (section 4)
multiplies the cost several times over, which is why a fast part matters. pqm4's hashing table puts 54 to 65 % of
ML-DSA signing cycles in Keccak, so a SHA-3 accelerator would help more than raw clock.

**RAM is the constraint that decides.** The fast ML-DSA-87 signer needs about 108 KB of stack; with the BLE stack, the
USB stack, a 264 x 176 one-bit frame buffer (5.8 KB, computed) and the FIDO application, a 256 KB part is tight and a
512 KB part is comfortable. The stack-saving variant fits in 8 KB at four times the time.

## 2. Candidate parts (what the vendors' pages say)

### Application MCUs

| Part | Core, RAM | Security | Radio and USB | Fit |
|---|---|---|---|---|
| **nRF54LM20A/B** (Nordic) | Cortex-M33 128 MHz with DSP and FPU, 512 KB RAM, 2 MB NVM | TrustZone, crypto accelerator with side-channel leakage protection, tamper detectors | Bluetooth LE; high-speed USB on the LM20A and LM20B only | **Best fit**: RAM, radio, USB and isolation on one die |
| nRF54L15 (Nordic) | Cortex-M33 128 MHz, 256 KB RAM, 1.5 MB NVM | TrustZone, tamper detection, crypto engine with side-channel leakage protection | Bluetooth LE, NFC; no USB (high-speed USB is the LM20's) | Good for an NFC/BLE-only variant; tight for ML-DSA-87 `m4f` |
| STM32U5 (ST) | Cortex-M33 160 MHz, TrustZone, up to 4 MB flash | PSA Certified Level 3 and SESIP3 (target certification for the STM32U585) | No radio (USB per part: see its datasheet) | Strong security story, needs a separate BLE/NFC chip |
| ESP32-P4 (Espressif) | Dual RISC-V up to 400 MHz, 768 KB SRAM | Secure boot, eFuse, ECDSA signature peripheral, key manager with a key from SRAM PUF, permission control | No Wi-Fi or Bluetooth on chip | Fast and roomy, but a RISC-V part whose isolation is Espressif's permission control, not TrustZone (the Arm FIDO stacks below would need porting), and a second chip for radio |
| nRF52840 (Nordic) | Cortex-M4 64 MHz with FPU, 256 KB RAM, 1 MB flash | CryptoCell-310, no TrustZone | Bluetooth LE, NFC, USB 2.0 | **Dev kit only**: what OpenSK and the Nitrokey 3 (NK3AM) run on |

### Secure elements and secure controllers, and post-quantum

| Part | Post-quantum, as published | Status for us |
|---|---|---|
| **Infineon SLC27** (TEGRION, Integrity Guard 32) | Common Criteria EAL6+ certification including a cryptographic library with ML-KEM and ML-DSA (Infineon, 14 Oct 2025 and TRUSTECH 2025); Infineon also reports the first CC EAL6+ certificate for a security controller with ML-KEM (January 2025) | The strongest published option for ML-DSA **inside** certified hardware. A contactless / dual-interface security controller: availability in small quantities, its interfaces to an MCU and the tooling are to be confirmed with Infineon |
| Infineon TPMs and MCUs | Infineon says it implements ML-KEM, ML-DSA and SLH-DSA "from Trusted Platform Modules to security controllers and microcontrollers", and recommends LMS/XMSS for firmware verification on constrained secure elements | Per product, to be checked |
| **NXP EdgeLock SE050 / SE051** | I found no ML-DSA in what I opened. NXP's PQC strategy (Nov 2025, revised Oct 2026): PQC in the i.MX 94/95, S32N, S32K5 and higher-end MCX, and "next-generation secure elements ... will also feature dedicated PQC hardware support"; pre-provisioned ML-DSA public keys for secure boot; LMS for firmware | SE050 is proven in FIDO keys (Nitrokey 3 uses it, for OpenPGP; its FIDO2 keys are in the LPC55's flash, software-encrypted, per a Nitrokey forum answer). Usable now for the classical parts: ES256 attestation, a wrapping key, counters |
| Microchip ATECC608 | No PQC in anything I opened | Classical only |
| Microchip MEC175xB | ML-DSA, LMS verification and ML-KEM in immutable hardware (May 2025) | An embedded controller for notebooks (eSPI), not a secure element for a key; shows the direction, not a part for this device |
| Yubico's PQC YubiKey (beta) | A secure element with ML-DSA and ML-KEM, beta from 3 Nov 2026 | A finished product, not a component; useful as a second PQ authenticator to test against |

## 3. The two architectures

### (a) MCU with a secure world, plus a secure element (recommended)

```
 USB-C ─┐                         ┌──────────── MCU (nRF54LM20A class) ────────────┐
 NFC  ──┼── CTAP transports ──────│ non-secure world: USB, BLE, NFC stacks, CTAP   │
 BLE  ──┘                         │  framing; never sees a seed or the screen      │
                                  │──────────────────── TrustZone ─────────────────│
 e-paper ── SPI (secure) ─────────│ secure world: canonical terms, screen, sensor,  │
 sensor  ── SPI (secure) ─────────│  switch, PIN UI, ML-DSA sign (masked), counters │──── I2C/SPI, encrypted session ───┐
 switch  ── GPIO (secure) ────────│  = purser-key-core                              │                                    │
                                  └─────────────────────────────────────────────────┘                    ┌───────────────┴──────────────┐
                                                                                                          │ secure element (SE050 class,  │
                                                                                                          │  later SLC27 class)           │
                                                                                                          │ ES256 keys + attestation,     │
                                                                                                          │ seed-wrapping key, PIN and    │
                                                                                                          │ anti-rollback counters        │
                                                                                                          └───────────────────────────────┘
```

- **Keys.** Each ML-DSA credential is a 32-byte seed. The seed is wrapped (AES-256-GCM, the credential id and RP ID
  as associated data) under a key that never leaves the secure element, which unwraps only after it has verified the
  PIN or been told of a fingerprint match over its authenticated session with the secure world, and only one seed per
  confirmation. The ES256 keys and the attestation key live in the secure element.
- **Signing.** ML-DSA in the secure world: expand the seed, sign, wipe (`mldsa::sign`). Masked against power and EM
  side channels (section 4) before any product claim; the first firmware is unmasked and says so.
- **Trusted path.** The display, sensor and switch are assigned to the secure world; the non-secure world can only
  hand bytes in and get signatures out. A compromise of the USB or BLE stack cannot draw on the screen or press the
  button.
- **v2: ML-DSA in the secure element.** When a secure element with certified ML-DSA can be bought in small quantities
  (Infineon SLC27 class today, NXP's next secure elements as announced), the seed never leaves it. The screen
  question then moves too: the secure element signs only after the secure world proves the screen, so the secure
  world stays in the trusted computing base for what is shown (a secure element cannot drive an e-paper panel).

Feasibility: high for v1. Every piece exists today: the MCU class, an SE050-class element, Rust FIDO stacks, pqm4 and
libcrux ML-DSA. The unknowns are the masked ML-DSA's cost on this core and the BLE/USB stack's RAM next to it.

### (b) One secure microcontroller with PQC

One chip that is both the hardened key store and the application processor: either a general MCU alone (keys in its
secure world and key storage, no separate secure element), or a security controller alone (keys and ML-DSA in
certified hardware).

- **MCU alone** (nRF54LM20A or STM32U5 with no secure element): cheapest, simplest, fewest parts. But an MCU's flash
  and SRAM are not built to resist a laboratory (probing, fault injection, high-resolution side channels) the way a
  secure element is, and FIDO's higher levels ask for exactly that (section 6 of
  [06-threat-model-and-certification.md](06-threat-model-and-certification.md)). Fine for a dev kit and for FIDO L1/L2.
- **Security controller alone** (SLC27 class): the best key protection, with certified ML-DSA. But none of the parts
  I found drives an e-paper panel, a fingerprint sensor, USB and BLE together, so a second chip comes back for the
  screen and radios, and that is architecture (a) again. I found no single part that is both a CC EAL6+ class
  secure element with ML-DSA and a Bluetooth/USB/display microcontroller.

Feasibility: an MCU-only device is feasible now and weaker; a single certified secure controller doing everything
does not exist in anything I opened.

### Recommendation

**(a)**, in two steps: v1 with an nRF54LM20A-class MCU, ML-DSA (libcrux, then masked) in its secure world and an
SE050-class secure element for the classical keys, wrapping key and counters; v2 with ML-DSA inside a secure element
that has a certified implementation. Reasons:

1. It is the only shape where the screen, the sensor and the switch are on a trusted path **and** the keys are in
   certified hardware.
2. It ships with parts that exist now, without waiting for a PQC secure element that can be bought in small
   quantities.
3. It keeps the step to v2 a component change, not a redesign: the secure world's job (show, confirm, gate) stays
   the same.
4. It matches what open FIDO keys already do (an nRF52840 or LPC55 MCU, plus an SE050, in the Nitrokey 3), so the
   firmware stack has a working precedent.

## 4. Side channels

ML-DSA signing handles the secret key in every iteration of its rejection loop, and the literature shows real attacks
on implementations that do not mask it:

- Migliore, Gérard, Tibouchi, Fouque, "Masking Dilithium: Efficient Implementation and Side-Channel Evaluation"
  (ePrint 2019/394): an early masked Dilithium and its evaluation.
- Hermelink, Ning, Petri, "Finding and Protecting the Weakest Link: On Side-Channel Attacks on y in Masked ML-DSA"
  (ePrint 2025/276): attacks on **masked** ML-DSA through the masking vector y, validated on physical devices, and a
  countermeasure with very little overhead.
- ePrint 2025/582, "An Efficient Side-Channel Attack on the ML-DSA Cryptosystem": rejected signatures leak, so they
  must be protected too (title and excerpt read).
- ePrint 2025/009, "Efficient CPA Attack on Hardware Implementation of ML-DSA": a correlation power attack on an
  industry-grade hardware implementation (title and excerpt read).

So: v1 uses libcrux's ML-DSA, whose field arithmetic, NTT and serialization are formally verified for functional
correctness, but which its authors do not claim is side-channel resistant (libcrux README: best effort, "not
guaranteed"). Before the device is called a product, the signer must be masked (first order at least, with the y and
rejection-path protections above) and tested in a lab, or ML-DSA must move into a secure element whose certification
covers side channels (v2). Fault attacks matter as much: verify each signature before releasing it (`mldsa::verify`,
about 4.2 M cycles for ML-DSA-87 per pqm4), so a faulted signature that could leak the key is never sent.

## 5. Firmware basis

| Stack | Language | What it gives | What it lacks |
|---|---|---|---|
| **Trussed** + Nitrokey 3 firmware (with SoloKeys) | Rust | A FIDO2 authenticator app, a crypto service with secure-element backends (SE050), shipping hardware on nRF52840 and LPC55S69 | ML-DSA, a display, nRF54 support (to be ported) |
| Google OpenSK | Rust | CTAP 2.1 key, runs as a Wasefire applet or a library, on the nRF52840 DK and dongle; the hybrid ECDSA + Dilithium research (ePrint 2022/1225, release tag `hybrid-pqc`) | "Not officially supported by Google"; the hybrid scheme is a research composite with no registered COSE id |
| SoloKeys Solo 2 | Rust | Trussed's origin, LPC55S69 | As Trussed |

**Choice: Trussed**, because it runs on shipping keys with a secure element, and borrow OpenSK's hybrid research for
its lessons, not its format: Purser Key's legs are two standard credentials (ES256 and an RFC 9964 ML-DSA key), so
every RFC 9964 relying party, Purser included, verifies them unchanged.

**ML-DSA implementation:** libcrux-ml-dsa (formally verified functional correctness, `no_std`, builds for
`thumbv8m.main-none-eabihf` here), with pqm4's assembly-optimised `m4f` code as the speed reference and the
`m4fstack` variant as the fallback for a 256 KB part. A masked implementation replaces either before a product
claim. The crate here is cross-checked against Purser's own verifier (@noble/post-quantum 0.7.1): a libcrux
ML-DSA-87 signature over the approval message verifies there.

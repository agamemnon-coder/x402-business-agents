# Purser Key: threat model, certification path, BOM

*4 December 2026. Concept. Threats and defences are design intent; none is tested on hardware. Costs are estimates
from typical component and manufacturing prices, not quotes.*

## 1. What the device protects, and from whom

**Asset:** the CFO's approval: two signatures (ES256 and ML-DSA) over SHA-256("purser/approve/v1" ‖ terms_sha256),
which Purser's execution guard requires before a payment above the limit. **Promise:** a valid approval exists only
for terms the device showed and the enrolled person confirmed on it.

| Threat | What the attacker can do | Defence | What is left |
|---|---|---|---|
| Malware on the computer | Change what the browser shows; send the device other terms | The device shows the terms it signs, from the bytes it hashes; the challenge must match those bytes | The CFO must read the screen; a payee that looks right but is not stays a human check (with the payee check shown beside it) |
| Malware asks for a blind signature | Send an approval challenge's clientDataHash through the browser's own WebAuthn | Approval credentials refuse the standard path (03-protocol.md, section 1) | Login credentials sign blind by design, as every security key does; they are not approval credentials |
| A compromised Purser server or agent | Ask for approval of a payment nobody wanted | The screen shows payee, IBAN, amount and payee check; the server's own checks stay (limits, four eyes, payee check, execution guard) | A convincing fraudulent invoice is still convincing: the device shows, it does not judge |
| Phishing site | Ask for a signature for its own origin | The extension and the device each allow only Purser's origins; WebAuthn binds the signature to the RP ID | - |
| Homoglyphs in the payee name | `Dеmo Supplier` with a Cyrillic `е` | The screen draws a lookalike letter inverted and any character outside the font as an inverted `?`, and counts them with their code points; bidi, control and invisible characters are refused (`sanitize`, in the emulator since 4 Dec) | A lookalike only the person can judge; the IBAN check and the payee check stay beside it |
| Lost or stolen device | Try PINs; try fingerprints | 8 tries in a hardware counter, spent before the compare (`pin::verify`); fingerprint retries then PIN; credentials revocable at Purser | - |
| Quantum computer | Forge ES256 | The ML-DSA leg must verify too; firmware is SLH-DSA-signed | Attestation in CTAP is ES256 (size, 03-protocol.md section 4): a quantum forger could fake a device's attestation; the ML-DSA attestation by vendor command covers that once Purser's server asks for it |
| Coercion | Make the CFO approve | See section 3 | Mostly not a device problem |

## 2. Physical and supply-chain threats

**Evil maid** (minutes alone with the device or the desk):

- *Swap the device for a lookalike*: the lookalike has none of the CFO's credentials, so Purser refuses its signatures;
  with packed attestation, the server also sees a device key it never enrolled.
- *Reflash it*: the debug port is locked in production, secure boot checks SLH-DSA **and** ECDSA signatures (and, once
  its key is pinned, HSS/LMS too: 02-architecture.md), and the
  anti-rollback counter refuses older images. A reflash that erases the device erases its credentials.
- *Open it and implant something* (a lying display, a tap on the switch): the evidence label across the seam breaks,
  the tamper mesh over the MCU and secure element opens and makes the secure element erase the seed-wrapping key,
  the device shows a tamper flag at boot and in its attestation. A careful laboratory attack on the display path is
  the residual risk this concept does not close; it is why the display connector is inside the mesh.
- *Swap the cable or the computer*: neither can draw on the screen or press the button.

**Supply chain:**

- *Device attestation*: each device's attestation key is generated inside its secure element at provisioning; the
  batch certificate chains to a Purser Security root; the public keys of shipped devices are logged, so the server
  can refuse a device that was never shipped.
- *Transparent firmware*: reproducible builds from pinned lock files (the crate here already pins exactly), the image
  hash published in a transparency log (Purser already uses Sigstore for its releases), and images signed with
  SLH-DSA-SHA2-192s by an offline release key held k-of-n, as Purser's root keys are (docs/security/key-custody.md),
  and a second hash-based signature, HSS/LMS (RFC 8554, SP 800-208), made by `scripts/lms-sign.ts` with context
  `purser.key-firmware/v1`: stateful, so its index is reserved on disk before it signs and the tool refuses a restored
  state (docs/security/post-quantum.md, "LMS/HSS for firmware and images"). LMS is what NXP and Infineon name for
  firmware verification on constrained parts, and it verifies in a few thousand hashes. The device only verifies.
  Anyone can rebuild an image and compare it with what the device reports in its attestation.
- *Components*: buy the secure element pre-provisioned by its vendor where offered (NXP's EdgeLock 2GO service, named
  in its PQC strategy), and check its vendor attestation at provisioning.

**Side channels and faults:** ES256 runs in the secure element. ML-DSA in the MCU must be masked, protecting the
masking vector y and rejected signatures in particular (02-architecture.md, section 4: ePrint 2019/394, 2025/276,
2025/582, 2025/009); every signature is verified before it leaves the device (a faulted ML-DSA signature can leak the
key); timing is constant in the secret (libcrux's aim, not its guarantee); v2 moves ML-DSA into a secure element whose
certification covers these attacks.

## 3. Coercion

A device cannot tell a willing CFO from a frightened one. What helps is policy, and Purser has the places for it:

- Four eyes above a second limit (`src/policy/fourEyes.ts`): one coerced person is not enough.
- A delay before large payments execute, during which another person can stop them.
- A **duress PIN** (proposal, with its risk stated): a second PIN that signs normally on the screen but puts a
  `duress` flag inside the signed assertion's extensions, so Purser's server holds the payment quietly and alerts
  someone else. It helps only while the attacker does not know about it; once they do, they ask for "the other PIN".
  Not in the skeleton; a decision for the owner.

## 4. Certification path

**FIDO Authenticator Certification.** Functional certification (interoperability) plus a security level: L1, L1+,
L2, L3 or L3+; the levels build on each other; L1 is reviewed by FIDO's Security Secretariat from the vendor
questionnaire, L2 and above by an accredited security laboratory; the Security Requirements v1.7 are active, and
v1.5.1 must be used for L3 and L3+ (FIDO's certification-levels page). The FIDO Authenticator Allowed Cryptography List
v1.7 (dated 6 May 2026) lists ML-DSA-44, ML-DSA-65 and ML-DSA-87 among its signature algorithms, so the ML-DSA
credentials are not a blocker in principle.

| Step | Target | What it needs from the design |
|---|---|---|
| Pilot | Functional + L1 | Stage-1 to 2 firmware (03-protocol.md), FIDO conformance tools, the vendor questionnaire |
| First product | L2 | Architecture (a) with the secure element; the lab evaluation of the MCU's secure world as the restricted operating environment |
| Later | L3 / L3+ | Key operations, ML-DSA included, inside certified hardware (v2), and a Common Criteria companion evaluation |

Exactly which requirement sits at which level is in FIDO's Security Requirements, which were not read in full for
this design; the plan above is to be checked against them before any commitment.

**Common Criteria and EUCC.** The EU's Common Criteria scheme (EUCC, Commission Implementing Regulation (EU)
2024/482, amended by 2024/3144) builds on the SOG-IS mutual recognition of Common Criteria certificates and applies to
ICT products submitted to it. The practical route for a small company is a composite evaluation that reuses the secure
element's own certificate (Infineon's SLC27 has CC EAL6+ including ML-KEM and ML-DSA), with the device evaluated on
top, rather than certifying everything from scratch.

**Also needed for sale in the EU** (not researched in depth here, to be confirmed with a test house): radio and safety
conformity for the BLE and NFC radios (CE marking), and the Cyber Resilience Act's obligations (its vulnerability
reporting started on 11 September 2026, as NXP's PSIRT post of that day says).

## 5. BOM estimate (per unit, a batch of 100 to 500)

All figures are **estimates** in EUR, not quotes.

| Item | Estimate |
|---|---|
| MCU (nRF54LM20A class) | 3 to 6 |
| Secure element (SE050 class; an SLC27-class part is unknown until quoted) | 2 to 5 |
| E-paper 2.7-inch with front light | 8 to 15 |
| Fingerprint sensor with on-chip matching | 5 to 12 |
| Cover glass, printed, with the sensor cut-out | 3 to 8 |
| Aluminium unibody: CNC, anodising, laser etch | 15 to 40 |
| Main board (4 to 6 layers) and assembly | 10 to 25 |
| Battery, charger and power management | 3 to 6 |
| NFC coil and ferrite, BLE antenna, USB-C, switch, passives | 4 to 8 |
| Tamper mesh flex and evidence labels | 2 to 5 |
| Provisioning, test, packaging | 5 to 15 |
| **Per unit** | **about 60 to 145** |

One-off costs on top (estimates): enclosure and glass prototypes and tooling, a few thousand to about 20,000; board
iterations (EVT, DVT, PVT), several thousand; FIDO certification fees and laboratory time, and radio/CE testing,
tens of thousands together; a side-channel laboratory evaluation of the masked ML-DSA, likewise.

## 6. What an MVP batch needs

1. A board on the nRF54LM20A class with an SE050-class secure element, built through EVT and DVT.
2. Firmware stages 1 to 4 (04-dev-kit.md), with the masked ML-DSA or an honest "unmasked" label on the pilot.
3. Provisioning in a controlled place: attestation keys generated in each secure element, batch certificates, the
   shipped-device log.
4. A firmware release process: reproducible build, SLH-DSA, HSS/LMS and ECDSA signatures by offline keys, a transparency-log
   entry per image, anti-rollback versions.
5. The Purser changes in 03-protocol.md section 7 (the v2 host, the extension route, the server's AAGUID rule).
6. FIDO functional and L1 certification for the pilot; CE conformity for the radios.
7. 50 to 100 units for design partners, each with a second authenticator enrolled (a platform passkey), so a lost or
   broken key never blocks payments.

# Purser Key on a Solo 2 Hacker: the first run on hardware (19 December 2026)

The owner's own SoloKeys Solo 2 Hacker (NXP LPC55S69), flashed from Windows with `lpc55` 0.2.1 through the ROM
bootloader, and driven over CTAPHID vendor command `0x50` with `fido2` 2.3.0 (Python). Test money only: the terms
are the emulator's fictional sample terms. Nothing here touched Purser Cloud or a bank.

## The key before

| | |
|---|---|
| `solo2 list` | Solo 2, CTAP+PCSC, firmware `2:20260620.0`, unlocked |
| PFR | `seal: false`; KEYSTORE activation code and PRINCE regions 0 to 2 present (PRINCE-provisioned); CMPA `secure_boot_enabled: true` |
| Backups taken | program flash (524,288 bytes), CFPA scratch, ping and pong, CMPA (512 bytes each) |

## What was written, each read back byte for byte before a boot

| Step | Image or page | Size | SHA-256 | Read back | Result |
|---|---|---|---|---|---|
| Secure boot off | CMPA, dry-run first | 512 | none | 0 differences | Exactly one byte changed from the backup: offset `0x01F`, `C0` → `00` |
| First Purser image | `app-purser-hacker.bin` | 483,536 | `5cd59bff…2e70fc` | 0 differences | Lit, never enumerated: "Device Descriptor Request Failed" |
| Recovery | three-pad hold at plug-in | none | | none | Back in the ROM bootloader |
| Admin-only image | `--no-default-features --features board-solo2,admin-app` | 229,476 | `e2e64e9a…fd7cf4` | 0 differences | Enumerated (VID 1209, PID BEEE) |
| Purser image, fixed | `app-purser-hacker.bin` with `new_without_idle` | 483,704 | `a1e7d034…6587fc` | 0 differences | Enumerated |

The cause of the hang: the authenticator read its counter for the idle screen inside RTIC's `init`, where a Trussed
syscall never returns. Fixed in `purser-solo2` with `Authenticator::new_without_idle` (this pull request).

## getInfo of the fixed image

`status 0x00`; versions `FIDO_2_1`; extensions `purser`, `purser-approval`; AAGUID
`b7e32be4-9f7b-4120-affa-7eb8bafd3f2a`; options `rk: false, up: true, clientPin: false`; max message 7,609;
algorithms ML-DSA-65 (-49), ES256 (-7).

## The owner's hardware test (`purser_key_test.py`), 11 of 12 checks passed

| Check | Result |
|---|---|
| getInfo: algorithms `[-49, -7]` | pass |
| Set PIN | pass (`0x00`) |
| Make an ES256 approval credential (one touch) | pass: id 32 bytes, public key 64 bytes |
| Make an ML-DSA-65 approval credential (one touch) | pass: id 32 bytes, public key 1,952 bytes |
| One cent changed after the display | refused `0xF1`, 0.08 s, nothing signed |
| A text-direction control in the payee | refused `0xF3`, nothing signed |
| Another origin | refused `0xF4`, nothing signed |
| An approval credential without terms (blind signing) | refused `0xF6`, nothing signed |
| Approval of the sample terms, ES256 leg | signature verifies (`cryptography`) |
| Approval of the sample terms, ML-DSA-65 leg | signature verifies (`dilithium-py`), 3,309 bytes; one changed bit refused |
| Counters | 1 then 2 |
| No touch | `0x2F` after 30 s, nothing signed |
| A touch within 1.5 s | not shown: the owner touched later than 1.5 s, so the key signed, as it should; to repeat |

The approval took 5.45 s from request to answer, which includes the person's deliberate wait of about 2 s and the
touch. The signing time alone was not measured.

## Not shown here

- The PIN block after 8 wrong PINs (not run: it would block the owner's key).
- The binding of the two credentials (`finishPqLeg`) and a Purser Cloud approval with this key.
- What a key without a screen loses: the README's "What this loses".

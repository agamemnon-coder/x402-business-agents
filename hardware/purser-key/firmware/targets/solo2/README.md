# Purser Key on a SoloKeys Solo 2 Hacker

The Purser Key's authenticator (`purser-key-app`, unchanged apart from a per-board algorithm list) as one more app of
the Solo 2 firmware, on a **Solo 2 Hacker** (NXP LPC55S69, Cortex-M33, USB-A + NFC). The device has no screen: the
host shows the terms, and the key's touch button confirms. **A development key, never a CFO's**: read "What this
loses" first. Test money only. Built here on 4 December 2026; first flashed on 19 December 2026 (it hung in start-up, fixed below); the owner runs the checklist below.

| File | What it is |
|---|---|
| [purser-solo2/src/lib.rs](purser-solo2/src/lib.rs) | The CTAPHID app (vendor command `0x50`), the screenless `Panel` (touch button through Trussed, reading time on Trussed's clock), the AAGUID and algorithms |
| [solo2.patch](solo2.patch) | Against [solokeys/solo2](https://github.com/solokeys/solo2) `45311f0`: the `purser` feature of the lpc55 runner, the Purser ML-DSA backend in `solo-apps`' Trussed dispatch, `make build-purser-hacker` / `build-purser-evk`, libcrux at opt-level 3, the lock file |
| [build.sh](build.sh) | Clones solo2 at that commit into `build/` (git-ignored), applies the patch, builds |
| [stack-budget.py](stack-budget.py) | The image's RAM budget: static RAM, the stack left, the approval's call chain (static analysis) |
| [too-fast-touch.py](too-fast-touch.py) | Owner-run: repeats the too-fast-touch check (`0xF5`) on the flashed key, with a baseline and a last approval to show the refusals moved no counter; writes JSON for the run record |
| [too-fast-touch-on-emulator.py](too-fast-touch-on-emulator.py) | The same script against the emulator, no key needed (a fake HID device; the prompts play the finger) |

### Refreshing the patch's lock file

`solo2.patch` is `git diff` of the patched clone, lock file included. When the Purser crates' pinned dependencies
change (libcrux-ml-dsa 0.0.12 to 0.0.13, December 2026), `./build.sh` lets cargo update the clone's `Cargo.lock`
itself; then regenerate the patch and check it:

```sh
./build.sh                                                     # cargo resolves the new pins in build/solo2/Cargo.lock
(cd build/solo2 && cargo metadata --locked --format-version 1 >/dev/null)   # the lock matches every manifest
git -C build/solo2 diff > solo2.patch
git -C build/solo2 worktree add --detach /tmp/solo2-check 45311f0b6761187d409ea3e7ea34f896810eb156
git -C /tmp/solo2-check apply --check "$PWD/solo2.patch" && git -C build/solo2 worktree remove --force /tmp/solo2-check
```

Done on 20 December 2026: the patch now locks libcrux-ml-dsa 0.0.13 (with libcrux-intrinsics 0.0.11, -macros 0.0.5,
-platform 0.0.5, -secrets 0.0.9, -sha3 0.0.13, -traits 0.0.11), the versions the 19 December image was built with;
only lock-file lines changed, `cargo metadata --locked` passes and the patch applies to a clean `45311f0`.

## How a third-party Trussed app joins the Solo 2 firmware

The Solo 2 runner (`runners/lpc55`) owns one Trussed service with a multiplexed endpoint; each app gets a
`MultiplexedClient` made by `solo_apps::client::make_client(tag, dir, trussed, interrupt, backends)` and is listed in
`Apps`, then in `Apps::ctaphid_dispatch` (USB HID) and/or `Apps::apdu_dispatch` (CCID, NFC). Trussed extensions are
routed by `solo_apps::dispatch::Dispatch`, and a client reaches only the backends in its list. The patch:

- `solo-apps`, feature `purser`: `BackendIds::Purser`, `ExtensionIds::PurserMlDsa = 7`, one `MlDsaContext` held in the
  dispatch (not one per client: ~12 KB), reachable only from the client registered with `PURSER_BACKENDS`
  (`[Purser, Core]`); client tags 10 (`purser`, the app's keys and files) and 11 (`purserui`, Core only: the
  user-presence request and the uptime clock). The Purser extension runs in a function of its own, so the dispatch's
  other ~15 KB of locals are not under the signer.
- `runners/lpc55`, feature `purser`: `PurserApp` in `Apps`, on CTAPHID only (never NFC); the RP and origin it approves
  for are compiled in (`PURSER_RP_ID`, `PURSER_ORIGIN`; default `purser.localhost`). **`purser` with `no-buttons`
  does not compile**, nor with `test-up-control` except on the EVK board: a Purser build never signs without a touch.
- The Purser build is `--no-default-features` with only `admin-app` (kept for `solo2 update`, the version and the
  bootloader): no FIDO, PIV, OpenPGP, OATH or wallet, which do not fit beside ML-DSA-65 (below).

The app answers CTAPHID vendor command `0x50` (the Solo 2's admin app uses `0x51` to `0x72`, its secrets app `0x70`);
the payload is the Purser Key's CTAP2-style message (command byte, then CBOR), the answer a status byte, then CBOR,
exactly as the emulator's framed stdio. A browser's WebAuthn never reaches it; the Purser extension on the computer
does, over HID.

## What this loses: "what you see is what you sign"

The device checks everything the Purser Key checks before it signs: the terms are canonical and showable (no
control, bidi or invisible character), the challenge is SHA-256("purser/approve/v1" ‖ terms_sha256) of exactly these
terms, the origin and RP, the PIN, a counter value stored before use, and a touch at least 1.5 s after the request.
But **it shows nothing**: the payee, amount and IBAN the person reads are drawn by the computer. So:

- Malware on that computer can show the proposal the CFO expects and have the key sign the terms of **another
  pending proposal** (for which it builds the clientDataJSON itself). Purser accepts that signature for that other
  proposal. On the Purser Key and the Cardputer the device's own screen would show the other payee and amount.
- It cannot make the key sign terms Purser would accept for a proposal they are not (the hash is the challenge), nor
  sign without a touch, nor sign blind (an approval credential refuses a bare clientDataHash, `0xF6`).
- The 1.5 s reading time runs from the request, not from a picture on a screen.

Use it to run the firmware on real silicon (Trussed's keystore in PRINCE-encrypted internal flash, a real TRNG,
a real button), not to approve real payments. Its AAGUID says so: `b7e32be4-9f7b-4120-affa-7eb8bafd3f2a`, labelled
"Purser Key (Solo 2 Hacker, dev)" in `PURSER_PQ_AAGUIDS` (src/passkey/pqLegGuard.ts); self-asserted, attestation
"none", and its legs must say how they verified (`purser-uv: "pin"`), which counts only where the company allows a
PIN (`pq_policy pin_fallback`).

## Build

```sh
./build.sh          # → build/solo2/runners/lpc55/app-purser-hacker.bin
./build.sh evk      # → build/solo2/runners/lpc55/app-purser-evk.bin (LPCXpresso55S69-EVK: no PRINCE, UP over JTAG)
python3 stack-budget.py build/solo2/target/thumbv8m.main-none-eabi/release/runner
```

Needs Rust 1.97.0 with `thumbv8m.main-none-eabi` and `llvm-tools` (the Purser crates need 1.95; solo2 pins 1.94.1
for its own builds), `arm-none-eabi-gcc` (littlefs2's C; `apt-get install gcc-arm-none-eabi`), `flip-link` and
`cargo-binutils`. The Solo 2 firmware is `thumbv8m.main-none-eabi` (soft-float ABI), so the Purser crates are built
for that target here; they also check for `thumbv8m.main-none-eabihf` (../../README.md).

| 20 December 2026 (bound legs, per-credential counters, self attestation) | Figure |
|---|---|
| `app-purser-hacker.bin` | **484,984 bytes**, sha256 `96bcd928…c63e453d`, of the 512 KiB code region (39,304 spare) |
| Static RAM | 86,484 bytes, unchanged: 192,044 left for the stack |
| Approval chain by `stack-budget.py` | 7,784 + 41,084 (the app) + 129,616 (Trussed, of which libcrux 0.0.13's `sign_mut` 113,456) = **178,484**: **13,560** to spare before interrupts (the USB interrupt's 9,688 fits) |

`makeCredential` and `getAssertion` are no longer inlined into the app's `call`: inlined, their buffers shared one
frame (19,984 bytes) and the margin fell to 8,956, below the USB interrupt's 9,688; apart, the margin is 2,516 bytes
better than the image of 19 December (measured the same way: 11,044).

| 4 December 2026 | Figure |
|---|---|
| `app-purser-hacker.bin` | **470,448 bytes**, sha256 `fd9fba63…1d400cf8`, of the 512 KiB code region below the filesystem (53,840 spare) |
| Sections | `.text` 459,916, `.rodata` 10,156, `.data` 68, `.bss` 38,696, `.uninit` 47,720 |
| Static RAM | **86,484 bytes** of the 272 KiB contiguous SRAM0-4 (278,528): **192,044** left for the one stack |
| `app-purser-evk.bin` | 477,156 bytes; static RAM 91,116 (RAM stand-ins for storage, defmt) |
| Stock Solo 2 Hacker image, same tree (all apps) | `.text` 461,228, static RAM 92,388: no room for ML-DSA-65 beside it |

## RAM: does ML-DSA-65 fit the LPC55S69?

Only after two changes, and then with a thin margin. All figures in [measurements.json](../../measurements.json).

| | Stack, bytes | Where |
|---|---|---|
| ML-DSA-65 sign, as the emulator calls it (`mldsa::sign`) | 245,212 | QEMU Cortex-M33, opt-level s ([stack-probe](../../stack-probe)) |
| … through libcrux's `_mut` variants, expanded keys in a static scratch (`mldsa::sign_with`) | 220,516 | same |
| … with libcrux-ml-dsa built at opt-level 3 (LLVM overlaps its locals) | **112,780** | same |
| ML-DSA-65 key generation / verification at opt-level 3 | 81,236 / 102,452 | same |
| ML-DSA-87 sign, opt-level 3 | 164,076 | same: does not fit here, so this build makes ES256 and ML-DSA-65 keys only |

`measurements.json`'s 292 KiB (host x86_64) was the starting point; it is not what a Cortex-M33 needs. In the
image, the approval's worst chain by static analysis (`stack-budget.py`): the CTAPHID dispatch (7,784) + the Purser
app down to its Sign syscall (43,600, a bound over all its paths) + the Trussed service pended at priority 5
(129,224, of which libcrux's `sign_mut` 113,064, within 0.4 % of the QEMU figure) = **180,608 of 192,044: 11,436
bytes to spare** before interrupts. The USB interrupt (priority 6) takes 9,688 over direct calls, which fits; a whole
new CTAPHID message dispatched during the ~signature (30,624) or the NFC interrupt (13,836) would not. The firmware
links with `flip-link`: the stack sits below `.bss`/`.data`, so an overflow is a HardFault (the key stops; no
signature, no corrupted state), not silent corruption. **Measure on the EVK before trusting it** (checklist, step 3).
Levers if it is short: drop the NFC/CCID stack from the Purser build (~20 KB of static RAM), move the app's
signature buffers out of its frames (~7 KB), or an ML-DSA with a smaller working set (pqm4-style, not verified).

## Flash a Hacker key (owner)

**Risks, read first.** A Hacker has no debug probe over USB. An image that hangs *after* the runner's early start-up
can still be left: hold all three touch pads while plugging in, for 5 s (`is_bootrom_requested` in the runner), and
the key is back in the ROM bootloader (no LED). An image that never reaches that point needs SWD (a TC2030-CTX-NL
cable and a J-Link, per SoloKeys' guide). Validate the EVK build first when you can. **A Secure (production, locked) Solo 2 cannot take this firmware**:
it accepts only SoloKeys-signed images, and you must not try to unlock it. Flashing replaces the key's firmware:
its existing FIDO credentials, OATH secrets and PIV keys are no longer reachable (this build has no FIDO, OATH or
PIV app) and may be erased.

1. Check it is a Hacker, and which storage it has (the solo2 repository's `skills/flash-solo-hacker`):
   ```sh
   solo2 app admin locked     # must say unlocked; if locked (a Secure key), STOP
   lpc55 pfr native           # seal = false; KEYSTORE activation_code + prince_region_* non-empty = PRINCE
   ```
   This image is built for a **PRINCE-provisioned** Hacker (`board-solo2`, encrypted storage). If the KEYSTORE is
   all empty, stop and build with `no-encrypted-storage` added to `PURSER_HACKER` in the patched Makefile instead.
2. Validate on an LPCXpresso55S69-EVK first (J-Link, recoverable): `./build.sh evk`, then
   `JLinkExe -device LPC55S69 -if SWD -speed 4000` with `loadbin build/solo2/runners/lpc55/app-purser-evk.bin 0x0`.
3. Back up, then turn secure boot off. A new Hacker ships with `secure_boot_enabled: true` in its CMPA (the
   factory page; `seal` stays false), and the ROM then refuses this unsigned image. In the bootloader
   (`solo2 app admin maintenance`, then touch the key):
   ```sh
   lpc55 read-memory 0 524288 -o backup-program.bin   # and the CFPA pages (646656, 647168, 647680) and the
   lpc55 read-memory 648192 512 -o backup-cmpa.bin    # CMPA, 512 bytes each: the way back
   lpc55 pfr yaml > pfr.yaml                          # keep only the `factory-settings:` block in a copy, set
                                                      # secure-boot-enabled: false in it (the key the tool reads)
   lpc55 configure factory-settings -o cmpa-new.bin pfr-no-secure-boot.yaml   # dry run, to a file
   ```
   Compare `cmpa-new.bin` with `backup-cmpa.bin` byte for byte: exactly one byte may differ, offset `0x01F`
   (`SECURE_BOOT_CFG`, `C0` → `00`). Then write it (the same command without `-o`), read the page back and compare
   it with `cmpa-new.bin` (0 differences). On Windows, write the YAML with `Out-File -Encoding ascii`, not `>`.
4. Flash the Hacker through the ROM bootloader, and read it back before the first boot:
   ```sh
   lpc55 write-flash build/solo2/runners/lpc55/app-purser-hacker.bin
   lpc55 read-memory 0 <its size> -o check.bin       # byte for byte equal to the image, then:
   lpc55 reboot
   solo2 list && solo2 app admin version          # it came back
   ```
   If the key lights but the computer reports an unknown USB device (descriptor request failed), the image hung in
   start-up with USB attached: leave through the three-pad hold above. The first flashed key did exactly that
   (19 December 2026): the authenticator read its counter inside RTIC's `init`, where a Trussed syscall never
   returns; `purser-solo2` now builds it with `Authenticator::new_without_idle`, and an admin-only image
   (`--no-default-features --features board-solo2,admin-app`) enumerated normally on the same key.
   `solo2 update` is for SoloKeys' published firmware (or `--with` a secure-boot `.sb2` file); this build is a plain
   `.bin`, so it goes through the ROM bootloader as above. `solo2 update` is also the way back to stock firmware.
5. **After testing, lock it down.** A Hacker is unlocked by design: anyone holding it can flash firmware that reads
   its storage, PIN counter and keys included. Two ways:
   - **Wipe it** (recommended for a dev key): revoke its legs in Purser first (`revokePqLeg`); then flash a build
     with `format-filesystem` added to the features (the runner's recovery switch: it erases the internal
     filesystem, the Purser seeds, PIN and counter with it; a firmware update alone leaves the files in flash), and
     go back to stock firmware with `solo2 update`.
   - **Seal it** (**irreversible**): provision the LPC55S69's CMPA with secure boot on and the hash of a root key
     *you* hold, then set the PFR seal (`lpc55 pfr native` then reads `seal = true`). Afterwards it boots only images
     signed with that key, a lost key means no update ever again, and a mistake bricks it. The Solo 2 repository
     documents reading the seal, not setting it: follow NXP's LPC55S6x secure-boot provisioning (UM11126) with the
     `lpc55` host tool, and do it on the EVK first.

## Owner's test checklist (on the EVK, then on the Hacker)

Test money only; every term fictional (the emulator's sample terms). Each step says what must happen.

1. **Boot**: `solo2 list` shows the key; `solo2 app admin version` answers; the LED is idle.
2. **getInfo** (vendor `0x50`, payload `04`): status `00`, AAGUID `b7e32be4-…-7eb8bafd3f2a`, algorithms `[-49, -7]`
   only (no -50).
3. **Stack, on the EVK**: with a J-Link, paint RAM from the stack bottom (`0x20000000`) to the stack pointer before an
   approval, approve, read it back: the deepest overwritten word must leave at least 8 KB untouched. Repeat while
   sending CTAPHID pings on another channel. A HardFault here means the image does not fit: do not flash the Hacker.
4. **PIN**: setPIN, then eight wrong PINs block it (getPinRetries counts down; the eighth answers blocked).
5. **Enrol**: makeCredential ES256 and ML-DSA-65 approval credentials for `purser.localhost`; each waits for a touch
   (LED breathing) and times out after 30 s with no key made; asking only for -50 is refused (`0x26`) with no touch.
6. **Bind**: the binding of the two keys signs only after a touch; Purser's `finishPqLeg` accepts it with the label
   "post-quantum passkey (ML-DSA-65, Purser Key (Solo 2 Hacker, dev))".
7. **Approve**: the sample terms sign both legs after a touch ≥ 1.5 s after the request; a touch held from before
   the request, or a touch within 1.5 s, is refused (`0xF5`); no touch in 30 s, nothing signed; counters strictly
   increase across three approvals. The too-fast touch has its own script, below.
7a. **The too-fast touch, again** (not shown on 19 December: the touch came later than 1.5 s). On the computer the key
   is plugged into, with `pip install fido2==2.3.0 cryptography`:
   ```sh
   python3 too-fast-touch.py --out too-fast-touch.json            # two new credentials (one touch each), then:
   #   1/4 baseline: press Enter, wait ~3 s, touch                  -> 0x00, both legs signed
   #   2/4 finger NEXT to the pad, press Enter, touch the moment the LED breathes  -> 0xF5, nothing signed
   #       (if the key signed, the touch was slower than 1.5 s: it asks again, up to --tries times)
   #   4/4 last approval: counters exactly one above the baseline's -> the refusal moved no counter
   python3 too-fast-touch.py --held --out too-fast-touch.json     # also a touch held from before the request
   ```
   Add `--hw-id`/`--pq-id` (hex, printed by an earlier run) to reuse credentials; `--rp-id`/`--origin` if the image
   was built with other values. It asks for the PIN once (not stored, not printed) and never sets or blocks it.
   Commit the JSON with the run record. Checked against the emulator (`too-fast-touch-on-emulator.py`): 0xF5 on a
   touch 0.3 s after the request, 0x2F for a held touch, counters 1,1 then 2,2.
8. **Refusals**: one cent changed (`0xF1`), a bidi override in the payee (`0xF3`), a wrong origin (`0xF4`), the
   approval credential without terms (`0xF6`): each with no touch asked and no counter moved.
9. **Time**: note how long the ML-DSA-65 signature takes from touch to answer (not measured here; QEMU has no
   timing), and that the host does not time out (keepalives continue).
10. **Power cycle**: unplug, replug: the credentials, the PIN retries and the counter persist; the counter never
    goes back.
11. **Purser end to end: enrol, bind, approve** (not shown on 19 December: the binding through `finishPqLeg` and an
    approval through Purser's own code). On a Linux machine the key is plugged into (Node 22 or later, this repository
    with `npm ci`), with read and write access to the key's hidraw node (a udev rule for `1209:beee`, or `run0` on
    Purser OS, where only the trusted prompt's group may open a security key):
    ```sh
    npm run purser-key:pilot -- --out purser-key-pilot.json        # finds the key by its USB id, or --device /dev/hidrawN
    #   getInfo: AAGUID b7e32be4-..., algorithms -49, -7 (the post-quantum leg will be ML-DSA-65)
    #   PIN: reads the tries first (no try spent); asks once; below 4 tries it does not ask; a wrong PIN stops the run
    #   touch 1: the ES256 approval credential (enrolled as the CFO's passkey)
    #   touch 2: the ML-DSA-65 credential; touch 3: the binding of the two (finishPqLeg must accept it)
    #   no touch: one cent changed after the hash -> the key refuses 0xF1, nothing signed; Purser refuses it too
    #   touch 4, at least 1.5 s after the request: EUR 1,850.00 to Demo Supplier GmbH (fictional), both legs
    #   -> approved; the execution guard re-checks both signatures (nothing is paid)
    ```
    Against Purser's code on an in-memory ledger, never Purser Cloud or a bank; it never sets, changes or blocks the
    PIN; the JSON holds no PIN and only fingerprints of the credential ids. Commit it with the run record. Checked over
    the same HID framing against the emulator (`test/purser-key-hid.test.ts`).

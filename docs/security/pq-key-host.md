# The PQ key host: an ML-DSA-65 passkey sealed by the TPM 2.0

`purser-pq-key-host` (code: [`node-linux/pq-key-host/`](../../node-linux/pq-key-host/), Rust) is a Chrome native
messaging host for Purser's own browser extension. It holds the CFO's post-quantum passkey on the owner's Linux machine
(the Purser Security Node, [linux-node.md](linux-node.md)): an ML-DSA-65 key (COSE alg -49, RFC 9964) whose 32-byte
seed is sealed by the TPM 2.0 to the boot state and to a PIN, and released only to this process, for one signature,
after the person has confirmed outside the browser what is being signed. Test money only.

**What it does not change.** The money path is the same as for every other passkey: the server still checks the
signature, the challenge SHA-256("purser/approve/v1" || terms_sha256), the window and the hash again before any transfer
(invariants 1 and 2, [assurance.md](../assurance.md)). The host is one more place that refuses; it approves nothing on
its own.

## What it protects, and what not

TPM 2.0 has no ML-DSA engine today: a TPM cannot sign with ML-DSA itself. So the TPM **seals** the seed (it encrypts it
under a key that never leaves the chip, bound to a policy) and **releases** it to the signing process only when the
policy holds: the PIN is right and the boot state is the one it was sealed to. The signature is then computed in the
host process's memory, which holds the seed and the expanded key for milliseconds, in locked (non-swappable) pages, and
overwrites them right after.

| Protected against | How |
|---|---|
| Disk theft, a copied home directory or backup | The stored files are the TPM's sealed blobs (`sealed.pub`, `sealed.priv`) and public data. Only this TPM opens them (fixedTPM, fixedParent: TPM 2.0 Library Part 1, rev 1.83, 25.2.1); tested: blobs copied to another TPM are refused (`not_this_tpm`). |
| Offline PIN guessing | There is nothing offline to guess against: the PIN is the sealed object's authValue, checked inside the TPM, and each wrong one is counted by the TPM's dictionary-attack protection (Part 1, 19.8: `failedTries` up to `maxTries`, then lockout). Tested: a wrong PIN raises the TPM's lockout counter. |
| A tampered boot chain (another kernel, initrd, command line such as `init=/bin/sh`, Secure Boot turned off) | The seal's PCR policy (below). Tested on swtpm: a change in PCR 0, 2, 4, 7 or 9 (literal policy), an unsigned PCR 11 value or a PCR 11 policy signed by another key (signed policy) refuses the unseal (`boot_state_changed`). |
| The browser and the page | They never see the seed or the PIN. The page cannot start a dialog: the host shows its own window, from what it recomputed. |
| A silent signature | Every signature needs one OS confirmation window and one PIN entry; there is no session, no cache, no "remember". |
| Bus sniffing between CPU and a discrete TPM | The unseal runs in a policy session salted to the storage key with response encryption (Part 1, 19.6.11 and clause 21), and PolicyAuthValue proves the PIN with an HMAC instead of sending it (Part 1, 19.7.7.6). |

**Not protected:** malware running as the owner at the moment of signing. It could show the person one thing on the
screen and feed the host other terms, replace the dialog program, read the PIN as it is typed, or attach to the host if
it already has root. The host narrows this (it is not dumpable, so the same user cannot ptrace it; the config and the
binary are root's; the dialog shows the hash it recomputed, which the person compares with the approval page), but a
compromised session is out of scope. That is why the node is a dedicated machine (linux-node.md).

## The policy the seed is sealed to

Two modes, chosen in `/etc/purser/pq-key-host.json` (`pcrPolicy`):

- **signed (preferred)**: PolicyPCR(PCR 11) ; PolicyAuthorize(the owner's PCR-signing key) ; PolicyPCR(PCR 7, literal) ;
  PolicyAuthValue. The machine boots a Unified Kernel Image whose PCR 11 values (kernel, initrd, command line, boot
  phases) the owner signed with `ukify`/`systemd-measure`; the host reads the signature JSON systemd publishes
  (`/run/systemd/tpm2-pcr-signature.json`, fields `pcrs`, `pkfp`, `pol`, `sig`, as systemd's
  `src/shared/predict-measure.c` builds them) and the TPM checks the signature itself (TPM2_VerifySignature, then
  TPM2_PolicyAuthorize). A signed OS update keeps working; an unsigned kernel, initrd or command line does not. This is
  the TCG's own answer to "PCR brittleness" (Part 1, 19.7.11, Figure 16).
- **literal**: PolicyPCR(the current values of PCR 0, 2, 4, 7, 9) ; PolicyAuthValue. Simpler, but every firmware, boot
  loader or kernel update changes a PCR and the credential must be made again.

The disk (LUKS2) and the service credentials use the same boot policy ([linux-node.md](linux-node.md), "One boot policy
for everything").

## Native messaging protocol `purser.pq-key-host/v1`

Host name `com.purser.pq_key_host`. Framing as Chrome documents it: a 32-bit length in native byte order
(little-endian on x86-64) then UTF-8 JSON; Chrome sends at most 64 MiB and accepts at most 1 MB from a host; Chrome
passes the caller's origin as the first argument on Linux (developer.chrome.com, "Native messaging", opened 4 Dec
2026). This host accepts at most **64 KiB** per message, exactly one argument, and only the `allowedOrigin` of its
root-owned config; anything else is answered `caller_refused` and the process exits. Chrome starts a new host process
for each `sendNativeMessage()`; with `connectNative()` one process handles at most 16 messages, each on its own.

Every request is strict JSON **without numbers** (Purser's terms carry money as strings), without duplicate member
names, at most 16 levels deep, with no member the op does not define. The TypeScript side (zod) is
[`src/passkey/pqKeyHost.ts`](../../src/passkey/pqKeyHost.ts); the Rust side checks the same rules with its own parser.

```jsonc
// hello: what the host is and which credentials it holds (no TPM access, no dialog)
{"protocol":"purser.pq-key-host/v1","id":"m1","op":"hello"}
// create: one confirmation window, then a new PIN twice; returns the COSE AKP key
{"protocol":"purser.pq-key-host/v1","id":"m2","op":"create","rpId":"purser.example","userName":"cfo@northwind.example"}
// sign: the exact terms object and the clientDataJSON the extension built
{"protocol":"purser.pq-key-host/v1","id":"m3","op":"sign","rpId":"purser.example","credentialId":"<22 base64url>",
 "decision":"approve","terms":{"schema":"kit11.approval-terms/v1","kind":"invoice_payment","proposal_id":"P-0042",
 "expires_at":"2026-12-04T12:00:00Z","amount":"1850.00","currency":"EUR","beneficiary_name":"…"},
 "clientDataJSON":"<base64url>"}
```

For `sign` the host, in this order: checks the RP and the credential; recomputes `terms_sha256 = SHA-256(JCS(terms))`
(and, for `reject`, SHA-256("kit11 reject v1 " + terms_sha256)); refuses expired terms and `owners_execute` terms;
recomputes the challenge and refuses a clientDataJSON whose `challenge` differs, whose `type` is not `webauthn.get`,
whose `origin` is not configured for the RP, or that is cross-origin (`client_data_refused`: one cent changed after the
challenge was made ends here, before any dialog); shows the confirmation window (origin, proposal, payee, amount,
currency, expiry, the terms hash in groups of eight); asks the PIN through pinentry; unseals; derives the key from the
seed and checks it is this credential's; builds `authenticatorData = SHA-256(rpId) || 0x05 (UP, UV) || 0x00000000`;
signs `authenticatorData || SHA-256(clientDataJSON)` with ML-DSA-65, pure, empty context; zeroizes.

Answers: `{"protocol","id","op","ok":true,...}` or `{"protocol","id","op","ok":false,"error":{"code","message"}}` with
`code` one of `bad_message`, `bad_protocol`, `caller_refused`, `not_configured`, `unknown_rp`, `unknown_credential`,
`terms_refused`, `client_data_refused`, `user_refused`, `pin_too_short`, `pin_mismatch`, `pin_wrong` (with
`lockout.failedTries` and `lockout.maxTries` from the TPM), `tpm_lockout`, `boot_state_changed`, `not_this_tpm`,
`tpm_error`, `second_factor_failed`, `memory_not_locked`, `internal`. A sign answer carries `credentialId`,
`authenticatorData`, `signature` (3,309 bytes), `termsSha256`, `decisionSha256`, `userHandle: null`;
`verifyHostAssertion()` checks it with the server's verifier (`src/passkey/mlDsa.ts`) before the extension uses it.

The protocol string is the version: a change to any message is `purser.pq-key-host/v2`, and v1 hosts refuse it.

## Second factor (optional): a YubiKey

With `secondFactor.program` set, `create` enrols a FIDO2 credential with the hmac-secret extension and every `sign`
needs the key's touch: the 32 bytes the authenticator derives from a stored salt join the PIN in the sealed object's
authValue, so the TPM opens the seed only with the PIN **and** the YubiKey; a wrong key counts against the TPM's lockout
like a wrong PIN (tested with a fake program). The shipped program
[`fido2-hmac-secret.sh`](../../node-linux/pq-key-host/install/fido2-hmac-secret.sh) uses libfido2's `fido2-cred -M -h`
and `fido2-assert -G -h` (their manuals list the hmac-secret as assertion output line 5). It has **not** been run
against a YubiKey in this repository.

## Memory

At start the host sets RLIMIT_CORE to 0, PR_SET_DUMPABLE to 0 and PR_SET_NO_NEW_PRIVS, and locks all its pages
(`mlockall(MCL_CURRENT | MCL_FUTURE)`). If the lock fails, `create` and `sign` are refused (`memory_not_locked`). The
seed, the 4,032-byte expanded signing key and the signing randomness sit in buffers the host owns, each `mlock`ed, and
are overwritten with `zeroize` right after the one signature; a 64 KiB stretch of stack is overwritten afterwards (best
effort: Rust gives no guarantee where a callee put its temporaries, which is why `mlockall` comes first). The TPM's
unsealed bytes are wrapped in `Zeroizing` until copied.

## Dependencies, pinned (`Cargo.toml`, `Cargo.lock`, `cargo build --release --locked`)

- **libcrux-ml-dsa 0.0.12** (Cryspen). Its README: "The portable and AVX2 code for field arithmetic, NTT polynomial
  arithmetic, and serialization is formally verified using hax and F*." The host calls the **portable** instantiation
  explicitly. That is not a proof of the whole signing algorithm, and the crate is at 0.0.x; it was preferred over
  unverified crates for that partial proof. Cross-checked in `cargo test`: the same seed gives the same public key as
  `@noble/post-quantum` 0.7.1 (the server's and the extension's library).
- **tss-esapi 7.6.0** (tpm2-tss's ESAPI from Rust): one process, one TPM connection, no tpm2-tools, nothing secret in
  argv, a file or a shell.
- zeroize 1.9.2, sha2 0.10.9, serde 1.0.229, serde_json 1.0.157, base64 0.22.1, getrandom 0.2.17, libc 0.2.191.

## Tests

`test/linux-node-pq-key-host.test.ts` runs the built host against **swtpm** (socket mode on 127.0.0.1) with tpm2-tools
moving PCRs (`TPM2TOOLS_TCTI`), fake zenity and pinentry programs, and verifies every signature with
`src/passkey/mlDsa.ts`. On 4 Dec 2026, in this repository's build container (swtpm 0.7.3, tpm2-tools 5.6, tpm2-tss 4.0.1,
Ubuntu 24.04), all 24 passed: create; sign (one window, one PIN, the window shows payee, amount, currency, origin and the
grouped hash); a rejection; one cent changed refused before any dialog; expired terms and a JSON number refused;
refused confirmation asks no PIN; wrong PIN raises the TPM's lockout counter; PCR 7, 4, 9, 0 and 2 each break the seal
and a reboot into the sealed state restores it; blobs copied to another TPM refused; signed policy: signed PCR 11 works,
an unsigned kernel/command line is refused, a signed update keeps working, another key's signature is refused, a PCR 7
change is refused; second factor right and wrong; the caller, the framing (64 KiB), unknown members, versions, ops and
RPs. `cargo test` adds 10 unit tests, including the JCS hash of a committed record
(`docs/film/under-the-hood/try-proof.json`). Without swtpm, tpm2-tools or the built host the integration tests skip
and say why. A real TPM (the ThinkPad's) has not run them; the owner's first `create` is that test.

One lesson from swtpm worth keeping: a TPM that loses power without TPM2_Shutdown counts it as a failed try (Part 1,
19.8.6). Unclean power-offs of the node use up PIN tries.

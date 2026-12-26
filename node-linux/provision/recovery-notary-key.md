# The offline recovery notary key (N-recovery)

Quorum is designed on the approval-notary branch. This node supports two roles in it:

- **Notary N2, online**: `purser-notary.service`, keys sealed to this machine's TPM (`notary-keys.sh`).
- **The recovery notary key, offline**: a third notary key pair that is never on a running server. It exists only as
  Shamir shares (`npm run key-split`, `src/cli/keySplit.ts`, `src/crypto/shamir.ts`), and is put together only in a
  recovery ceremony, when N1 or N2 is lost and the quorum must still be reached or the notary set re-keyed.

## Making it (once)

On this ThinkPad, booted from the Fedora live image with **no network** (Wi-Fi off in firmware, no cable), never from
the installed system:

1. Copy the repository on a USB stick, `npm ci --offline` from a prepared cache, or bring a built `notary/` and the
   repository's `src/cli/keySplit.ts`.
2. Make the key pair on a tmpfs: `mkdir -m 700 /run/rk && NOTARY_DATA_DIR=/run/rk node notary/dist/cli.js keys --create`.
   Write down the public keys it prints (they are pinned in Purser as the recovery notary's). Run again, it makes nothing.
3. Split each key file, 2 of 3:
   `npm run key-split -- split --k 2 --n 3 --in /run/rk/notary-ed25519.pem --out /run/rk/shares-ed --labels owner,safe,advisor`
   and the same for `notary-ml-dsa-65.seed`. key-split refuses a secret file others can read, never writes inside a git
   working tree, and reads the shares back before it says done.
4. Copy each share set to its holder's medium (paper via `inspect` is not enough: the share file itself is needed),
   then `shred -u` everything under `/run/rk` and power off. Nothing of the recovery key reaches this node's disk.

## Using it (recovery ceremony)

Offline again (live image, no network): `npm run key-split -- combine <share> <share> --out /run/rk/notary-ed25519.pem`
(and the seed), run the notary from that tmpfs for the one co-signature or re-key the quorum needs, then shred and power
off. Two people are present; the event is written in the owner's log. Test money only: no figure here comes from a
real ceremony, none has been held.

#!/bin/bash
# Makes the Linux witness's ML-DSA-44 key (a 32-byte seed, hex, the witness server's file format) on a tmpfs and seals
# it as a TPM-bound systemd credential. The witness prints its vkey at start; the owner pins it where Purser lists its
# witnesses.
#
#   sudo node-linux/provision/witness-key.sh
set -euo pipefail
umask 077
here="$(cd "$(dirname "$0")" && pwd)"
work=$(mktemp -d -p /run purser-witness-key.XXXXXX)
trap 'find "$work" -type f -exec shred -u {} + 2>/dev/null; rm -rf "$work"' EXIT
head -c 32 /dev/urandom | od -An -v -tx1 | tr -d ' \n' > "$work/witness.key"
echo >> "$work/witness.key"
"$here/seal-credential.sh" witness.key "$work/witness.key" /etc/credstore.encrypted/purser-witness.key.cred
install -d -m 0700 -o purser-witness -g purser-witness /var/lib/purser-witness
ln -sfn /run/purser-witness/witness.key /var/lib/purser-witness/witness.key
echo "done: write /etc/purser/witness.env (WITNESS_NAME, WITNESS_LOG_VKEYS), start purser-witness.service, pin its vkey"

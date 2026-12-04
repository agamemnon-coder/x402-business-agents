#!/bin/bash
# Makes notary N2's key pair on this machine and seals it as TPM-bound systemd credentials; the plaintext lives only on
# a tmpfs for the seconds this takes. Then the notary prints its public keys at its first start (event
# "notary.public_keys"): the owner compares them and pins them in Purser, as for N1 (approval-notary docs).
#
#   sudo node-linux/provision/notary-keys.sh
#
# The notary's own code makes the keys (notary/dist/cli.js keys, approval-notary branch), with NOTARY_DATA_DIR on a
# private tmpfs; nothing of the notary is changed. Needs the notary installed under /opt/purser/notary.
set -euo pipefail
umask 077
here="$(cd "$(dirname "$0")" && pwd)"
work=$(mktemp -d -p /run purser-notary-keys.XXXXXX)
trap 'find "$work" -type f -exec shred -u {} + 2>/dev/null; rm -rf "$work"' EXIT
NOTARY_DATA_DIR="$work" /usr/bin/node /opt/purser/notary/dist/cli.js keys >/dev/null
for f in notary-ed25519.pem notary-ml-dsa-65.seed; do
  [ -s "$work/$f" ] || { echo "the notary did not write $f" >&2; exit 1; }
done
"$here/seal-credential.sh" notary-ed25519.pem "$work/notary-ed25519.pem" /etc/credstore.encrypted/purser-notary-ed25519.pem.cred
"$here/seal-credential.sh" notary-ml-dsa-65.seed "$work/notary-ml-dsa-65.seed" /etc/credstore.encrypted/purser-notary-ml-dsa-65.seed.cred
# The notary reads its keys from its data dir: two symlinks into the unit's RuntimeDirectory, filled at each start.
install -d -m 0700 -o purser-notary -g purser-notary /var/lib/purser-notary
ln -sfn /run/purser-notary/notary-ed25519.pem /var/lib/purser-notary/notary-ed25519.pem
ln -sfn /run/purser-notary/notary-ml-dsa-65.seed /var/lib/purser-notary/notary-ml-dsa-65.seed
echo "done: start purser-notary.service and compare the public keys it logs (journalctl -u purser-notary)"

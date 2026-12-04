#!/bin/bash
# Encrypts one service key as a systemd credential bound to this machine's TPM 2.0 and the host key, to PCR 7 (Secure
# Boot state) and, when the machine boots a signed UKI, to the owner's signed PCR 11 policy: the same boot policy as the
# disk and the PQ key host (docs/security/linux-node.md, "One boot policy for everything").
#
#   sudo node-linux/provision/seal-credential.sh <credential name> <plaintext file on tmpfs> <output .cred>
#
# The plaintext must be on a tmpfs (/run, /dev/shm): it is overwritten and removed after encryption, and it must never
# have touched the disk. Then the result is decrypted once to check it opens under the current boot. Nothing is printed
# but the paths.
set -euo pipefail
umask 077

name="${1:?credential name}"
in="${2:?plaintext file}"
out="${3:?output .cred}"
[[ "$name" =~ ^[A-Za-z0-9._-]{1,64}$ ]] || { echo "bad credential name" >&2; exit 2; }
fs=$(stat -f -c %T "$in")
[ "$fs" = "tmpfs" ] || [ "$fs" = "ramfs" ] || { echo "refused: $in is on $fs, not tmpfs/ramfs" >&2; exit 1; }
[ -e "$out" ] && { echo "refused: $out exists" >&2; exit 1; }

pubkey=""
for d in /etc/systemd /run/systemd /usr/lib/systemd; do
  [ -f "$d/tpm2-pcr-public-key.pem" ] && { pubkey="$d/tpm2-pcr-public-key.pem"; break; }
done

args=(--with-key=host+tpm2 --tpm2-device=auto --tpm2-pcrs=7 --name="$name")
if [ -n "$pubkey" ]; then
  # Signed PCR 11 policy (systemd-creds(1): --tpm2-public-key=, --tpm2-public-key-pcrs=, default PCR 11).
  args+=(--tpm2-public-key="$pubkey" --tpm2-public-key-pcrs=11)
  echo "binding to PCR 7 and to the signed PCR 11 policy of $pubkey"
else
  echo "no tpm2-pcr-public-key.pem: binding to PCR 7 only (set up the signed UKI first: docs/security/linux-node.md)"
fi
mkdir -p "$(dirname "$out")"
systemd-creds encrypt "${args[@]}" "$in" "$out"
systemd-creds decrypt --name="$name" "$out" - | cmp -s - "$in" || { echo "refused: the credential does not open to the same bytes" >&2; rm -f "$out"; exit 1; }
shred -u "$in" 2>/dev/null || { : > "$in"; rm -f "$in"; }
chmod 0600 "$out"
echo "sealed: $out"

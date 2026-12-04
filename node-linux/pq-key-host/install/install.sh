#!/bin/bash
# Builds and installs the PQ key host. Run from a clone, as the owner, with sudo for the system parts:
#
#   node-linux/pq-key-host/install/install.sh <extension id (32 letters a-p)>
#
# Installs (the layout node-linux/README.md promises the appliance image):
#   /usr/local/lib/purser/purser-pq-key-host                  root:root 0755, built with `cargo build --release --locked`
#   /usr/local/lib/purser/fido2-hmac-secret.sh                root:root 0755 (optional second factor)
#   /etc/purser/pq-key-host.json                              root:root 0644, from pq-key-host.example.json, edited by you
#   ~/.config/google-chrome/NativeMessagingHosts/com.purser.pq_key_host.json   the manifest (Chrome)
#   ~/.config/chromium/NativeMessagingHosts/com.purser.pq_key_host.json        the manifest (Chromium)
# The user must be in group `tss` to open /dev/tpmrm0 (Fedora's tpm2-tss package grants that group access).
set -euo pipefail
ext="${1:?extension id}"
[[ "$ext" =~ ^[a-p]{32}$ ]] || { echo "an extension id is 32 letters a-p" >&2; exit 2; }
here="$(cd "$(dirname "$0")" && pwd)"
crate="$(dirname "$here")"

(cd "$crate" && cargo build --release --locked)
sudo install -d -m 0755 /usr/local/lib/purser /etc/purser
sudo install -m 0755 -o root -g root "$crate/target/release/purser-pq-key-host" /usr/local/lib/purser/purser-pq-key-host
sudo install -m 0755 -o root -g root "$here/fido2-hmac-secret.sh" /usr/local/lib/purser/fido2-hmac-secret.sh
if [ ! -e /etc/purser/pq-key-host.json ]; then
  sed "s/EXTENSION_ID_PLACEHOLDER/$ext/" "$here/pq-key-host.example.json" | sudo install -m 0644 -o root -g root /dev/stdin /etc/purser/pq-key-host.json
  echo "wrote /etc/purser/pq-key-host.json: set relyingParties and pcrPolicy before the first use"
fi
for d in "$HOME/.config/google-chrome/NativeMessagingHosts" "$HOME/.config/chromium/NativeMessagingHosts"; do
  mkdir -p "$d"
  sed "s/EXTENSION_ID_PLACEHOLDER/$ext/" "$here/com.purser.pq_key_host.json" > "$d/com.purser.pq_key_host.json"
  chmod 0644 "$d/com.purser.pq_key_host.json"
done
id -nG | tr ' ' '\n' | grep -qx tss || echo "add yourself to group tss (sudo usermod -aG tss $USER) and log in again"
/usr/local/lib/purser/purser-pq-key-host --version

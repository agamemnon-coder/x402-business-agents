#!/usr/bin/env bash
# Purser approval notary: install or update on Linux with systemd (N2, the owner's ThinkPad; docs/security/approval-notary.md).
# Run as root from a checkout of this repository:  sudo notary/deploy/linux/install.sh notary2.example.com
# Idempotent. Downloads Node.js and Caddy at exact versions, refused unless their SHA-256 is the one pinned here
# (checked 4 Dec 2026 against Node's SHASUMS256.txt and Caddy's release checksums). No secret is asked for or written:
# the notary makes its own key pair in /var/lib/purser-notary on first start.
set -euo pipefail

DOMAIN="${1:?usage: install.sh DOMAIN (the domain of this notary)}"
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "not a domain: $DOMAIN" >&2; exit 2; }
[[ "$(id -u)" == 0 ]] || { echo "run as root" >&2; exit 2; }
[[ "$(uname -m)" == x86_64 ]] || { echo "the pinned downloads are for x86_64" >&2; exit 2; }

NODE_URL="https://nodejs.org/dist/v26.13.1/node-v26.13.1-linux-x64.tar.xz"
NODE_SHA256="5c063e46bab0fbc1c17cc445d7ff129cbdcd0471be6ed83b6ab864f8143bc864"
CADDY_URL="https://github.com/caddyserver/caddy/releases/download/v2.11.4/caddy_2.11.4_linux_amd64.tar.gz"
CADDY_SHA256="527fbf917c39189a1e3b31d34fa955601680b2d5c8055d2a87b8b9588dec7bb9"

REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
OPT=/opt/purser-notary
DL="$OPT/downloads"
install -d -m 0755 "$OPT" "$DL"

pinned() { # url sha256 out
  if [[ -f "$3" ]] && echo "$2  $3" | sha256sum -c --quiet - 2>/dev/null; then return; fi
  curl -fsSL --proto '=https' --tlsv1.2 -o "$3" "$1"
  echo "$2  $3" | sha256sum -c --quiet - || { rm -f "$3"; echo "SHA-256 mismatch for $1; nothing installed from it" >&2; exit 1; }
}
pinned "$NODE_URL" "$NODE_SHA256" "$DL/node.tar.xz"
pinned "$CADDY_URL" "$CADDY_SHA256" "$DL/caddy.tar.gz"

systemctl stop purser-notary purser-notary-caddy 2>/dev/null || true
rm -rf "$OPT/node" && install -d "$OPT/node" && tar -xJf "$DL/node.tar.xz" -C "$OPT/node" --strip-components=1
install -d "$OPT/caddy" && tar -xzf "$DL/caddy.tar.gz" -C "$OPT/caddy" caddy
sed "s/notary.example.com/$DOMAIN/" "$REPO/notary/deploy/Caddyfile" > "$OPT/caddy/Caddyfile"

# The notary, built with the pinned Node (npm ci checks every dependency against the lockfile), production deps only.
rm -rf "$OPT/app" && install -d "$OPT/app"
cp -r "$REPO/notary/package.json" "$REPO/notary/package-lock.json" "$REPO/notary/tsconfig.json" "$REPO/notary/src" "$OPT/app/"
( cd "$OPT/app" && PATH="$OPT/node/bin:$PATH" npm ci --no-audit --no-fund --ignore-scripts && PATH="$OPT/node/bin:$PATH" npm run build && PATH="$OPT/node/bin:$PATH" npm prune --omit=dev --no-audit --no-fund )
chown -R root:root "$OPT"

id purser-notary >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin purser-notary
id purser-notary-caddy >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin purser-notary-caddy
install -m 0644 "$REPO/notary/deploy/linux/purser-notary.service" /etc/systemd/system/purser-notary.service
install -m 0644 "$REPO/notary/deploy/linux/purser-notary-caddy.service" /etc/systemd/system/purser-notary-caddy.service
systemctl daemon-reload
systemctl enable --now purser-notary purser-notary-caddy

for _ in $(seq 1 30); do curl -fsS http://127.0.0.1:8787/healthz >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:8787/healthz
echo "The notary's public keys, to pin in Purser (not secret):"
# As the service's own user: the notary opens key files for no one else, root included.
runuser -u purser-notary -- env NOTARY_DATA_DIR=/var/lib/purser-notary "$OPT/node/bin/node" "$OPT/app/dist/cli.js" keys
echo "Next: back the key files up (docs/security/approval-notary.md, key backup); allow inbound TCP 443 only."

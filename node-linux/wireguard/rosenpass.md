# Rosenpass on the Linux side

Rosenpass is a post-quantum key exchange that "works best and most natively with WireGuard"; it can also run alone and
write a fresh key to a file about every two minutes (rosenpass.eu/docs/rosenpass-tool, opened 4 Dec 2026). That page
documents Linux packages and static binaries only and says nothing about Windows.

So, for this node:

- **ThinkPad (N2) to the Windows VPS (N1)**: no Rosenpass (no Windows peer to run it). The quantum-safe layer is the
  mutual TLS 1.3 with X25519MLKEM768 inside the tunnel (`caddy/Caddyfile`), plus a static WireGuard PresharedKey made
  offline with `wg genpsk` and moved by hand.
- **ThinkPad to another Linux machine** (a second Linux witness, the owner's Linux admin laptop): run Rosenpass on both
  and let it set the peer's PresharedKey, so WireGuard's own session keys depend on a post-quantum exchange too.
  Whether Fedora 45 packages Rosenpass was not checked for this document: if it does not, install the release's static
  binary, check its signature, and give it its own systemd unit with the same sandbox as the others.

Not tested here: this repository has no Rosenpass in its CI and no record of a Rosenpass exchange.

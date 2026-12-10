# DNS and time integrity (P06-034)

**DNS.** The node resolves nothing itself for the money path: egress goes only through the proxy (`purser-egress`),
which resolves through DNS-over-TLS to a fixed resolver and refuses private-address answers (rebinding). DNSSEC
validation is on at that resolver. The uplink network unit sets `UseDNS=no` so DHCP cannot inject a resolver.

**Time.** Approvals, windows and certificates depend on time. The node takes time from several NTS-authenticated
servers (chrony with `nts` sources); the secure clock (`src/time/secureClock.ts`) only accepts an interval most
sources agree on and records outvoted ones. Purser Cloud uses Cloudflare's clock; a window is never decided by a
client's clock.

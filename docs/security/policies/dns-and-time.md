# DNS and time integrity (P06-034)

**DNS.** systemd-resolved with DNS-over-TLS and DNSSEC validation on, to fixed resolvers (Quad9, Cloudflare), no
fallback, no LLMNR or mDNS (`appliance/mkosi.extra/usr/lib/systemd/resolved.conf.d/`). The uplink sets `UseDNS=no`,
so DHCP cannot inject a resolver. Egress for the money path goes only through the proxy (`purser-egress`), which refuses
private-address answers (DNS rebinding).

**Time.** chrony with NTS-authenticated sources keeps the time (`appliance/mkosi.extra/usr/lib/purser/chrony.conf`);
timesyncd is configured to ask nobody. The secure clock (`src/time/secureClock.ts`) accepts only an interval most
sources agree on and records outvoted ones. Purser Cloud uses Cloudflare's clock; a window is never decided by a
client's clock.

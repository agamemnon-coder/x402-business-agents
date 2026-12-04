// The firewall as Settings, Network shows it: read-only, one row per rule of /usr/lib/purser/nftables.conf, with who
// may send, to where, and why, in Dutch and English. test/purser-os-shell.test.ts holds this table to the ruleset both
// ways (every row is in the file, verbatim; every accept or drop in the file is a row), so the view cannot drift from
// what the kernel enforces. The live contents of the sets (which addresses are allowed now) come from settingsd.
export interface Rule {
  id: string;
  chain: "input" | "output" | "forward";
  verdict: "accept" | "drop";
  /** The rule's matchers and verdict exactly as in nftables.conf (without its comment). */
  nft: string;
  who: string;
  to: string;
  why: { nl: string; en: string };
}

export const POLICIES = [
  { chain: "input", policy: "drop", nl: "Inkomend: alles geweigerd, behalve antwoorden", en: "Inbound: everything dropped, except replies" },
  { chain: "forward", policy: "drop", nl: "Doorsturen: nooit (geen router)", en: "Forwarding: never (not a router)" },
  { chain: "output", policy: "drop", nl: "Uitgaand: alles geweigerd, behalve de regels hieronder", en: "Outbound: everything dropped, except the rules below" },
] as const;

export const RULES: readonly Rule[] = [
  { id: "in-established", chain: "input", verdict: "accept", nft: "ct state established,related accept", who: "—", to: "—", why: { nl: "Antwoorden op verbindingen die deze machine zelf opende", en: "Replies to connections this machine opened" } },
  { id: "in-loopback", chain: "input", verdict: "accept", nft: 'iif "lo" accept', who: "—", to: "lo", why: { nl: "Verkeer binnen de machine", en: "Traffic inside the machine" } },
  { id: "in-nd", chain: "input", verdict: "accept", nft: "meta l4proto ipv6-icmp icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert, nd-router-advert } ip6 hoplimit 255 accept", who: "the link", to: "—", why: { nl: "IPv6-buurontdekking, alleen van de eigen link (hop limit 255)", en: "IPv6 neighbour discovery, from the link itself only (hop limit 255)" } },
  { id: "in-log", chain: "input", verdict: "drop", nft: 'counter log prefix "purser-nft-in-drop: " level info limit rate 10/minute', who: "anyone", to: "—", why: { nl: "Al het andere: geweigerd en gelogd (max. 10 per minuut)", en: "Everything else: dropped and logged (at most 10 a minute)" } },
  { id: "fwd-log", chain: "forward", verdict: "drop", nft: 'counter log prefix "purser-nft-fwd-drop: " level warn limit rate 10/minute', who: "anyone", to: "—", why: { nl: "Doorsturen: geweigerd en gelogd", en: "Forwarding: dropped and logged" } },
  { id: "out-established", chain: "output", verdict: "accept", nft: "ct state established,related accept", who: "—", to: "—", why: { nl: "Verbindingen die al zijn toegestaan", en: "Connections already allowed" } },
  { id: "out-shell-port", chain: "output", verdict: "drop", nft: 'oif "lo" tcp dport 8450 meta skuid != "approver" counter drop', who: "everyone but approver", to: "127.0.0.1:8450", why: { nl: "De shell: alleen de kiosk van de approver", en: "The shell: the approver's kiosk only" } },
  { id: "out-proxy-port", chain: "output", verdict: "drop", nft: 'oif "lo" tcp dport 8451 meta skuid != "approver" counter drop', who: "everyone but approver", to: "127.0.0.1:8451", why: { nl: "De egress-proxy: alleen de kiosk", en: "The egress proxy: the kiosk only" } },
  { id: "out-fetch-port", chain: "output", verdict: "drop", nft: 'oif "lo" tcp dport 8452 meta skuid != "purser-fetch" counter drop', who: "everyone but purser-fetch", to: "127.0.0.1:8452", why: { nl: "De fetch-proxy: alleen purser-fetchd (GitHub, Purser Cloud, SIEM)", en: "The fetch proxy: purser-fetchd only (GitHub, Purser Cloud, SIEM)" } },
  { id: "out-web-local", chain: "output", verdict: "drop", nft: 'oif "lo" meta skuid "purser-web" tcp dport != 8460 counter drop', who: "purser-web", to: "127.0.0.1, all but 8460", why: { nl: "De veilige browser bereikt alleen zijn eigen proxy: nooit de shell, de sleutels of de notaris", en: "The secure browser reaches its own proxy only: never the shell, the keys or the notary" } },
  { id: "out-web-port", chain: "output", verdict: "drop", nft: 'oif "lo" tcp dport 8460 meta skuid != "purser-web" counter drop', who: "everyone but purser-web", to: "127.0.0.1:8460", why: { nl: "De proxy van de browser: alleen de browser", en: "The browser's proxy: the browser only" } },
  { id: "out-loopback", chain: "output", verdict: "accept", nft: 'oif "lo" accept', who: "local", to: "lo", why: { nl: "Verkeer binnen de machine (de lokale resolver, de shell)", en: "Traffic inside the machine (the local resolver, the shell)" } },
  { id: "out-dhcp4", chain: "output", verdict: "accept", nft: 'meta skuid "systemd-network" udp sport 68 udp dport 67 accept', who: "systemd-network", to: "DHCPv4 server", why: { nl: "Een adres op het netwerk, alleen via networkd", en: "An address on the network, from networkd only" } },
  { id: "out-dhcp6", chain: "output", verdict: "accept", nft: 'meta skuid "systemd-network" udp sport 546 udp dport 547 accept', who: "systemd-network", to: "DHCPv6 server", why: { nl: "Idem, IPv6", en: "The same, IPv6" } },
  { id: "out-nd", chain: "output", verdict: "accept", nft: "meta l4proto ipv6-icmp icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert, nd-router-solicit } accept", who: "kernel", to: "the link", why: { nl: "IPv6-buurontdekking", en: "IPv6 neighbour discovery" } },
  { id: "out-tunnel", chain: "output", verdict: "accept", nft: "ip daddr . udp dport @tunnel_endpoints accept", who: "WireGuard, Rosenpass", to: "@tunnel_endpoints", why: { nl: "De tunnel naar N1, alleen naar het ingestelde eindpunt", en: "The tunnel to N1, to the configured endpoint only" } },
  { id: "out-tunnel6", chain: "output", verdict: "accept", nft: "ip6 daddr . udp dport @tunnel_endpoints6 accept", who: "WireGuard, Rosenpass", to: "@tunnel_endpoints6", why: { nl: "Idem, IPv6", en: "The same, IPv6" } },
  { id: "out-notary", chain: "output", verdict: "accept", nft: 'meta skuid "purser-notary" ip daddr . tcp dport @notary_link accept', who: "purser-notary", to: "@notary_link (N1:7443)", why: { nl: "Notaris N2 belt uit naar N1, naar dat ene adres en die poort", en: "Notary N2 dials out to N1, that one address and port only" } },
  { id: "out-notary6", chain: "output", verdict: "accept", nft: 'meta skuid "purser-notary" ip6 daddr . tcp dport @notary_link6 accept', who: "purser-notary", to: "@notary_link6", why: { nl: "Idem, IPv6", en: "The same, IPv6" } },
  { id: "out-dot", chain: "output", verdict: "accept", nft: 'oifname "wg0" meta skuid "systemd-resolve" tcp dport 853 accept', who: "systemd-resolve", to: "DNS over TLS (853), via wg0", why: { nl: "Alleen de lokale resolver (DNSSEC, DNS-over-TLS) mag DNS doen: geen lekken", en: "Only the local resolver (DNSSEC, DNS over TLS) may do DNS: no leaks" } },
  { id: "out-cloud", chain: "output", verdict: "accept", nft: 'oifname "wg0" meta skuid "purser-egress" ip daddr @cloud_host tcp dport 443 accept', who: "purser-egress", to: "@cloud_host:443", why: { nl: "De kiosk bereikt alleen Purser Cloud, via de filterende proxy", en: "The kiosk reaches Purser Cloud only, through the filtering proxy" } },
  { id: "out-nts-ke", chain: "output", verdict: "accept", nft: 'oifname "wg0" meta skuid "chrony" ip daddr @nts_servers tcp dport 4460 accept', who: "chrony", to: "@nts_servers:4460", why: { nl: "NTS-sleuteluitwisseling, alleen met de NTS-servers", en: "NTS key exchange, with the NTS servers only" } },
  { id: "out-ntp", chain: "output", verdict: "accept", nft: 'oifname "wg0" meta skuid "chrony" ip daddr @nts_servers udp dport 123 accept', who: "chrony", to: "@nts_servers:123", why: { nl: "Geauthenticeerde tijd (NTS), alleen van die servers", en: "Authenticated time (NTS), from those servers only" } },
  { id: "out-update", chain: "output", verdict: "accept", nft: 'oifname "wg0" meta skuid "purser-update" ip daddr @release_host tcp dport 443 accept', who: "purser-update", to: "@release_host:443", why: { nl: "De updatecontrole, alleen naar de releasehost (leeg: alleen USB)", en: "The update check, to the release host only (empty: USB only)" } },
  { id: "out-journal", chain: "output", verdict: "accept", nft: 'oifname "wg0" meta skuid "systemd-journal-upload" ip daddr 10.73.0.1 tcp dport 19532 accept', who: "systemd-journal-upload", to: "10.73.0.1:19532", why: { nl: "Het journaal naar de Security-agent op N1", en: "The journal to the Security agent on N1" } },
  { id: "out-sandbox", chain: "output", verdict: "accept", nft: 'oifname "wg0" meta skuid "purser-sbx-proxy" tcp dport 443 accept', who: "purser-sbx-proxy", to: "HTTPS via wg0", why: { nl: "De API-proxy van de onderzoekssandbox (profiel research-sandbox)", en: "The research sandbox's API proxy (profile research-sandbox)" } },
  { id: "out-fetch", chain: "output", verdict: "accept", nft: 'oifname "wg0" meta skuid "purser-fetchproxy" ip daddr . tcp dport @fetch_hosts accept', who: "purser-fetchproxy", to: "@fetch_hosts (address . port)", why: { nl: "De fetch-proxy, alleen naar de hosts van de ingeschakelde koppelingen", en: "The fetch proxy, to the switched-on integrations' hosts only" } },
  { id: "out-web", chain: "output", verdict: "accept", nft: 'oifname "wg0" meta skuid "purser-webproxy" tcp dport 443 accept', who: "purser-webproxy", to: "HTTPS via wg0", why: { nl: "De filterende proxy van de veilige browser (standaard uit; blokkeerlijst)", en: "The secure browser's filtering proxy (off by default; blocklist)" } },
  { id: "out-log", chain: "output", verdict: "drop", nft: 'counter log prefix "purser-nft-out-drop: " level warn limit rate 10/minute', who: "anyone", to: "—", why: { nl: "Al het andere: geweigerd en gelogd (max. 10 per minuut)", en: "Everything else: dropped and logged (at most 10 a minute)" } },
];

/** The sets whose live contents settingsd reads (nft -j list set inet purser <name>). */
export const SETS = ["tunnel_endpoints", "notary_link", "cloud_host", "nts_servers", "release_host", "fetch_hosts"] as const;

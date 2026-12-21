// Who a request comes from, for a rate limit or a failure counter (MEDIUM audit finding, 21 Dec 2026): an IPv4 address
// as it is, an IPv6 address by its /64. One host is handed a whole /64, so a limit keyed on the full IPv6 address is
// reset by every new address in it. Cloudflare's own limit keys the same way (./app.ts), and so does every D1 counter.

/** The key a rate limit counts by: the IPv4 address, or the IPv6 address's /64 ("2001:db8:1:2::/64"). */
export function edgeKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const full = ip.includes("::") ? (() => { const [a, b] = ip.split("::"); const l = a ? a.split(":") : [], r = b ? b.split(":") : []; return [...l, ...Array(8 - l.length - r.length).fill("0"), ...r]; })() : ip.split(":");
  return `${full.slice(0, 4).map((h) => h.toLowerCase().replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

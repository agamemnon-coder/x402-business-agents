/**
 * The remote desktop of the owner's server open to one address only (X-591-136; VPS.md): the provider's own firewall gets
 * one rule for port 3389, for one IPv4 address, and no other rule that lets anybody else in on it. Only ever tighter:
 * a range, "any address" or a private address is refused here, before the PIN and key are asked for.
 *
 * Contabo's API (https://api.contabo.com, read on 26 December 2026): GET /v1/firewalls?instanceIds= lists the firewalls of
 * a server with their inbound rules; PUT /v1/firewalls/{id} sets all of the inbound rules at once; every rule only lets
 * in ("Currently only accept is supported"); a server is behind one only with the paid firewall add-on. So the rules
 * are read, the new list is made from them, and the whole list is sent. Refused rather than guessed: no active firewall,
 * more than one, one that other servers share, a rule that opens 3389 among other ports in one range, an answer that
 * does not read, or rules that changed since the owner saw them.
 */
import { createHash } from "node:crypto";
import { z } from "zod";

export const RDP_PORT = 3389;
const Rule = z.strictObject({
  protocol: z.enum(["tcp", "udp", "icmp", ""]), destPorts: z.array(z.string().regex(/^\d{1,5}(-\d{1,5})?$/)).max(100),
  srcCidr: z.strictObject({ ipv4: z.array(z.string().max(50)).max(200).optional(), ipv6: z.array(z.string().max(60)).max(200).optional() }),
  action: z.enum(["accept", "drop"]), status: z.enum(["active", "inactive"]), displayName: z.string().max(255).catch(""),
});
export type Rule = z.infer<typeof Rule>;
export const FirewallId = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const Firewall = z.object({
  firewallId: FirewallId, name: z.string().max(255).catch(""), status: z.enum(["active", "inactive"]),
  instances: z.array(z.object({ instanceId: z.number() })).max(1000), rules: z.object({ inbound: z.array(Rule).max(500) }),
});
export type Firewall = z.infer<typeof Firewall>;

/** The provider's list, all of it or nothing: one firewall that does not read could be the one that is open. */
export function readFirewalls(x: unknown): Firewall[] {
  const d = z.object({ _pagination: z.object({ totalPages: z.number() }).optional(), data: z.array(Firewall).max(100) }).safeParse(x);
  if (!d.success || (d.data._pagination?.totalPages ?? 1) > 1) throw new Error("Contabo's firewall did not read as expected; nothing is changed");
  return d.data.data;
}

/** One public IPv4 address, as it is written. No range, no "any", none of a home or office network. */
export const OneAddress = z.string().refine((a) => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a), n = m?.slice(1).map(Number);
  if (!n || n.some((x) => x > 255) || n.join(".") !== a) return false;
  const [p, q] = n as [number, number];
  return !(p === 0 || p === 10 || p === 127 || p >= 224 || (p === 100 && q >= 64 && q < 128) || (p === 169 && q === 254) || (p === 172 && q >= 16 && q < 32) || (p === 192 && q === 168));
}, "one public IPv4 address, not a range and not an address of your own network");

/** What the page says when the address is not one: words, not a parser's list. */
export const NOT_ONE = "Type one public IPv4 address, such as 203.0.113.7: not a range, and not an address of your own network.";

const isExact = (p: string) => p === String(RDP_PORT) || p === `${RDP_PORT}-${RDP_PORT}`;
const spans = (p: string) => { const [a, b] = p.split("-").map(Number) as [number, number | undefined]; return a <= RDP_PORT && RDP_PORT <= (b ?? a); };
/** Whether a rule lets somebody in on 3389; without ports, on every port. */
const opens = (r: Rule) => r.status === "active" && r.action === "accept" && r.protocol !== "icmp" && (!r.destPorts.length || r.destPorts.some(spans));
const from = (r: Rule) => { const a = [...(r.srcCidr.ipv4 ?? []), ...(r.srcCidr.ipv6 ?? [])]; return !a.length || a.some((x) => /^any/i.test(x) || /\/0$/.test(x)) ? "every address" : a.join(", "); };
const rulesHash = (r: readonly Rule[]) => createHash("sha256").update(JSON.stringify(r)).digest("hex");

/** What the owner is shown before anything is asked: who may reach the remote desktop now, and how to come back. */
export interface RdpDoor { firewall: string; name: string; before: string; open_to: string[]; back: string }
export const WAY_BACK = "Your address changed? Set the new one here: this asks Contabo, not the server, so it works while the server is closed to you. Or change the rule in Contabo's Customer Control Panel, under Firewall.";

/** The one firewall that stands before this server, or why nothing can be set. */
function theOne(all: readonly Firewall[], instance: number): Firewall {
  const mine = all.filter((f) => f.status === "active" && f.instances.some((i) => i.instanceId === instance));
  if (!mine.length) throw new Error("no active firewall stands before this server: turn it on in Contabo's Customer Control Panel first (a paid add-on)");
  if (mine.length > 1) throw new Error("more than one firewall stands before this server: keep one in Contabo's Customer Control Panel");
  if (mine[0]!.instances.length > 1) throw new Error("this firewall also stands before another server: give this one its own in Contabo's Customer Control Panel");
  return mine[0]!;
}
export function rdpDoor(all: readonly Firewall[], instance: number): RdpDoor {
  const f = theOne(all, instance);
  return { firewall: f.firewallId, name: f.name, before: rulesHash(f.rules.inbound), open_to: f.rules.inbound.filter(opens).map((r) => `${from(r)}${r.destPorts.every(isExact) && r.destPorts.length ? "" : ` (ports ${r.destPorts.join(", ") || "all"})`}`), back: WAY_BACK };
}

/** The rules as they become: 3389 out of every rule there is, and one rule for this address. Every other port stays as it was. */
export function onlyFrom(all: readonly Firewall[], x: { instance: number; firewall: string; before: string; address: string }): { firewall: string; inbound: Rule[] } {
  const address = OneAddress.parse(x.address), f = theOne(all, x.instance);
  if (f.firewallId !== x.firewall || rulesHash(f.rules.inbound) !== x.before) throw new Error("the firewall changed since it was shown to you; look again, nothing is changed");
  const kept: Rule[] = [];
  for (const r of f.rules.inbound) {
    const ports = r.protocol === "icmp" ? r.destPorts : r.destPorts.filter((p) => !isExact(p));
    if (opens({ ...r, destPorts: ports }) && (ports.length || !r.destPorts.length)) throw new Error(`the rule "${r.displayName || "without a name"}" opens the remote desktop together with other ports; split it in Contabo's Customer Control Panel first`);
    if (ports.length || !r.destPorts.length) kept.push({ ...r, destPorts: ports });
  }
  return { firewall: f.firewallId, inbound: [...kept, { protocol: "tcp", destPorts: [String(RDP_PORT)], srcCidr: { ipv4: [`${address}/32`], ipv6: [] }, action: "accept", status: "active", displayName: "Remote desktop, one address" }] };
}

/** Whether what the provider says now is that one rule and no other way in. */
export function isOnlyFrom(all: readonly Firewall[], instance: number, address: string): boolean {
  const way = theOne(all, instance).rules.inbound.filter(opens);
  return way.length === 1 && way[0]!.srcCidr.ipv4?.length === 1 && way[0]!.srcCidr.ipv4[0] === `${address}/32` && !way[0]!.srcCidr.ipv6?.length;
}

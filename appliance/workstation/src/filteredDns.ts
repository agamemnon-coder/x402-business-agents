// Filtered DNS through Cloudflare Gateway (21 Dec 2026): opt-in, off in the image. The owner makes a DNS location in
// their own Cloudflare Zero Trust account (with the block rules they choose: malware, phishing, command and control,
// cryptomining, DGA and DNS tunnelling domains, and so on) and pastes its DNS over TLS hostname,
// <subdomain>.cloudflare-gateway.com, into Settings, Privacy. That hostname identifies their account, so it is never
// in the image or the repository: it lives only in the drop-in written on this machine.
//
// On: systemd-resolved sends every lookup over TLS (strict, no plain fallback) to Cloudflare Gateway's two anycast
// addresses, with that hostname as the TLS server name (it picks the location). Off: the drop-in is removed and resolved goes back to the image's
// default. Both ways go through the gate (purser-gated, PIN and key on the secure screen): pointing DNS at an account
// is where every name this machine looks up goes, and taking a filter away removes a protection, so neither is done by
// a program running as the desktop user on its own.
//
// The path (no shell anywhere): purser-desk checks the hostname (DOT_HOST) and asks the gate; the gate shows it, checks
// the PIN and the touch, writes { host } to its own state file and starts purser-filtered-dns.service, whose root
// helper (bin/purser-filtered-dns.ts) parses that file again with the same rule, writes the drop-in below and reloads
// resolved. Off: the gate removes its state file and starts purser-filtered-dns-off.service, which removes the drop-in.
//
// Privacy: Cloudflare sees each name this machine looks up (as any resolver does). The owner's Gateway location logs
// only blocked lookups, with personal data redacted; that setting is the owner's, in their Cloudflare account.
import { z } from "zod";

/** A Gateway DNS over TLS hostname: the location's subdomain (lower-case letters and digits) under cloudflare-gateway.com. */
export const DOT_HOST = /^[a-z0-9]{6,32}\.cloudflare-gateway\.com$/;
/** Cloudflare Gateway's DNS over TLS anycast addresses (the same for every location; the hostname picks the location). */
export const GATEWAY_DOT_IPS = ["162.159.36.5", "162.159.36.20"] as const;
/** The drop-in this feature owns; nothing else in resolved.conf.d is touched. Late in the order, so its servers win. */
export const DROPIN_DIR = "/etc/systemd/resolved.conf.d";
export const DROPIN_PATH = `${DROPIN_DIR}/90-purser-filtered-dns.conf`;
/** The gate's record of the request it confirmed (purser-gated writes it; the root helper reads it). */
export const FILTERED_DNS_STATE = "/var/lib/purser-gate/filtered-dns.json";
export const FILTERED_DNS_UNIT = "purser-filtered-dns.service";
export const FILTERED_DNS_OFF_UNIT = "purser-filtered-dns-off.service";

/** The hostname as pasted: trimmed and lower-cased, then held to DOT_HOST; anything else is refused. */
export const DotHost = z.string().max(80).transform((s) => s.trim().toLowerCase()).pipe(z.string().regex(DOT_HOST));
/** The gate's state file: exactly { host }. */
export const FilteredDnsState = z.strictObject({ host: DotHost });

/** The hostname, checked, or null. */
export function parseDotHost(raw: unknown): string | null {
  const p = DotHost.safeParse(raw);
  return p.success ? p.data : null;
}

/**
 * The drop-in for a hostname (checked again here, so nothing unchecked is ever written). `DNS=` and `Domains=` are
 * reset first, so an earlier drop-in's servers are not kept beside Gateway's; `Domains=~.` makes these the servers for
 * every name; `DNSOverTLS=yes` is strict (no plain DNS if TLS fails).
 */
export function dropInText(host: string): string {
  const h = parseDotHost(host);
  if (!h) throw new Error("not a Cloudflare Gateway DNS over TLS hostname");
  return [
    "# Purser OS Workstation: filtered DNS through Cloudflare Gateway (Settings, Privacy; src/filteredDns.ts).",
    "# Written by purser-filtered-dns after the owner's PIN and key; removed when it is turned off. Do not edit.",
    "[Resolve]",
    "DNS=",
    `DNS=${GATEWAY_DOT_IPS.map((ip) => `${ip}#${h}`).join(" ")}`,
    "DNSOverTLS=yes",
    "Domains=",
    "Domains=~.",
    "",
  ].join("\n");
}

/** What the drop-in on disk says: off (no file), on with its hostname, or null when it is not one this feature wrote. */
export function readFilteredDns(text: string | null): { on: false; host: null } | { on: true; host: string } | null {
  if (text === null) return { on: false, host: null };
  const m = /^DNS=162\.159\.36\.5#(\S+) 162\.159\.36\.20#(\S+)$/m.exec(text);
  if (!m || m[1] !== m[2]) return null;
  const h = parseDotHost(m[1]);
  return h && text === dropInText(h) ? { on: true, host: h } : null;
}

/** The hostname as Settings shows it: the subdomain's first two characters, the rest elided (it names the account). */
export const maskHost = (host: string): string => host.replace(/^([a-z0-9]{2})[a-z0-9]+/, "$1…");

// ---------------------------------------------------------------------------------------------------------------
// The desk's calls (live.ts and the sample backend): read the state, and turn it on or off through the gate.
type R = { ok: true; data?: unknown; message?: string } | { ok: false; code: string; message: string };
export type DnsGateAction = { kind: "dns.filter"; host: string } | { kind: "dns.unfilter" };
export interface FilteredDnsDeps {
  /** The drop-in's text, or null when there is none (readText(DROPIN_PATH)). */
  readDropIn: () => string | null;
  /** The gate: PIN and key over exactly this action, then purser-gated does it (its state file and the root unit). */
  gate: (a: DnsGateAction) => Promise<{ ok: true } | { ok: false; code: string; reason: string }>;
}

export const DnsFilterBody = z.union([
  z.strictObject({ on: z.literal(true), host: z.string().max(80) }),
  z.strictObject({ on: z.literal(false) }),
]);

export function filteredDnsStatus(d: Pick<FilteredDnsDeps, "readDropIn">): { on: boolean; host: string | null; known: boolean; servers: readonly string[] } {
  const st = readFilteredDns(d.readDropIn());
  if (!st) return { on: false, host: null, known: false, servers: GATEWAY_DOT_IPS };
  return { on: st.on, host: st.host ? maskHost(st.host) : null, known: true, servers: GATEWAY_DOT_IPS };
}

export function filteredDnsCalls(d: FilteredDnsDeps) {
  return {
    "dns.status": async (): Promise<R> => ({ ok: true, data: filteredDnsStatus(d) }),
    "dns.filter": async (b: unknown): Promise<R> => {
      // Pressed bare (no on/off), it changes nothing and answers the state.
      if (b === null || b === undefined || (typeof b === "object" && !("on" in b))) return { ok: true, data: filteredDnsStatus(d), message: "Nothing changed: paste your Gateway DNS over TLS hostname to turn filtering on" };
      const p = DnsFilterBody.safeParse(b);
      if (!p.success) return { ok: false, code: "bad_request", message: "on (with a hostname) or off" };
      if (p.data.on) {
        const host = parseDotHost(p.data.host);
        if (!host) return { ok: false, code: "bad_host", message: "not a Cloudflare Gateway DNS over TLS hostname (<letters and digits>.cloudflare-gateway.com, from your DNS location in Zero Trust)" };
        const g = await d.gate({ kind: "dns.filter", host });
        return g.ok ? { ok: true, data: filteredDnsStatus(d), message: "Filtered DNS on: every lookup goes to Cloudflare Gateway over TLS" } : { ok: false, code: g.code, message: g.reason };
      }
      if (filteredDnsStatus(d).on === false && readFilteredDns(d.readDropIn()) !== null) return { ok: true, data: filteredDnsStatus(d), message: "Filtered DNS is already off" };
      const g = await d.gate({ kind: "dns.unfilter" });
      return g.ok ? { ok: true, data: filteredDnsStatus(d), message: "Filtered DNS off: back to the image's default resolver" } : { ok: false, code: g.code, message: g.reason };
    },
  };
}

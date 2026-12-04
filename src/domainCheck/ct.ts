// npm run domain-check -- ct <domain>: Certificate Transparency watch (RFC 6962 logs, read through crt.sh's JSON search,
// https://crt.sh/?q=<domain>&output=json). Every publicly trusted certificate is logged; a certificate for the domain
// from a CA that CAA does not name, or one nobody here asked for, is how a mis-issuance or a takeover of the DNS or the
// CDN account shows. The watch lists every certificate for the domain and its subdomains, alerts on any issuer outside
// the allowed list, and, given the previous record, names the certificates that are new since then.
//
// crt.sh's answer is data: zod parses it, and an answer that does not parse is an alert of its own (the watch cannot
// tell, so it never says all is well).

import { z } from "zod";

const Entry = z.object({
  id: z.number().int(),
  issuer_name: z.string().max(2000),
  name_value: z.string().max(20_000),
  not_before: z.string().max(40).optional(),
  not_after: z.string().max(40).optional(),
  serial_number: z.string().max(200).optional(),
}).loose();
const Entries = z.array(Entry).max(50_000);

export interface CtRecord {
  schema: "purser.ct-watch/v1";
  domain: string;
  checked_at: string;
  source: string;
  allowed_issuers: string[];
  certificates: number;
  issuers: { issuer: string; count: number; allowed: boolean }[];
  /** Certificates from an issuer not in the allowed list: each one is an alert. */
  unknown_issuer: { id: number; issuer: string; names: string[]; not_before: string | null }[];
  /** Certificate ids not in the previous record (null: no previous record given). */
  new_since_last: number[] | null;
  /** Every certificate id seen, so the next run can say what is new. */
  seen: number[];
  verdict: "ok" | "alert";
}

/** The organisation (O=) of an issuer's distinguished name, or the whole name. */
export function issuerOrg(dn: string): string {
  return /(?:^|,\s*)O\s*=\s*("([^"]*)"|[^,]+)/.exec(dn)?.[2] ?? /(?:^|,\s*)O\s*=\s*([^,]+)/.exec(dn)?.[1]?.trim() ?? dn.trim();
}

export function crtShUrl(domain: string): string {
  return `https://crt.sh/?q=${encodeURIComponent(`%.${domain}`)}&output=json`;
}

/**
 * The watch's record from crt.sh's answer. `allowed`: issuer organisations allowed to issue (as CAA names their CAs,
 * e.g. "Let's Encrypt" for letsencrypt.org); compared without case. `previous`: the last record, for what is new.
 */
export function ctRecord(domain: string, answer: unknown, allowed: string[], o: { now?: Date; previous?: CtRecord | null; source?: string } = {}): CtRecord {
  const parsed = Entries.safeParse(answer);
  if (!parsed.success) throw new Error(`crt.sh's answer is not the expected JSON list (${parsed.error.issues[0]?.message ?? "invalid"}): the watch cannot tell, so it alerts`);
  const ok = new Set(allowed.map((a) => a.toLowerCase()));
  const byId = new Map<number, z.infer<typeof Entry>>();
  for (const e of parsed.data) byId.set(e.id, e);
  const certs = [...byId.values()].sort((a, b) => a.id - b.id);
  const counts = new Map<string, number>();
  for (const c of certs) counts.set(issuerOrg(c.issuer_name), (counts.get(issuerOrg(c.issuer_name)) ?? 0) + 1);
  const unknown = certs.filter((c) => !ok.has(issuerOrg(c.issuer_name).toLowerCase()))
    .map((c) => ({ id: c.id, issuer: c.issuer_name, names: [...new Set(c.name_value.split("\n").map((n) => n.trim()).filter(Boolean))], not_before: c.not_before ?? null }));
  const seen = certs.map((c) => c.id);
  const before = o.previous ? new Set(o.previous.seen) : null;
  return {
    schema: "purser.ct-watch/v1",
    domain,
    checked_at: (o.now ?? new Date()).toISOString(),
    source: o.source ?? crtShUrl(domain),
    allowed_issuers: allowed,
    certificates: certs.length,
    issuers: [...counts.entries()].sort().map(([issuer, count]) => ({ issuer, count, allowed: ok.has(issuer.toLowerCase()) })),
    unknown_issuer: unknown,
    new_since_last: before ? seen.filter((id) => !before.has(id)) : null,
    seen,
    verdict: unknown.length ? "alert" : "ok",
  };
}

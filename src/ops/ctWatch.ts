// P04-011: Certificate Transparency watch for Purser's public hosts. Reads crt.sh's JSON for each domain and flags a
// certificate issued in the window by an issuer Purser does not use (a mis-issued or rogue certificate). Run daily
// (npm run ct-watch); fetch is injected, so tests use no network.

export const CT_DOMAINS = ["purseragent.com"] as const;
/** The issuers Cloudflare's edge certificates come from (Universal SSL / Advanced Certificate Manager). */
export const EXPECTED_ISSUERS = [/Google Trust Services/i, /Let's Encrypt/i, /Sectigo/i, /SSL\.com/i, /DigiCert/i] as const;

export interface CtEntry { id: number; issuer_name: string; common_name: string; name_value: string; not_before: string; entry_timestamp?: string }
export interface CtFinding { domain: string; id: number; issuer: string; names: string; not_before: string }
type Fetch = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Certificates for `domain` logged since `since` whose issuer is not one Purser expects. */
export function unexpected(domain: string, entries: readonly CtEntry[], since: Date): CtFinding[] {
  return entries
    .filter((e) => Date.parse(e.entry_timestamp ?? e.not_before) >= since.getTime())
    .filter((e) => !EXPECTED_ISSUERS.some((r) => r.test(e.issuer_name)))
    .map((e) => ({ domain, id: e.id, issuer: e.issuer_name, names: e.name_value.replace(/\s+/g, " "), not_before: e.not_before }));
}

export async function ctWatch(fetchFn: Fetch, now: Date, days = 2): Promise<{ checked: string[]; findings: CtFinding[]; errors: string[] }> {
  const since = new Date(now.getTime() - days * 86_400_000), findings: CtFinding[] = [], errors: string[] = [];
  for (const d of CT_DOMAINS) {
    const r = await fetchFn(`https://crt.sh/?q=${encodeURIComponent(`%.${d}`)}&output=json`).catch(() => null);
    if (!r || !r.ok) { errors.push(`${d}: crt.sh ${r ? r.status : "unreachable"}`); continue; }
    const body = await r.json().catch(() => null);
    if (!Array.isArray(body)) { errors.push(`${d}: crt.sh answered no list`); continue; }
    findings.push(...unexpected(d, body as CtEntry[], since));
  }
  return { checked: [...CT_DOMAINS], findings, errors };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = await ctWatch((u) => fetch(u), new Date());
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.findings.length ? 1 : out.errors.length ? 2 : 0);
}

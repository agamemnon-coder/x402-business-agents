// P04-011: Certificate Transparency watch for Purser's public hosts. Reads crt.sh's JSON for each domain (Cert
// Spotter's when crt.sh gives none) and flags a
// certificate issued in the window by an issuer Purser does not use (a mis-issued or rogue certificate). Then the names in
// DNS themselves are held to the list of src/domainCheck/names.ts. Run daily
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

/** crt.sh answers 404, 502 or 503 under load (20, 22 and 24 Dec 2026): each domain is asked again after these waits, about 5 minutes in all. */
export const RETRY_WAITS_MS = [10_000, 30_000, 60_000, 90_000, 120_000] as const;
/** A week, so a certificate logged on a day crt.sh could not be read is still named by a later run. */
export const WINDOW_DAYS = 7;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Every name of the domain a certificate was ever logged for: how a name that nobody wrote down shows itself. */
export const namesIn = (domain: string, entries: readonly CtEntry[]): string[] =>
  [...new Set(entries.flatMap((e) => `${e.name_value}\n${e.common_name}`.toLowerCase().split(/\s+/)).filter((n) => n.endsWith(`.${domain}`) && /^[a-z0-9_.-]{1,253}$/.test(n)))].sort();

/**
 * The second reader (27 Dec 2026): when crt.sh gives no list at all its tries, SSLMate's Cert Spotter is asked. It lists the
 * certificates that have not expired, without the moment each was logged, so every one of them is held to the issuers.
 */
export const SECOND_LOG = "https://api.certspotter.com/v1/issuances";
const MAX_PAGES = 20;
async function secondLog(fetchFn: Fetch, domain: string, now: Date): Promise<CtEntry[] | string> {
  const all: CtEntry[] = [];
  let after = "";
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await fetchFn(`${SECOND_LOG}?domain=${encodeURIComponent(domain)}&include_subdomains=true&expand=dns_names&expand=issuer${after && `&after=${after}`}`).catch(() => null);
    if (!r || !r.ok) return `Cert Spotter ${r ? r.status : "unreachable"}`;
    const body = (await r.json().catch(() => null)) as { id?: unknown; dns_names?: unknown; issuer?: { name?: unknown }; not_before?: unknown }[] | null;
    if (!Array.isArray(body)) return "Cert Spotter answered no list";
    if (!body.length) return all.length ? all : "Cert Spotter knows no certificate";
    for (const c of body) {
      if (typeof c.id !== "string" || !/^\d{1,15}$/.test(c.id) || !Array.isArray(c.dns_names) || typeof c.issuer?.name !== "string") return "Cert Spotter answered a certificate that does not read";
      all.push({ id: Number(c.id), issuer_name: c.issuer.name, common_name: "", name_value: c.dns_names.join("\n"), not_before: String(c.not_before), entry_timestamp: now.toISOString() });
    }
    after = body.at(-1)!.id as string;
  }
  return "Cert Spotter's list does not end";
}

export async function ctWatch(fetchFn: Fetch, now: Date, o: { days?: number; sleep?: (ms: number) => Promise<void> } = {}): Promise<{ checked: string[]; findings: CtFinding[]; errors: string[]; names: string[] }> {
  const since = new Date(now.getTime() - (o.days ?? WINDOW_DAYS) * 86_400_000), findings: CtFinding[] = [], errors: string[] = [], names: string[] = [];
  const ask = async (d: string): Promise<CtEntry[] | string> => {
    const r = await fetchFn(`https://crt.sh/?q=${encodeURIComponent(`%.${d}`)}&output=json`).catch(() => null);
    if (!r || !r.ok) return `crt.sh ${r ? r.status : "unreachable"}`;
    const body = await r.json().catch(() => null);
    return Array.isArray(body) ? (body as CtEntry[]) : "crt.sh answered no list";
  };
  for (const d of CT_DOMAINS) {
    let got = await ask(d), tries = 1;
    for (const wait of RETRY_WAITS_MS) {
      if (typeof got !== "string") break;
      await (o.sleep ?? pause)(wait);
      got = await ask(d);
      tries++;
    }
    if (typeof got === "string") {
      const first = `${got} (${tries} tries)`;
      got = await secondLog(fetchFn, d, now);
      if (typeof got === "string") errors.push(`${d}: ${first}; ${got}`);
    }
    if (typeof got === "string") continue;
    findings.push(...unexpected(d, got, since));
    names.push(...namesIn(d, got));
  }
  return { checked: errors.length ? CT_DOMAINS.filter((d) => !errors.some((e) => e.startsWith(`${d}: `))) : [...CT_DOMAINS], findings, errors, names };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = await ctWatch((u) => fetch(u, { signal: AbortSignal.timeout(45_000) }), new Date());
  console.log(JSON.stringify(out, null, 2));
  // Two different reds: a certificate nobody here asked for, and a log that could not be read (nothing was checked).
  for (const f of out.findings) console.log(`::error title=Unexpected certificate::${f.domain}: certificate ${f.id} from an issuer Purser does not use: https://crt.sh/?id=${f.id}`);
  for (const e of out.errors) console.log(`::error title=Not checked, neither log answered::${e}. No certificate was looked at; the next run looks back ${WINDOW_DAYS} days.`);
  // The names themselves, from public DNS (src/domainCheck/names.ts): also when crt.sh did not answer, with the listed ones.
  const { checkNames, EXPECTED_ZONE } = await import("../domainCheck/names.js"), { DOH_URL_IN_CI, liveNet } = await import("../domainCheck/checks.js");
  const dns = await checkNames(EXPECTED_ZONE, out.names, liveNet(fetch, DOH_URL_IN_CI));
  console.log(JSON.stringify({ names: dns.checked, findings: dns.findings.length, errors: dns.errors.length }));
  for (const f of dns.findings) console.log(`::error title=DNS is not what the repository says::${f}`);
  for (const e of dns.errors) console.log(`::error title=Not checked, DNS did not answer::${e}`);
  process.exit(out.findings.length || dns.findings.length ? 1 : out.errors.length || dns.errors.length ? 2 : 0);
}

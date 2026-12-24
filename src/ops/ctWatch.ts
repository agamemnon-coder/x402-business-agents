// P04-011: Certificate Transparency watch for Purser's public hosts. Reads crt.sh's JSON for each domain and flags a
// certificate issued in the window by an issuer Purser does not use (a mis-issued or rogue certificate). Run daily
// (npm run ct-watch); fetch is injected, so tests use no network.

export const CT_DOMAINS = ["purseragent.com"] as const;
/** The issuers Cloudflare's edge certificates come from (Universal SSL / Advanced Certificate Manager). */
export const EXPECTED_ISSUERS = [/Google Trust Services/i, /Let's Encrypt/i, /Sectigo/i, /SSL\.com/i, /DigiCert/i] as const;

export interface CtEntry { id: number; issuer_name: string; common_name: string; name_value: string; not_before: string; entry_timestamp?: string }
export interface CtFinding { domain: string; id: number; issuer: string; names: string; not_before: string }
type Fetch = (url: string, signal: AbortSignal) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Certificates for `domain` logged since `since` whose issuer is not one Purser expects. */
export function unexpected(domain: string, entries: readonly CtEntry[], since: Date): CtFinding[] {
  return entries
    .filter((e) => Date.parse(e.entry_timestamp ?? e.not_before) >= since.getTime())
    .filter((e) => !EXPECTED_ISSUERS.some((r) => r.test(e.issuer_name)))
    .map((e) => ({ domain, id: e.id, issuer: e.issuer_name, names: e.name_value.replace(/\s+/g, " "), not_before: e.not_before }));
}

/** crt.sh answers 404, 502 or 503 under load (20, 22 and 24 Dec 2026): each domain is asked again after these waits, for as
 * long as the time lasts. */
export const RETRY_WAITS_MS = [10_000, 30_000, 60_000, 90_000] as const;
/** All tries of a domain together, waits included: well inside the job's 10 minutes, so a log that hangs still ends in "Not checked". */
export const TOTAL_MS = 240_000;
/** One try at most. */
export const TRY_MS = 45_000;
/** A week, so a certificate logged on a day crt.sh could not be read is still named by a later run. */
export const WINDOW_DAYS = 7;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function ctWatch(fetchFn: Fetch, now: Date, o: { days?: number; sleep?: (ms: number) => Promise<void>; totalMs?: number; tryMs?: number } = {}): Promise<{ checked: string[]; findings: CtFinding[]; errors: string[] }> {
  const since = new Date(now.getTime() - (o.days ?? WINDOW_DAYS) * 86_400_000), findings: CtFinding[] = [], errors: string[] = [];
  const ask = async (d: string, ms: number): Promise<CtEntry[] | string> => {
    const stop = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    // The answer and its body both within the time, also from a server that takes the request and never finishes.
    const late = new Promise<string>((r) => { timer = setTimeout(() => { stop.abort(); r(`crt.sh gave no full answer in ${Math.round(ms / 1000)} s`); }, ms); });
    const asked = (async () => {
      const r = await fetchFn(`https://crt.sh/?q=${encodeURIComponent(`%.${d}`)}&output=json`, stop.signal).catch(() => null);
      if (!r || !r.ok) return `crt.sh ${r ? r.status : "unreachable"}`;
      const body = await r.json().catch(() => null);
      return Array.isArray(body) ? (body as CtEntry[]) : "crt.sh answered no list";
    })();
    try { return await Promise.race([asked, late]); } finally { clearTimeout(timer); }
  };
  for (const d of CT_DOMAINS) {
    const end = performance.now() + (o.totalMs ?? TOTAL_MS), left = () => end - performance.now(), tryMs = o.tryMs ?? TRY_MS;
    let got = await ask(d, tryMs), tries = 1;
    for (const wait of RETRY_WAITS_MS) {
      if (typeof got !== "string" || left() < wait + 1_000) break;
      await (o.sleep ?? pause)(wait);
      got = await ask(d, Math.min(tryMs, Math.max(1, left())));
      tries++;
    }
    if (typeof got === "string") errors.push(`${d}: ${got} (${tries} tries)`);
    else findings.push(...unexpected(d, got, since));
  }
  return { checked: errors.length ? CT_DOMAINS.filter((d) => !errors.some((e) => e.startsWith(`${d}: `))) : [...CT_DOMAINS], findings, errors };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = await ctWatch((u, signal) => fetch(u, { signal }), new Date());
  console.log(JSON.stringify(out, null, 2));
  // Two different reds: a certificate nobody here asked for, and a log that could not be read (nothing was checked).
  for (const f of out.findings) console.log(`::error title=Unexpected certificate::${f.domain}: certificate ${f.id} from an issuer Purser does not use: https://crt.sh/?id=${f.id}`);
  for (const e of out.errors) console.log(`::error title=Not checked, crt.sh did not answer::${e}. No certificate was looked at; the next run looks back ${WINDOW_DAYS} days.`);
  process.exit(out.findings.length ? 1 : out.errors.length ? 2 : 0);
}

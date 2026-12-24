// One attempt to renew the sanctions list from the EU's own file (24 Dec 2026; ./sanctionsRenewal.ts calls it once a day,
// loaded only then). The address, the parser, the schema and the store are those of npm run sanctions:update and of the
// owner's upload. Every step refuses with a code, and nothing is written before all of them passed:
//
//   where from    one https address, written in src/compliance/sanctions/list.ts. No redirect is followed, to any host.
//   how much      MAX_BYTES and two minutes. The file (32.5 MB) is read in parts (src/compliance/sanctions/euStream.ts): a
//                 Worker has 128 MB of memory, and the whole file's tree takes twice that.
//   what          the strict XML parser, the schema, the floor of entries, a generation date of at most 60 days ago.
//   newer         the EU's own date must not be before that of the list in force, nor of the list this deployment
//                 carries. The same file again is the normal case (the EU does not publish every day): it says that the
//                 list is still the EU's current one today. Another file under the same date is refused.
//   not smaller   at most MAX_FALL fewer entries, and fewer names, than either of those two lists. The deployment's list was
//                 merged by a person, so many small falls in a row cannot add up to a large one unseen.
//   its date      `now`, taken before the fetch: the rule of npm run sanctions:update (built_at), never a later moment.
//
// A list that also holds UN or OFAC names is never replaced by the EU's alone: a person renews that one.
import SANCTIONS_RECORD from "../../docs/evidence/sanctions/record.json" with { type: "json" };
import { readEuParts, type EuFile } from "../../src/compliance/sanctions/euStream.js";
import { datasetOf, datasetText, SanctionsIngestRefused, SOURCES, type Bounds } from "../../src/compliance/sanctions/list.js";
import type { SanctionsDataset, SanctionsSource } from "../../src/compliance/sanctions/schema.js";
import type { RenewalCode } from "../../src/compliance/sanctions/renewalWords.js";
import { sha256Hex } from "./crypto.js";
import type { Outbound } from "./monitor.js";
import { readStoredSanctionsList, storedListMeta, storeSanctionsList, SanctionsUploadRefused, type StoredListMeta } from "./sanctionsList.js";
import { RenewalRefused } from "./sanctionsRenewal.js";
import type { Sql } from "./store.js";

export const EU_HOST = "webgate.ec.europa.eu";
/** Twice the file of 24 Dec 2026. */
export const MAX_BYTES = 64_000_000;
export const FETCH_TIMEOUT_MS = 120_000;
/** The share of entries or names that may be gone at once: 5% is about 400 of the EU's 8,009 entries. */
export const MAX_FALL = 0.05;

/** What a new file is held against: a list's EU part. */
interface Base { generated_at: string; sha256: string; entries: number; names: number }
const baseOf = (sources: readonly SanctionsSource[], names: number): Base => {
  const eu = sources.find((s) => s.list === "EU")!;
  return { generated_at: eu.generated_at, sha256: eu.sha256, entries: eu.entries, names };
};
const namesOf = (d: Pick<SanctionsDataset, "entries">) => d.entries.reduce((n, e) => n + e.names.length, 0);

/** The list this deployment carries (merged by a person), as its record says. */
export interface Carried { sources: SanctionsSource[]; names: number }
/** A test's own limits and carried list, for its small made-up file; the daily job passes none. */
export interface FetchOptions { timeoutMs?: number; maxBytes?: number; carried?: Carried; bounds?: Bounds }

/** The body's bytes as they come, until `signal` ends them (also where the runtime does not end the body itself). */
async function* bytesOf(res: Response, signal: AbortSignal): AsyncGenerator<Uint8Array> {
  const reader = res.body!.getReader();
  const late = new Promise<never>((_, no) => signal.addEventListener("abort", () => no(new Error("the time limit passed")), { once: true }));
  late.catch(() => undefined);
  try {
    for (;;) {
      if (signal.aborted) throw new Error("the time limit passed");
      const { done, value } = await Promise.race([reader.read(), late]);
      if (done) return;
      yield value;
    }
  } finally { void reader.cancel().catch(() => undefined); }
}

const CODE: Record<SanctionsIngestRefused["code"], RenewalCode> = { size: "size", format: "broken", schema: "broken", count: "broken", stale: "old_source" };

/** The EU's file, fetched and checked. `url` is an argument for the test of the refusal only. */
export async function fetchEu(fetchFn: Outbound, now: Date, o: FetchOptions = {}, url: string = SOURCES.EU.url): Promise<EuFile> {
  const timeoutMs = o.timeoutMs ?? FETCH_TIMEOUT_MS, maxBytes = o.maxBytes ?? MAX_BYTES;
  const u = new URL(url);
  if (u.protocol !== "https:" || u.host !== EU_HOST || u.username || u.password) throw new RenewalRefused("wrong_host", `only https://${EU_HOST} is asked`);
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { method: "GET", redirect: "manual", signal: ac.signal, headers: { accept: "application/xml" } });
    const bad = res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400) || res.redirected || (res.url !== "" && new URL(res.url).host !== EU_HOST);
    if (bad) { void res.body?.cancel().catch(() => undefined); throw new RenewalRefused("wrong_host", "the source answered with a redirect, or from another host"); }
    if (res.status !== 200 || !res.body) { void res.body?.cancel().catch(() => undefined); throw new RenewalRefused("source_down", `the source answered ${res.status}`); }
    if (Number(res.headers.get("content-length") ?? 0) > maxBytes) { void res.body.cancel().catch(() => undefined); throw new RenewalRefused("size", `the source says more than ${maxBytes} bytes`); }
    return await readEuParts(bytesOf(res, ac.signal), now, maxBytes, o.bounds);
  } catch (e) {
    if (e instanceof RenewalRefused) throw e;
    if (e instanceof SanctionsIngestRefused) throw new RenewalRefused(CODE[e.code], e.message);
    throw new RenewalRefused("source_down", ac.signal.aborted ? `no whole answer within ${timeoutMs / 1000} s` : `the fetch failed (${(e as Error).message.slice(0, 160)})`);
  } finally { clearTimeout(timer); ac.abort(); }
}

/** Refuses a file that is older than `base`, that changed under the same date, or that lost more than MAX_FALL. */
export function holdAgainst(next: Base, base: Base, what: string): void {
  const [a, b] = [Date.parse(next.generated_at), Date.parse(base.generated_at)];
  if (!(a >= b)) throw new RenewalRefused("older", `the source's file is of ${next.generated_at}, ${what} of ${base.generated_at}`);
  if (a === b && next.sha256 !== base.sha256) throw new RenewalRefused("same_date", `the source's file is not the one ${what} was made from, and both say ${base.generated_at}`);
  for (const k of ["entries", "names"] as const) {
    if (next[k] < base[k] * (1 - MAX_FALL)) throw new RenewalRefused("shrunk", `the source's file has ${next[k]} ${k}, ${what} ${base[k]}: a fall of more than ${MAX_FALL * 100}%`);
  }
}

/** Fetches, checks, compares and stores: the list in force afterwards. Throws RenewalRefused, and then nothing was written. */
export async function fetchAndStore(sql: Sql, fetchFn: Outbound, now: Date, o: FetchOptions = {}): Promise<{ meta: StoredListMeta; source: SanctionsSource }> {
  const carried = o.carried ?? (SANCTIONS_RECORD as Carried);
  const meta = await storedListMeta(sql);
  // A stored list that does not check out counts as missing (payments are held): then the carried list alone is the measure.
  const stored = await readStoredSanctionsList(sql, meta).catch(() => null);
  const lists = [...carried.sources.map((s) => s.list), ...(stored ? stored.dataset.sources.map((s) => s.list) : (meta?.version ?? "").split(", ").filter(Boolean).map((v) => v.split(" ")[0]))];
  if (lists.some((l) => l !== "EU")) throw new RenewalRefused("other_lists", "the list in force, or this deployment's, also holds the UN's or OFAC's");

  const file = await fetchEu(fetchFn, now, o);
  const next: Base = { generated_at: file.parsed.generated_at, sha256: file.sha256, entries: file.parsed.entries.length, names: namesOf(file.parsed) };
  holdAgainst(next, baseOf(carried.sources, carried.names), "the list this deployment carries is");
  if (stored) holdAgainst(next, baseOf(stored.dataset.sources, namesOf(stored.dataset)), "the list in force is");

  const dataset = datasetOf([{ list: "EU", url: SOURCES.EU.url, fetched_at: now.toISOString(), ...file }], now);
  const text = datasetText(dataset);
  try {
    // The upload's own checks (the cap, the schema), and inside the batch: only over a list of an earlier date.
    const written = await storeSanctionsList(sql, text, `platform:${EU_HOST}`, now, await sha256Hex(text), true);
    const inForce = await storedListMeta(sql);
    // Another list than ours is in force only when a later one was stored meanwhile; one dated in the future is not that.
    const at = Date.parse(inForce?.built_at ?? "");
    if (!inForce || (inForce.sha256 !== written.sha256 && !(at >= now.getTime() && at <= now.getTime() + 3_600_000))) throw new RenewalRefused("not_stored", "the store did not take it");
    return { meta: inForce, source: dataset.sources[0]! };
  } catch (e) {
    if (e instanceof SanctionsUploadRefused) throw new RenewalRefused(e.code === "sanctions_list_too_large" ? "size" : "broken", e.message);
    throw e;
  }
}

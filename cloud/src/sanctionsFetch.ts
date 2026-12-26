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
//   nothing gone  at most MAX_FALL of the entries, and of the names, of either of those two lists may be missing from it.
//                 Counted one by one, not as totals: a file with as many other names is refused too. The deployment's list
//                 was merged by a person, so many small changes in a row cannot add up to a large one unseen. Without that
//                 list (its file among the Worker's static files, checked against its record) nothing is renewed.
//   its date      `now`, taken before the fetch: the rule of npm run sanctions:update (built_at), never a later moment.
//
// Memory: of the lists it is held against only their ids and names are kept while the file is read. Each renewal is
// written down in the same batch as the list (./sanctionsHistory.ts). A list that also holds UN or OFAC names
// is never replaced by the EU's alone: a person renews that one.
import SANCTIONS_RECORD from "../../docs/evidence/sanctions/record.json" with { type: "json" };
import { readEuParts, type EuFile } from "../../src/compliance/sanctions/euStream.js";
import { datasetOf, datasetText, SanctionsIngestRefused, SOURCES, type Bounds } from "../../src/compliance/sanctions/list.js";
import { SanctionsDataset, type SanctionsSource } from "../../src/compliance/sanctions/schema.js";
import type { RenewalCode } from "../../src/compliance/sanctions/renewalWords.js";
import { nameTokens, sortedKey } from "../../src/compliance/sanctions/normalise.js";
import { retryAfter } from "./askAgain.js";
import { sha256Hex } from "./crypto.js";
import type { Outbound } from "./monitor.js";
import { renewalStatements, renewalTables } from "./sanctionsHistory.js";
import { readStoredSanctionsList, SANCTIONS_ASSET_PATH, storedListMeta, StoredListDamaged, storeSanctionsList, SanctionsUploadRefused, type AssetReader, type StoredListMeta } from "./sanctionsList.js";
import { RenewalRefused } from "./sanctionsRenewal.js";
import type { Sql } from "./store.js";

export const EU_HOST = "webgate.ec.europa.eu";
/** Twice the file of 24 Dec 2026. */
export const MAX_BYTES = 64_000_000;
export const FETCH_TIMEOUT_MS = 120_000;
/** The share of a list's entries, or of its names, that may be gone from the next: 5% is about 400 of the EU's 8,009 entries. */
export const MAX_FALL = 0.05;

/** What a list is held against another by: the EU's date and file, every entry's id, every name as screening reads it. */
interface Base { generated_at: string; sha256: string; entries: Set<string>; names: Set<string> }
const baseOf = (eu: Pick<SanctionsSource, "generated_at" | "sha256">, entries: SanctionsDataset["entries"]): Base =>
  ({ generated_at: eu.generated_at, sha256: eu.sha256, entries: new Set(entries.map((e) => e.id)), names: new Set(entries.flatMap((e) => e.names.map((n) => sortedKey(nameTokens(n))))) });
const euOf = (sources: readonly SanctionsSource[]) => sources.find((s) => s.list === "EU")!;

/** The list this deployment carries (merged by a person), as its committed record says. */
export interface Deployed { dataset_sha256: string; sources: SanctionsSource[] }
/** `asset`: the deployment's static files. The rest is a test's own, for its small made-up file; the daily job passes none. */
export interface FetchOptions { asset?: AssetReader; timeoutMs?: number; maxBytes?: number; deployed?: Deployed; bounds?: Bounds }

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
    if (res.status === 429) { void res.body?.cancel().catch(() => undefined); throw new RenewalRefused("busy", "the source answered 429", retryAfter(res, now)); }
    if (res.status !== 200 || !res.body) { void res.body?.cancel().catch(() => undefined); throw new RenewalRefused("source_down", `the source answered ${res.status}`); }
    if (Number(res.headers.get("content-length") ?? 0) > maxBytes) { void res.body.cancel().catch(() => undefined); throw new RenewalRefused("size", `the source says more than ${maxBytes} bytes`); }
    return await readEuParts(bytesOf(res, ac.signal), now, maxBytes, o.bounds);
  } catch (e) {
    if (e instanceof RenewalRefused) throw e;
    if (e instanceof SanctionsIngestRefused) throw new RenewalRefused(CODE[e.code], e.message);
    throw new RenewalRefused("source_down", ac.signal.aborted ? `no whole answer within ${timeoutMs / 1000} s` : `the fetch failed (${(e as Error).message.slice(0, 160)})`);
  } finally { clearTimeout(timer); ac.abort(); }
}

/** How much of `base` is gone from the next file. */
interface Gone { entries: number; names: number }
/** Refuses a file that is older than `base`, that changed under the same date, or that misses more than MAX_FALL of it. */
export function holdAgainst(next: Base, base: Base, what: string): Gone {
  const [a, b] = [Date.parse(next.generated_at), Date.parse(base.generated_at)];
  if (!(a >= b)) throw new RenewalRefused("older", `the source's file is of ${next.generated_at}, ${what} of ${base.generated_at}`);
  if (a === b && next.sha256 !== base.sha256) throw new RenewalRefused("same_date", `the source's file is not the one ${what} was made from, and both say ${base.generated_at}`);
  const gone = (k: keyof Gone): number => {
    let n = 0;
    for (const x of base[k]) if (!next[k].has(x)) n++;
    if (n > base[k].size * MAX_FALL) throw new RenewalRefused("shrunk", `${n} of the ${base[k].size} ${k} of ${what} are gone from the source's file, more than ${MAX_FALL * 100}%`);
    return n;
  };
  return { entries: gone("entries"), names: gone("names") };
}

/** The deployment's own list, from its static files: the committed one byte for byte, or the renewal is refused. */
async function carriedList(asset: AssetReader | undefined, deployed: Deployed): Promise<SanctionsDataset["entries"]> {
  const res = await asset?.(SANCTIONS_ASSET_PATH);
  const text = res?.ok ? await res.text() : null;
  if (text === null || (await sha256Hex(text)) !== deployed.dataset_sha256) throw new RenewalRefused("no_measure", `this deployment's own list (${SANCTIONS_ASSET_PATH}) is ${text === null ? "missing" : "not the committed one"}`);
  return SanctionsDataset.parse(JSON.parse(text)).entries;
}

/** Everything a new file is held against; the lists themselves are let go when this returns. */
async function measures(sql: Sql, o: FetchOptions): Promise<{ carried: Base; inForce: Base | null }> {
  const deployed = o.deployed ?? (SANCTIONS_RECORD as Deployed);
  const meta = await storedListMeta(sql);
  // A stored list that does not check out counts as missing (payments are held): then the carried list alone is the
  // measure. A database that does not answer is not that: the attempt fails.
  const stored = await readStoredSanctionsList(sql, meta).catch((e: unknown) => { if (e instanceof StoredListDamaged) return null; throw e; });
  const lists = [...deployed.sources.map((s) => s.list), ...(stored ? stored.dataset.sources.map((s) => s.list) : (meta?.version ?? "").split(", ").filter(Boolean).map((v) => v.split(" ")[0]))];
  if (lists.some((l) => l !== "EU")) throw new RenewalRefused("other_lists", "the list in force, or this deployment's, also holds the UN's or OFAC's");
  const inForce = stored && baseOf(euOf(stored.dataset.sources), stored.dataset.entries);
  if (inForce && stored.meta.sha256 === deployed.dataset_sha256) return { carried: inForce, inForce };
  return { carried: baseOf(euOf(deployed.sources), await carriedList(o.asset, deployed)), inForce };
}

/** Fetches, checks, compares and stores: the list in force afterwards. Throws RenewalRefused, and then nothing was written. */
export async function fetchAndStore(sql: Sql, fetchFn: Outbound, now: Date, o: FetchOptions = {}): Promise<{ meta: StoredListMeta; source: SanctionsSource; gone: Gone }> {
  await renewalTables(sql);
  const held = await measures(sql, o);
  const file = await fetchEu(fetchFn, now, o);
  const next = baseOf({ generated_at: file.parsed.generated_at, sha256: file.sha256 }, file.parsed.entries);
  let gone = holdAgainst(next, held.carried, "the list this deployment carries");
  if (held.inForce) gone = holdAgainst(next, held.inForce, "the list in force");

  const dataset = datasetOf([{ list: "EU", url: SOURCES.EU.url, fetched_at: now.toISOString(), ...file }], now);
  const text = datasetText(dataset), sha = await sha256Hex(text);
  const also = await renewalStatements(sql, { text, sha256: sha, source: dataset.sources[0]!, names: dataset.entries.reduce((n, e) => n + e.names.length, 0), gone });
  try {
    // The upload's own checks (the cap, the schema), and inside the batch: only over a list of an earlier date.
    const written = await storeSanctionsList(sql, text, `platform:${EU_HOST}`, now, sha, { onlyIfNewer: true, also });
    const inForce = await storedListMeta(sql);
    // Another list than ours is in force only when a later one was stored meanwhile; one dated in the future is not that.
    const at = Date.parse(inForce?.built_at ?? "");
    if (!inForce || (inForce.sha256 !== written.sha256 && !(at >= now.getTime() && at <= now.getTime() + 3_600_000))) throw new RenewalRefused("not_stored", "the store did not take it");
    return { meta: inForce, source: dataset.sources[0]!, gone };
  } catch (e) {
    if (e instanceof SanctionsUploadRefused) throw new RenewalRefused(e.code === "sanctions_list_too_large" ? "size" : "broken", e.message);
    throw e;
  }
}

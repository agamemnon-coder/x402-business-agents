// One reading of the FIDO Alliance's list for Purser Cloud (26 Dec 2026; ./keyModels.ts calls it once a day, and
// again after an attempt that got no file; it is loaded only then). Every step refuses with a code, and nothing of the file is believed before its signature is checked:
//
//   where from    MDS_URL, which sends its reader on to one other address of the FIDO Alliance, MDS_FILE_URL: that one
//                 redirect is followed, to that address and no other. Then the revocation lists the signing certificates
//                 name, on their maker's own host only (GlobalSign), asked after the chain and the signature verified.
//   how much      MAX_BYTES and MAX_CRL_BYTES, and TIMEOUT_MS for everything together. On 26 Dec 2026 the file was
//                 11,644,938 bytes (no 312, 561 entries; no 305 on 4 Dec: a new one about every three days; the FIDO
//                 Alliance asks to fetch it once a month and says it changes little). In local workerd the whole of it was
//                 read and checked well within a second.
//   what          the code of the runner (src/passkey/mds.ts badModelsInBlob): the chain to the pinned root, no
//                 certificate of it revoked, the signature, the end date; then its entries, one at a time.
//
// Memory: a Worker has 128 MB. The file is held once (twice while its last bytes come in), decoded over its own bytes, and
// one entry at a time is made into an object; only the models reported unsafe are kept.
import { badModelsInBlob, MdsError, mdsCrlUris, type BadModel } from "../../src/passkey/mds.js";
import { crlFetchUrl, MDS_FILE_URL, MDS_URL } from "../../src/passkey/mdsWhere.js";
import { retryAfter } from "./askAgain.js";
import { KeyModelsRefused } from "./keyModels.js";
import type { Outbound } from "./monitor.js";

/** Twice the file of 26 Dec 2026. */
export const MAX_BYTES = 24_000_000;
/** The largest of its three revocation lists was 10,982 bytes that day. */
export const MAX_CRL_BYTES = 2_000_000;
export const TIMEOUT_MS = 120_000;

/** The pinned roots and the CRL host are a test's own; the daily job passes nothing. */
export interface KeyModelsOptions { roots?: readonly string[]; crlHost?: string; timeoutMs?: number; maxBytes?: number }

const drop = (res: Response): void => { void res.body?.cancel().catch(() => undefined); };

/** The whole answer of one address, or a refusal. `next`: the one address a redirect may name. */
async function ask(fetchFn: Outbound, url: string, max: number, signal: AbortSignal, now: Date, next?: string): Promise<Uint8Array> {
  const host = new URL(url).host;
  let res: Response;
  try { res = await fetchFn(url, { method: "GET", redirect: "manual", signal }); } catch (e) { throw new KeyModelsRefused("source_down", signal.aborted ? `${host}: no whole answer in time` : `${host}: the fetch failed (${(e as Error).message.slice(0, 160)})`); }
  if (res.type === "opaqueredirect" || res.redirected || (res.status >= 300 && res.status < 400)) {
    const to = res.headers.get("location");
    drop(res);
    let at: string | null;
    try { at = to === null ? null : new URL(to, url).href; } catch { at = null; }
    if (next === undefined || at !== next) throw new KeyModelsRefused("wrong_host", `${host} answered with a redirect that is not followed`);
    return ask(fetchFn, next, max, signal, now);
  }
  if (res.status === 429) { drop(res); throw new KeyModelsRefused("busy", `${host} answered 429`, retryAfter(res, now)); }
  if (res.status !== 200 || !res.body) { drop(res); throw new KeyModelsRefused("source_down", `${host} answered ${res.status}`); }
  if (Number(res.headers.get("content-length") ?? 0) > max) { drop(res); throw new KeyModelsRefused("size", `${host} says more than ${max} bytes`); }
  const reader = res.body.getReader(), parts: Uint8Array[] = [];
  const late = new Promise<never>((_, no) => signal.addEventListener("abort", () => no(new Error("the time limit passed")), { once: true }));
  late.catch(() => undefined);
  let n = 0;
  try {
    for (;;) {
      if (signal.aborted) throw new Error("the time limit passed");
      const { done, value } = await Promise.race([reader.read(), late]);
      if (done) break;
      n += value.length;
      if (n > max) throw new KeyModelsRefused("size", `${host} sent more than ${max} bytes`);
      parts.push(value);
    }
  } catch (e) {
    throw e instanceof KeyModelsRefused ? e : new KeyModelsRefused("source_down", `${host}: no whole answer (${(e as Error).message.slice(0, 160)})`);
  } finally { void reader.cancel().catch(() => undefined); }
  const out = new Uint8Array(n);
  let at = 0;
  for (let p = parts.shift(); p; p = parts.shift()) { out.set(p, at); at += p.length; }
  return out;
}

const CODE = { unverified: "not_verified", payload: "broken", stale: "stale" } as const;
/** src/passkey/mds.ts's refusal as one of this job's codes. */
const checked = <T>(run: () => T): T => { try { return run(); } catch (e) { throw e instanceof MdsError ? new KeyModelsRefused(CODE[e.code], e.message) : e; } };

/** Fetches the list and its signers' revocation lists, checks them, and answers what it says of unsafe models. */
export async function fetchKeyModels(fetchFn: Outbound, now: Date, o: KeyModelsOptions = {}): Promise<{ no: number; nextUpdate: string; entries: number; models: BadModel[]; bytes: number }> {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), o.timeoutMs ?? TIMEOUT_MS), roots = o.roots ? { roots: o.roots } : {};
  try {
    const file = await ask(fetchFn, MDS_URL, o.maxBytes ?? MAX_BYTES, ac.signal, now, MDS_FILE_URL), bytes = file.length;
    const crls: Uint8Array[] = [];
    for (const [i, named] of checked(() => mdsCrlUris(file, { now, ...roots })).entries()) {
      if (!named[0]) throw new KeyModelsRefused("not_verified", `certificate ${i} of the file's signing chain names no revocation list`);
      let at: string;
      try { at = crlFetchUrl(named[0], o.crlHost); } catch (e) { throw new KeyModelsRefused("wrong_host", (e as Error).message); }
      crls.push(await ask(fetchFn, at, MAX_CRL_BYTES, ac.signal, now));
    }
    return { ...checked(() => badModelsInBlob(file, { now, crls, ...roots })), bytes };
  } finally { clearTimeout(timer); ac.abort(); }
}

// The copy of the audit logs as files that only grow (append blobs) in Azure Blob Storage, over plain fetch with a managed
// identity's token; no key and no SDK. One of the two places ./auditCopy.ts can keep it, and the usual one.
// infra/azure/services/auditCopy-files.bicep makes the two containers, their rule and the rights.
//
//   audit-copy/<company>/<restart>/<first row>    the rows from that one on, a line each: position, hash before it, hash
//   audit-copy-accepted/<company>                 where a person let the company go on after a restore, a line each. The server
//                                                 only reads it; the job of ./auditCopySetup.ts writes it
//
// A file takes 50,000 additions, then the next one begins. Its name is the number of its first row, so nothing has to be listed or
// remembered: the length of a file says which row its last line must be, and where the next file begins. A last line that is not
// that row, or is not whole, or does not follow from the one before it, is no answer.
//
// An addition says at which length it is to go (x-ms-blob-condition-appendpos). So of two that write at once only one does, and one
// whose answer was lost can be followed by the same again: whichever comes second is refused, then what is there is read.
//
// Two walls keep what is there. The rule on both containers (time-based retention that lets files grow) refuses a change to anybody.
// And the server's identity may read and add, no more. It proves that to itself when it begins and every few minutes: it asks for
// what it must not be able to do, each time of something that is not there and under a condition that nothing meets. With a right it
// should not have the answer is "not there" or "condition not met"; without it Azure says that the right is missing. Nothing is
// changed either way.
//
// learn.microsoft.com/rest/api/storageservices, read 30 Dec 2026: append-block, put-blob, get-blob, get-blob-properties,
// get-container-properties, authorize-with-azure-active-directory ("Put Blob ... to create new blob: blobs/add/action", "Append
// Block: blobs/write or blobs/add/action"). And learn.microsoft.com/azure/storage/blobs/immutable-container-level-worm-policies.
import { GENESIS } from "../../../src/audit/log.js";
import { cappedText } from "../../../src/lib/cappedBody.js";
import type { TokenSource } from "../managedIdentity.js";
import { NotKept, type CopyStore, type KeptRow } from "./auditCopyStore.js";
import type { Fetch } from "./fraudLabRecord.js";

/** What a token for Azure's storage is asked for. */
export const BLOBS_RESOURCE = "https://storage.azure.com/";
/** The container of the rows, by its one name in an account of Azure's. The accepted ones are in the one beside it. */
export const COPY_BLOBS = /^https:\/\/[a-z0-9]{3,24}\.blob\.core\.windows\.net\/audit-copy$/;

export interface BlobsOptions {
  /** https://<account>.blob.core.windows.net/audit-copy */
  blobs: string;
  token: TokenSource;
  /** For one question, however many requests it takes. */
  timeoutMs?: number;
  fetch?: Fetch;
  /** For the tests: KEPT_MS and FULL, smaller. */
  keptMs?: number;
  full?: number;
}

const VERSION = "2023-11-03", TIMEOUT_MS = 5_000;
/** Azure's own limit: so many additions to one file, and not one more (append-block, Remarks). */
const FULL = 50_000;
/** Files of one company that are looked through; each full one is 50,000 actions. */
const MOST_FILES = 1_000;
/** For so long it is taken for granted that nothing here can be changed with this identity. A right that is given or taken needs minutes to work in Azure too. */
const KEPT_MS = 5 * 60_000;

const digits = (n: number, width: number): string => {
  const s = String(n);
  if (!Number.isSafeInteger(n) || n < 0 || s.length > width) throw new Error("a position that cannot be");
  return s.padStart(width, "0");
};
const COMPANY = /^t_[A-Za-z0-9_-]{6,64}$/;
const HASH = /^[0-9a-f]{64}$/;
const ROW = /^(\d{15}) ([0-9a-f]{64}) ([0-9a-f]{64})\n$/, ROW_BYTES = 146;
const GO_ON = /^(\d{9}) (\d{15}) ([0-9a-f]{64})\n$/, GO_ON_BYTES = 91;

/** No company's name begins like these. The first is never made. */
const NEVER = "never-there", TRIED = "set-up";
/** Azure's word that this identity has not the right. Its other 403s say something else: a closed network, a token it does not know. */
const NO_RIGHT = "AuthorizationPermissionMismatch";
/** A state no file is ever in, and a lease nobody holds. */
const UNMET = { "if-match": "\"0x0\"" }, NO_LEASE = "00000000-0000-4000-8000-000000000000";

type Right = "add" | "change" | "delete" | "manage the container";
const ASKS: Record<Right, { method: string; path: string; headers: Record<string, string>; body?: string }> = {
  add: { method: "PUT", path: `/${NEVER}?comp=appendblock`, headers: { ...UNMET, "x-ms-blob-condition-appendpos": "0" }, body: "-" },
  change: { method: "PUT", path: `/${NEVER}?comp=metadata`, headers: UNMET },
  delete: { method: "DELETE", path: `/${NEVER}`, headers: UNMET },
  // Giving back a lease that nobody has. Whoever manages the account has this right too, and could take the rule away.
  "manage the container": { method: "PUT", path: "?restype=container&comp=lease", headers: { "x-ms-lease-action": "release", "x-ms-lease-id": NO_LEASE } },
};
const ONLY_READS: readonly Right[] = ["add", "change", "delete", "manage the container"], ONLY_ADDS = ONLY_READS.slice(1);

interface File { name: string; length: number; additions: number; etag: string }
/** Where the next row goes: the file there is, or `null` where the first or the next one has to be made. */
type Place = File | null;

export interface BlobsCopy {
  /** Throws NotKept, or anything else where that is not known, unless the rule is on both containers and this identity adds to `adds` alone, and changes nothing. */
  kept(adds: "rows" | "accepted"): Promise<void>;
  store(): CopyStore;
  /** By the job's identity: the company goes on from this row, under the next number. False: this very row was accepted before, and nothing was written; `again` writes it all the same. */
  accept(company: string, seq: number, hash: string, again: boolean): Promise<boolean>;
  /** By the job's identity: that a file can be made and added to with this right and under this rule. Its one line stays. */
  tryAdding(): Promise<void>;
}

export function blobsCopy(o: BlobsOptions): BlobsCopy {
  if (!COPY_BLOBS.test(o.blobs)) throw new Error("the copy's address is not its container in Azure's storage, over https");
  const call = o.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const rowsAt = o.blobs, acceptedAt = `${o.blobs}-accepted`, full = o.full ?? FULL;
  const inTime = (): AbortSignal => AbortSignal.timeout(o.timeoutMs ?? TIMEOUT_MS);

  const ask = async (method: string, url: string, signal: AbortSignal, more: { headers?: Record<string, string>; body?: string } = {}): Promise<Response> => {
    const authorization = `Bearer ${await o.token.get()}`;
    let r: Response;
    try {
      r = await call(url, { method, redirect: "error", signal, ...(more.body === undefined ? {} : { body: more.body }), headers: { ...more.headers, authorization, "x-ms-version": VERSION, "x-ms-date": new Date().toUTCString() } });
    } catch (e) { throw new Error(signal.aborted ? "no answer in time" : `no answer (${e instanceof Error ? e.name : "unknown"})`, { cause: e }); }
    if (r.status === 401) o.token.forget();
    return r;
  };
  const codeOf = (r: Response): string => { const c = r.headers.get("x-ms-error-code") ?? ""; return /^\w{1,80}$/.test(c) ? c : ""; };
  const done = async (r: Response): Promise<void> => { await r.body?.cancel().catch(() => undefined); };
  const unexpected = (what: string, r: Response): Error => new Error(`${what}: the store answered ${`${r.status} ${codeOf(r)}`.trim()}`);
  const whole = (r: Response, name: string): number => { const v = r.headers.get(name) ?? ""; if (!/^\d{1,15}$/.test(v)) throw new Error(`the store did not say ${name}`); return Number(v); };

  /** The file as it is now; null: it is not there, in the store's own words. */
  async function look(at: string, name: string, company: string, width: number, signal: AbortSignal): Promise<File | null> {
    const what = "a file of the copy could not be looked at", r = await ask("HEAD", `${at}/${name}`, signal);
    await done(r);
    // Only that word for this one file: a container that is gone is not "no such file".
    if (r.status === 404 && codeOf(r) === "BlobNotFound") return null;
    if (r.status !== 200) throw unexpected(what, r);
    const length = whole(r, "content-length"), etag = r.headers.get("etag") ?? "";
    // Whose file it is comes with it: an answer about another company is no answer.
    if (r.headers.get("x-ms-blob-type") !== "AppendBlob" || r.headers.get("x-ms-meta-company") !== company || !etag) throw new Error(`${what}: it is not one of the copy's`);
    if (length % width !== 0) throw new Error(`${what}: its last line is not whole`);
    return { name, length, additions: whole(r, "x-ms-blob-committed-block-count"), etag };
  }

  /** The last lines of a file, at most two or so many, exactly as it was when it was looked at. */
  async function lastLines(at: string, f: File, width: number, signal: AbortSignal, most = 2): Promise<string[]> {
    const what = "the end of a file of the copy could not be read", from = Math.max(0, f.length - most * width), bytes = f.length - from;
    const r = await ask("GET", `${at}/${f.name}`, signal, { headers: { range: `bytes=${from}-${f.length - 1}`, "if-match": f.etag } });
    if (r.status !== 206 || r.headers.get("content-range") !== `bytes ${from}-${f.length - 1}/${f.length}`) { await done(r); throw unexpected(what, r); }
    let text: string | null;
    try { text = await cappedText(r as unknown as Request, bytes); } catch (e) { throw new Error(`${what}: ${signal.aborted ? "no answer in time" : "its answer broke off"}`, { cause: e }); }
    if (text?.length !== bytes) throw new Error(`${what}: it is not as long as it says`);
    return Array.from({ length: bytes / width }, (_, i) => text.slice(i * width, (i + 1) * width));
  }

  /** Makes a file, empty. Anything but "made" is a throw; one that is there after all is found by the next look. */
  async function make(at: string, name: string, company: string, signal: AbortSignal): Promise<void> {
    const r = await ask("PUT", `${at}/${name}`, signal, { headers: { "x-ms-blob-type": "AppendBlob", "if-none-match": "*", "content-type": "text/plain", "x-ms-meta-company": company } });
    await done(r);
    if (r.status !== 201) throw unexpected("a file of the copy could not be made", r);
  }

  /** Adds at exactly that length, or throws. After a throw it is not known whether it was added: who asks again looks first. */
  async function append(at: string, name: string, length: number, text: string, signal: AbortSignal): Promise<number> {
    const what = "the copy did not say that it took the rows", r = await ask("PUT", `${at}/${name}?comp=appendblock`, signal, { body: text, headers: { "content-type": "application/octet-stream", "x-ms-blob-condition-appendpos": String(length) } });
    await done(r);
    if (r.status !== 201) throw unexpected(what, r);
    if (whole(r, "x-ms-blob-append-offset") !== length) throw new Error(`${what} where they were to go`);
    return whole(r, "x-ms-blob-committed-block-count");
  }

  /** Where a person last let this company go on; number 0 and row 0 where nobody did. */
  async function acceptedOf(company: string, signal: AbortSignal): Promise<{ file: File | null; last: KeptRow }> {
    const file = await look(acceptedAt, company, company, GO_ON_BYTES, signal);
    if (!file?.length) return { file, last: { company, restart: 0, seq: 0, hash: GENESIS } };
    const m = GO_ON.exec((await lastLines(acceptedAt, file, GO_ON_BYTES, signal)).at(-1)!);
    const last = m && { company, restart: Number(m[1]), seq: Number(m[2]), hash: m[3]! };
    if (!last || last.restart !== file.length / GO_ON_BYTES || (last.seq === 0) !== (last.hash === GENESIS)) throw new Error("what was accepted of this company could not be read");
    return { file, last };
  }

  const nameOf = (company: string, restart: number, first: number): string => `${company}/${digits(restart, 9)}/${digits(first, 15)}`;

  function store(): CopyStore {
    const since = performance.now(), ends = new AbortController();
    const limit = (): AbortSignal => AbortSignal.any([ends.signal, inTime()]);
    const places = new WeakMap<KeptRow, Place>();
    /** The last rows of full files, which never change again. */
    const past = new Map<string, { seq: number; hash: string }>();

    /** The last row of the file that begins after `before`, which must follow from it. */
    async function lastRow(f: File, before: { seq: number; hash: string }, signal: AbortSignal): Promise<{ seq: number; hash: string }> {
      const seq = before.seq + f.length / ROW_BYTES;
      const lines = (await lastLines(rowsAt, f, ROW_BYTES, signal)).map((l) => ROW.exec(l));
      let link = lines.length === f.length / ROW_BYTES ? before.hash : null;
      for (const [i, m] of lines.entries()) {
        if (!m || Number(m[1]) !== seq - (lines.length - 1 - i) || (link !== null && m[2] !== link)) throw new Error("the copy's newest row could not be read");
        link = m[3]!;
      }
      return { seq, hash: link! };
    }

    return {
      newest: async (company) => {
        if (!COMPANY.test(company)) throw new Error("that is not a company's id");
        const signal = limit(), { restart, ...from } = (await acceptedOf(company, signal)).last;
        let before = { seq: from.seq, hash: from.hash }, place: Place;
        for (let n = 0; ; n++) {
          if (n === MOST_FILES) throw new Error("the copy has more files of this company than are looked through");
          const name = nameOf(company, restart, before.seq + 1), known = past.get(name);
          if (known) { before = known; continue; }
          const f = await look(rowsAt, name, company, ROW_BYTES, signal);
          // The next one was not begun, or was made and nothing added yet: the row before it is the newest.
          if (!f?.length) { place = f; break; }
          before = await lastRow(f, before, signal);
          if (f.additions < full) { place = f; break; }
          past.set(name, before);
        }
        const newest: KeptRow = { company, restart, ...before };
        places.set(newest, place);
        return newest;
      },
      add: async (after, rows) => {
        const first = rows[0], signal = limit();
        if (!first) return after;
        let to = places.get(after);
        if (to === undefined) throw new Error("rows can only be added after the newest one that was read");
        let before: { seq: number; hash: string } = after, text = "";
        for (const r of rows) {
          if (r.seq !== before.seq + 1 || r.prev_hash !== before.hash || !HASH.test(r.row_hash)) throw new Error("these rows do not follow from the newest one of the copy");
          text += `${digits(r.seq, 15)} ${r.prev_hash} ${r.row_hash}\n`;
          before = { seq: r.seq, hash: r.row_hash };
        }
        if (to === null) {
          to = { name: nameOf(after.company, after.restart, first.seq), length: 0, additions: 0, etag: "" };
          await make(rowsAt, to.name, after.company, signal);
        }
        const additions = await append(rowsAt, to.name, to.length, text, signal);
        const newest: KeptRow = { ...after, ...before };
        // Full now: the next row begins another file.
        places.set(newest, additions < full ? { ...to, length: to.length + text.length, additions } : null);
        return newest;
      },
      get stale() { return performance.now() - since >= (o.keptMs ?? KEPT_MS); },
      // Nothing stands open between two requests.
      idle: () => undefined,
      close: () => { ends.abort(new Error("closed")); },
    };
  }

  return {
    store,
    kept: async (adds) => {
      const signal = inTime();
      const ruled = async (at: string): Promise<void> => {
        const r = await ask("HEAD", `${at}?restype=container`, signal);
        await done(r);
        if (r.status !== 200) throw unexpected("a container of the copy could not be looked at", r);
        if (r.headers.get("x-ms-has-immutability-policy") !== "true") throw new NotKept(`its container ${new URL(at).pathname.slice(1)} has no rule against changes`);
      };
      const cannot = async (at: string, right: Right): Promise<void> => {
        const { method, path, headers, body } = ASKS[right], r = await ask(method, at + path, signal, { headers, ...(body === undefined ? {} : { body }) });
        await done(r);
        if (r.status === 403 && codeOf(r) === NO_RIGHT) return;
        // Anything the store says of the file or the lease itself: so it had let us through.
        if (r.ok || ([404, 409, 412].includes(r.status) && codeOf(r) !== "ContainerNotFound")) throw new NotKept(`this identity could ${right === "add" ? "add to" : right === "manage the container" ? "manage" : `${right} what is in`} ${new URL(at).pathname.slice(1)}`);
        throw unexpected("whether the copy could be changed from here is not known", r);
      };
      const asked = await Promise.allSettled([
        ruled(rowsAt), ruled(acceptedAt),
        ...(adds === "rows" ? ONLY_ADDS : ONLY_READS).map((r) => cannot(rowsAt, r)), ...(adds === "accepted" ? ONLY_ADDS : ONLY_READS).map((r) => cannot(acceptedAt, r)),
      ]);
      const failed = asked.flatMap((a) => (a.status === "rejected" ? [a.reason as unknown] : []));
      // That it could be changed is said before that something was not answered.
      if (failed.length) throw failed.find((e) => e instanceof NotKept) ?? failed[0];
    },
    accept: async (company, seq, hash, again) => {
      if (!COMPANY.test(company) || !HASH.test(hash)) throw new Error("that is not a company's id, or not a row's hash");
      const signal = inTime(), { file, last } = await acceptedOf(company, signal);
      // Any time before, not the last time alone: what was paid since that row would be forgotten all the same.
      if (file?.length && !again) {
        const lines = (await lastLines(acceptedAt, file, GO_ON_BYTES, signal, file.length / GO_ON_BYTES)).map((l) => GO_ON.exec(l));
        if (lines.some((m, i) => Number(m?.[1]) !== i + 1)) throw new Error("what was accepted of this company could not be read");
        if (lines.some((m) => Number(m![2]) === seq && m![3] === hash)) return false;
      }
      if (!file) await make(acceptedAt, company, company, signal);
      await append(acceptedAt, company, file?.length ?? 0, `${digits(last.restart + 1, 9)} ${digits(seq, 15)} ${hash}\n`, signal);
      return true;
    },
    tryAdding: async () => {
      const signal = inTime(), line = "tried\n", there = await look(acceptedAt, TRIED, TRIED, line.length, signal);
      if (!there) await make(acceptedAt, TRIED, TRIED, signal);
      if (!there || there.additions < full) await append(acceptedAt, TRIED, there?.length ?? 0, line, signal);
    },
  };
}

/** For the server: opened only when it is seen that it can add rows, and change nothing. */
export async function openBlobs(o: BlobsOptions): Promise<CopyStore> {
  const c = blobsCopy(o);
  await c.kept("rows");
  return c.store();
}

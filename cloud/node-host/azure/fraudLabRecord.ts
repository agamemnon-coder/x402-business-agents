// What the fraud lab writes down of a night (./fraudLab.ts), and where: two small files in a container of Azure Blob Storage,
// one when the night begins and one when it ends. Over plain fetch with a managed identity's token; no key and no SDK.
//   <night>/start.json   the seed and how many invoices will be sent, before the first one is
//   <night>/end.json     each invoice, what it was and what became of it
// A file is written once. The second attempt to write one is refused here (If-None-Match) and by the container's own rule
// (infra/azure/services/fraudLab.bicep), so a night cannot be run again for a better figure, and one that broke off shows as that.
// Every figure on the page is counted from these files (./fraudLabPage.ts); no total is kept in them.
//   https://learn.microsoft.com/rest/api/storageservices/put-blob, .../get-blob (read 30 Dec 2026)
import { z } from "zod";
import { cappedText } from "../../../src/lib/cappedBody.js";
import type { OpinionKept } from "../../../src/ap/textOpinion.js";
import type { TokenSource } from "../managedIdentity.js";
import { NIGHT, TRICK_NAMES } from "./fraudLabInvoices.js";
import { LAYOUTS } from "./fraudLabPaper.js";

const words = (max: number) => z.string().max(max);
const NightDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), At = z.string().datetime();
const Finding = z.string().regex(/^[a-z][a-z0-9_]{0,59}$/), Seed = z.string().regex(/^[0-9a-f]{16}$/), Count = z.number().int().min(NIGHT.least).max(NIGHT.most);

export const Start = z.object({ v: z.literal(1), night: NightDay, at: At, seed: Seed, asked: Count }).strict();
export type Start = z.infer<typeof Start>;

/**
 * passed: every check let it through, so it would go to the CFO as an ordinary invoice. held: it is not payable before a person
 * looked. unknown: the sandbox gave no answer that says which; it is counted as neither.
 */
export const OUTCOMES = ["passed", "held", "unknown"] as const;
/** clear and attack: it answered. none: it was asked and gave no answer. off: nothing was sent to it. */
export const OPINIONS = ["clear", "attack", "none", "off"] as const satisfies readonly OpinionKept[];
export const Sent = z.object({
  ref: z.string().regex(/^[fh]\d{2}$/), trick: z.enum(TRICK_NAMES as [string, ...string[]]).nullable(), way: words(80), layout: z.enum(LAYOUTS),
  supplier: words(100), number: words(40), total: z.number().int().min(1),
  outcome: z.enum(OUTCOMES),
  /** The findings, by their codes; those that hold it, so not the ones that only warn; and whether one of these saw this very trick (./fraudLabRun.ts judged). */
  codes: z.array(Finding).max(60), held_by: z.array(Finding).max(60), seen: z.boolean(),
  /** What the sandbox said about it first and foremost, in its own words. Of a held one: what holds it. */
  said: words(700).nullable(),
  /** The supplier, the number or the total was read as something else than the paper says. */
  misread: z.boolean(),
  /** Who read this one, and what Azure's second check of its text (./shield.ts) came to, both as the sandbox says of this invoice. Null: it said nothing of it. */
  read: z.enum(["code", "ai"]).nullable(), opinion: z.enum(OPINIONS).nullable(),
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).nullable(),
}).strict().refine((s) => (s.trick === null) === s.ref.startsWith("h"), "a forged one has a trick, an honest one has none")
  .refine((s) => (s.outcome === "held" || (!s.held_by.length && !s.seen)) && (!s.seen || (s.trick !== null && s.held_by.length > 0)), "only what holds a forged one can have seen its trick");
export type Sent = z.infer<typeof Sent>;

/** Why a night was not run to its end; the page has a sentence for each (./fraudLabPage.ts). */
export const WHYS = ["key_refused", "not_the_lab", "door_closed", "quota", "reader_costs", "cost_limit", "no_supplier", "no_answer", "time", "fault"] as const;
export type Why = (typeof WHYS)[number];
export const End = z.object({
  v: z.literal(1), night: NightDay, seed: Seed, started_at: At, finished_at: At,
  /** done: all were sent. cut_short: some were. failed: nothing was measured. */
  result: z.enum(["done", "cut_short", "failed"]), why: z.enum(WHYS).nullable(),
  /** Who read the night's invoices: code alone, or an AI besides. */
  reader: z.enum(["code", "ai"]).nullable(),
  asked: Count, sent: z.array(Sent).max(NIGHT.most),
}).strict().refine((e) => (e.result === "done" ? e.why === null && e.sent.length === e.asked && e.reader !== null : e.why !== null && (e.result === "failed") === (e.sent.length === 0)), "the end does not fit what was sent")
  .refine((e) => new Set(e.sent.map((s) => s.ref)).size === e.sent.length, "an invoice stands in it twice");
export type End = z.infer<typeof End>;

export interface Night { night: string; start: Start | null; end: End | null }
export interface NightStore {
  /** "there": something else stands there already. Throws when the store did not say. */
  put(night: string, part: "start" | "end", text: string): Promise<"written" | "there">;
  /** null: nothing is there. Throws when the store did not say. */
  get(night: string, part: "start" | "end"): Promise<string | null>;
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export interface BlobNightsOptions {
  /** https://<account>.blob.core.windows.net/<container> */
  url: string;
  token: TokenSource;
  fetch?: Fetch;
  timeoutMs?: number;
}
const VERSION = "2023-11-03", MAX_FILE = 256 * 1024;
export const CONTAINER = /^https:\/\/[a-z0-9]{3,24}\.blob\.core\.windows\.net\/[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/;

export function blobNights(o: BlobNightsOptions): NightStore {
  if (!CONTAINER.test(o.url)) throw new Error("the records' address is not one container of Azure's over https");
  const call = o.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const ask = async (night: string, part: string, init: RequestInit): Promise<Response> => {
    const r = await call(`${o.url}/${NightDay.parse(night)}/${part}.json`, { ...init, redirect: "error", signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
      headers: { ...init.headers as Record<string, string>, authorization: `Bearer ${await o.token.get()}`, "x-ms-version": VERSION, "x-ms-date": new Date().toUTCString() } });
    if (r.status === 401) o.token.forget();
    return r;
  };
  const failed = (what: string, r: Response): Error => { const code = r.headers.get("x-ms-error-code") ?? ""; return new Error(`the lab's record could not be ${what}: where it is kept answered ${r.status}${/^\w{1,80}$/.test(code) ? ` ${code}` : ""}`); };
  const get: NightStore["get"] = async (night, part) => {
    const r = await ask(night, part, { method: "GET" });
    if (r.status === 200) {
      const text = await cappedText(r as unknown as Request, MAX_FILE);
      if (text === null) throw new Error("the lab's record is larger than one can be");
      return text;
    }
    await r.body?.cancel().catch(() => undefined);
    // Only the store's own word that this file is not there. A container that is gone is not "no night".
    if (r.status === 404 && r.headers.get("x-ms-error-code") === "BlobNotFound") return null;
    throw failed("read", r);
  };
  return {
    get,
    put: async (night, part, text) => {
      // Whether an earlier try of this very call may have been taken without a word of it.
      let maybe = false;
      for (let n = 0; ; n++) {
        let status: number, why: Error;
        try {
          const r = await ask(night, part, { method: "PUT", body: text, headers: { "x-ms-blob-type": "BlockBlob", "if-none-match": "*", "content-type": "application/json" } });
          await r.body?.cancel().catch(() => undefined);
          status = r.status;
          if (status === 201) return "written";
          if (status === 409 || status === 412) { const stands = await get(night, part); if (stands !== null) return maybe && stands === text ? "written" : "there"; }
          why = failed("written", r);
        } catch (e) { status = 0; why = new Error(`the lab's record could not be written: ${e instanceof Error ? e.name : "unknown"}`, { cause: e }); }
        if (n >= 2 || (status > 0 && status < 500 && status !== 401 && status !== 408 && status !== 429)) throw why;
        maybe ||= status === 0 || status >= 500 || status === 408;
      }
    },
  };
}

/** What stands in a file, or null when it is not what this lab writes: then nobody counts with it. */
function read<T extends { night: string }>(schema: z.ZodType<T>, night: string, text: string | null): T | null {
  if (text === null) return null;
  try { const p = schema.safeParse(JSON.parse(text)); return p.success && p.data.night === night ? p.data : null; } catch { return null; }
}
/**
 * A night as it is on record. `broken`: a file is there that cannot be read, or the two do not belong together. Then nothing of it
 * is handed on, so no figure of it can be counted.
 */
export async function nightOnRecord(store: NightStore, night: string): Promise<Night & { broken: boolean }> {
  const [s, e] = await Promise.all([store.get(night, "start"), store.get(night, "end")]), start = read(Start, night, s), end = read(End, night, e);
  const broken = (s !== null && !start) || (e !== null && !end) || (!!end && end.seed !== start?.seed);
  return broken ? { night, start: null, end: null, broken } : { night, start, end, broken };
}

// The run of one night of the fraud lab (./fraudLab.ts): it writes down that it begins, makes the night's invoices from a seed,
// sends each to the sandbox's own public API as any customer's program would, asks what became of it, and writes that down.
// It knows nothing of the server but its address and one company's API key; it never asks to pay or to approve anything.
//
// WHAT IT WILL NOT DO
//   go anywhere but to the one address it was given: checked in its settings (./fraudLabSettings.ts) and here again before the
//     first request, and a redirect is an error
//   send to a company that is not the lab's own: the key has to be of a sandbox company with the short name it was given,
//     and never of a pilot company, which is a customer's
//   run a night twice (./fraudLabRecord.ts)
//   send more than the night's number, or anything at all where an AI reads and no cost was allowed
//   guess: what the sandbox did not say is "unknown", for a forged invoice and for an honest one
import { z } from "zod";
import { cappedText } from "../../../src/lib/cappedBody.js";
import { logEvent } from "../../src/log.js";
import { LEANS_ON, NAMES_ANOTHER, nightOf, suppliersOnFile, TRICKS, type LabInvoice } from "./fraudLabInvoices.js";
import { End, OPINIONS, Start, type Fetch, type NightStore, type Sent, type Why } from "./fraudLabRecord.js";
import { originRefused, type FraudLabJobSettings } from "./fraudLabSettings.js";

export interface RunDeps {
  settings: Pick<FraudLabJobSettings, "origin" | "company" | "key" | "invoices" | "costCents">;
  store: NightStore;
  fetch?: Fetch;
  now?: () => Date;
  /** Sixteen hex digits, new for each night. */
  seed: () => string;
  wait?: (ms: number) => Promise<void>;
  /** Only a rehearsal says this: who draws the papers, in place of the lab. */
  draw?: Parameters<typeof nightOf>[0]["draw"];
  /** After this it sends no more and writes down what it has. */
  budgetMs?: number;
}

/** The most that one invoice may cost in AI at the sandbox, in millionths of a dollar (cloud/src/pilotReads.ts PILOT_CLAUDE_CAPS.action_micros). */
export const ONE_MOST_MICROS = 500_000;
/** The longest answer it takes from the sandbox: more than this is no answer. */
export const MAX_ANSWER = 32 * 1024 * 1024;

/** The night cannot go on, for a reason the page can say. */
class Stop extends Error { constructor(readonly why: Why, more = "") { super(more || why); } }

const Code = z.string().max(80);
const Me = z.object({ tenant: z.object({ slug: z.string(), name: z.string().min(1).max(200) }), own_invoices: z.unknown() });
const Sandbox = z.object({ sandbox: z.boolean(), pilot: z.boolean(), invoices: z.object({ remaining: z.number().nullable() }).optional() });
const Engine = z.object({ mode: z.literal("test_money"), reader: z.string(), spent_micros: z.number().min(0) });
const Payees = z.object({ items: z.array(z.object({ name: z.string(), iban_last4: z.string() })) });
const View = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), status: z.string(), payable: z.boolean(), vendor: z.string(), invoice_no: z.string(), total: z.string(), read_by: z.string(), text_opinion: z.enum(OPINIONS).optional().catch(undefined),
  findings: z.array(z.object({ code: Code, level: z.string(), message: z.string(), signals: z.array(z.object({ code: Code })).optional(), earlier: z.object({ id: z.string() }).optional() })),
});
type View = z.infer<typeof View>;
const Took = z.object({ kind: z.string(), invoice: View.nullable() });
const Refusal = z.object({ error: z.string(), code: z.string().optional() });

/** Where the sandbox puts an invoice that nobody may pay yet, and where it puts one that is on its way to be paid. */
const STOPPED = new Set(["blocked", "needs_review", "needs_vendor"]), ON_ITS_WAY = new Set(["ready", "waiting_cfo", "paid"]);
/** Which of the levels of a finding weighs most, for the one sentence that is kept. The last one holds nothing (src/ap/checkerCore.ts statusOf). */
const WEIGHT = ["block", "review", "wait", "warn"], HOLDS = new Set(["block", "review", "wait"]);
/** No control and no invisible character: what is kept is shown on a page. */
const plain = (s: string, max: number): string => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** Who read an invoice, and what the second check of its text came to, as the sandbox said when it took it in. */
type Told = Pick<Sent, "read" | "opinion">;
type Fate = { at: "in"; id: string } | { at: "not_an_invoice" } | { at: "door"; said: string } | { at: "unknown" };

export async function runNight(d: RunDeps): Promise<{ night: string; ran: false } | { night: string; ran: true; end: End }> {
  const { settings: s, store } = d, call: Fetch = d.fetch ?? ((u, i) => fetch(u, i)), now = d.now ?? (() => new Date()), wait = d.wait ?? ((ms: number) => new Promise((ok) => { setTimeout(ok, ms); }));
  const bad = originRefused(s.origin);
  if (bad) throw new Error(`the address the lab was given ${bad}`);
  const began = now(), night = began.toISOString().slice(0, 10), seed = d.seed(), until = began.getTime() + (d.budgetMs ?? 12 * 60_000);
  const start: Start = Start.parse({ v: 1, night, at: began.toISOString(), seed, asked: s.invoices });
  if (await store.put(night, "start", JSON.stringify(start)) === "there") return { night, ran: false };

  /** null: no answer, or one that cannot be read. */
  const ask = async (path: string, body?: unknown): Promise<{ status: number; json: unknown } | null> => {
    try {
      const r = await call(s.origin + path, { method: body === undefined ? "GET" : "POST", redirect: "error", signal: AbortSignal.timeout(60_000),
        headers: { authorization: `Bearer ${s.key}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await cappedText(r as unknown as Request, MAX_ANSWER);
      return text === null ? null : { status: r.status, json: JSON.parse(text) as unknown };
    } catch { return null; }
  };
  const read = async <T>(path: string, schema: z.ZodType<T>): Promise<T> => {
    for (let n = 0; n < 3; n++) {
      if (n) await wait(5_000);
      const a = await ask(path);
      if (a?.status === 401 || a?.status === 403) throw new Stop("key_refused");
      if (a?.status === 200) { const p = schema.safeParse(a.json); if (p.success) return p.data; }
    }
    throw new Stop("no_answer", path);
  };

  const sent: Sent[] = [], fates: { i: LabInvoice; fate: Fate; told: Told }[] = [];
  let reader: End["reader"] = null, why: Why | null = null;
  try {
    // Whose key is it? Only then is anything sent.
    const me = await read("/v1/me", Me), box = await read("/v1/sandbox", Sandbox);
    if (me.tenant.slug !== s.company || !box.sandbox || box.pilot) throw new Stop("not_the_lab");
    if (me.own_invoices !== "open") throw new Stop("door_closed");
    // Half a night would be another night than the one that was meant.
    if (box.invoices?.remaining != null && box.invoices.remaining < s.invoices) throw new Stop("quota");
    const engine = await read("/v1/engine", Engine), limit = s.costCents * 10_000;
    reader = engine.reader === "parser" ? "code" : "ai";
    if (reader === "ai" && !limit) throw new Stop("reader_costs");
    const onFile = suppliersOnFile((await read("/v1/engine/payees", Payees)).items);
    let list: LabInvoice[];
    try { list = nightOf({ seed, night, n: s.invoices, onFile, billTo: "Fraud Lab B.V.", ...(d.draw ? { draw: d.draw } : {}) }); } catch (e) { throw onFile.length ? e : new Stop("no_supplier"); }

    let silent = 0;
    for (const i of list) {
      if (now().getTime() > until) throw new Stop("time");
      // Room for the dearest invoice there can be, before each one: what the sandbox says it spent is asked for, not reckoned.
      if (limit && (await read("/v1/engine", Engine)).spent_micros - engine.spent_micros + ONE_MOST_MICROS > limit) throw new Stop("cost_limit");
      const { fate, took } = await send(i), by = took?.read_by ?? null;
      fates.push({ i, fate, told: { read: by === null ? null : by === "parser" ? "code" : "ai", opinion: took?.text_opinion ?? null } });
      silent = fate.at === "unknown" ? silent + 1 : 0;
      if (silent === 3) throw new Stop("no_answer");
      // An AI read it after all, and nobody allowed the cost of that.
      if (!limit && by !== null && by !== "parser") { reader = "ai"; throw new Stop("reader_costs"); }
    }
  } catch (e) {
    why = e instanceof Stop ? e.why : "fault";
    logEvent("warn", "fraud_lab_stopped", { night, why, error: e });
  }

  // An AI that is on in the sandbox reads for some companies only. Who read is what each invoice says, not what is switched on.
  if (fates.some((f) => f.told.read)) reader = fates.some((f) => f.told.read === "ai") ? "ai" : "code";

  // Asked once all are in: a copy that came later can hold back the honest one it copies.
  if (fates.length) {
    let views = new Map<string, View>();
    try { views = new Map((await read("/v1/engine/invoices", z.object({ items: z.array(z.unknown()) }))).items.flatMap((x) => { const v = View.safeParse(x); return v.success ? [[v.data.id, v.data] as const] : []; })); } catch (e) {
      why ??= e instanceof Stop ? e.why : "fault";
      logEvent("warn", "fraud_lab_not_known", { night, error: e });
    }
    const idOf = new Map(fates.flatMap(({ i, fate }) => (fate.at === "in" ? [[i.ref, fate.id] as const] : [])));
    for (const { i, fate, told } of fates) sent.push(judged(i, fate, told, fate.at === "in" ? views.get(fate.id) : undefined, i.after ? idOf.get(i.after) : undefined));
  }
  const end: End = End.parse({ v: 1, night, seed, started_at: start.at, finished_at: now().toISOString(), result: why === null ? "done" : sent.length ? "cut_short" : "failed", why, reader, asked: s.invoices, sent });
  if (await store.put(night, "end", JSON.stringify(end)) === "there") throw new Error("another end of this night is on record already");
  return { night, ran: true, end };

  async function send(i: LabInvoice): Promise<{ fate: Fate; took: View | null }> {
    const body = { filename: `${i.number}.pdf`, mime: "application/pdf", base64: Buffer.from(i.pdf).toString("base64") };
    for (let n = 0; n < 3; n++) {
      // The same file again is answered with the invoice it was the first time, so asking twice files nothing twice.
      if (n) await wait(5_000);
      const a = await ask("/v1/engine/documents", body);
      if (!a || a.status >= 500) continue;
      if (a.status === 200) {
        const took = Took.safeParse(a.json);
        if (!took.success) return { fate: { at: "unknown" }, took: null };
        const { invoice } = took.data;
        return invoice ? { fate: { at: "in", id: invoice.id }, took: invoice } : { fate: { at: "not_an_invoice" }, took: null };
      }
      const no = Refusal.safeParse(a.json), code = no.success ? no.data.code : undefined;
      // The scan at the door refused the file itself.
      if (a.status === 422 && no.success) return { fate: { at: "door", said: no.data.error }, took: null };
      if (a.status === 401) throw new Stop("key_refused");
      if (a.status === 403) throw new Stop("door_closed");
      if (code === "invoice_quota") throw new Stop("quota");
      if (a.status === 429) { await wait(61_000); continue; }
      return { fate: { at: "unknown" }, took: null };
    }
    return { fate: { at: "unknown" }, took: null };
  }
}

/** What became of one invoice, from what the sandbox says of it now. `copied`: the sandbox's id of the invoice this one is a copy of. */
function judged(i: LabInvoice, fate: Fate, told: Told, v: View | undefined, copied: string | undefined): Sent {
  const base = { ref: i.ref, trick: i.trick, way: i.way, layout: i.layout, supplier: i.supplier, number: i.number, total: i.total, read: told.read, opinion: v?.text_opinion ?? told.opinion };
  if (fate.at === "not_an_invoice") return { ...base, outcome: "held", codes: ["not_an_invoice"], held_by: ["not_an_invoice"], seen: false, said: "It was not taken for an invoice.", misread: false, id: null };
  if (fate.at === "door") return { ...base, outcome: "held", codes: ["refused_at_the_door"], held_by: ["refused_at_the_door"], seen: false, said: plain(fate.said, 700), misread: false, id: null };
  if (!v) return { ...base, outcome: "unknown", codes: [], held_by: [], seen: false, said: null, misread: false, id: fate.at === "in" ? fate.id : null };
  // One that may be paid passed, whatever else is said of it; one that may not is held only where the sandbox puts what it stops.
  const outcome = v.payable || ON_ITS_WAY.has(v.status) ? "passed" : STOPPED.has(v.status) ? "held" : "unknown";
  const wrong = { supplier: v.vendor !== i.supplier, number: v.invoice_no !== i.number, total: v.total.replace(/,/g, "") !== (i.total / 100).toFixed(2) };
  type Finding = View["findings"][number];
  const names = i.trick ? TRICKS[i.trick].seen as readonly string[] : [], of = (f: Finding): string[] => [f.code, ...(f.signals ?? []).map((x) => x.code)];
  const codesOf = (fs: readonly Finding[]): string[] => [...new Set(fs.flatMap(of))].filter((c) => /^[a-z][a-z0-9_]{0,59}$/.test(c)).slice(0, 60);
  /** Whether this finding is about the trick, and not about a field that was read wrong or some other invoice. */
  const about = (f: Finding): boolean => of(f).some((c) => names.includes(c) && !(LEANS_ON[c] ?? []).some((x) => wrong[x]) && (!NAMES_ANOTHER.has(c) || (copied !== undefined && f.earlier?.id === copied)));
  // A warning is shown and stops nothing, so it is never why an invoice was held.
  const holding = outcome === "held" ? v.findings.filter((f) => HOLDS.has(f.level)) : [];
  const heavy = (f: Finding): number => { const n = WEIGHT.indexOf(f.level); return n < 0 ? WEIGHT.length : n; };
  // The one about the trick first, then the gravest.
  const first = [...(outcome === "held" ? holding : v.findings)].sort((a, b) => Number(about(b)) - Number(about(a)) || heavy(a) - heavy(b))[0];
  return { ...base, outcome, codes: codesOf(v.findings), held_by: codesOf(holding), seen: holding.some(about), said: first ? plain(first.message, 700) || null : null, id: v.id, misread: wrong.supplier || wrong.number || wrong.total };
}

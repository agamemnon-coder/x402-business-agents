// The orders in which a wrong invoice and its corrected one can come, be asked about, be let go and be paid, each walked over the real
// engine down to `payments`, with one rule held after every step (../question-orders.test.ts, ../question-orders-first.test.ts).
import { expect } from "vitest";
import { company, lined, settle, status, told, transfers, type Company, type Listed, type Row } from "./questionCompany.js";

export type Step = "ask" | "comes" | "let go" | "paid" | "closed" | "night";
/** Every order of these steps that can happen: asked only while it is held, paid only after it was let go, closed only after it was asked. */
export function orders(): Step[][] {
  const out: Step[][] = [], can = (s: Step[], x: Step) => !s.includes(x) && (x !== "ask" || !s.includes("let go")) && (x !== "let go" || s.includes("ask")) && (x !== "paid" || s.includes("let go")) && (!["closed", "night"].includes(x) || s.includes("ask") && !s.includes("closed") && !s.includes("night"));
  const go = (s: Step[]): void => { if (s.includes("comes") && s.includes("let go")) out.push(s); for (const x of ["ask", "comes", "let go", "paid", "closed", "night"] as const) if (can(s, x)) go([...s, x]); };
  go([]); return out;
}
export const HOW = [
  { how: "another number", no: "NK-77-B", total: "595.00", vendor: "Bergtex Textil GmbH" },
  { how: "another number, the name in another spelling", no: "NK-78-B", total: "595.00", vendor: "BERGTEX TEXTIL G.m.b.H." },
  { how: "another number and amount, the name without its legal form", no: "2026-0412", total: "571.20", vendor: "Bergtex Textil" },
  // The engine knows this one as the very same bill, and nobody can let it go: only one of the two is ever paid.
  { how: "the same number", no: "NK-401", total: "595.00", vendor: "Bergtex Textil GmbH" },
] as const;
const PAYS = ["ready", "waiting_cfo", "bank_file", "paid", "paid_elsewhere"];
interface Seen { warnings: string[]; other_language?: { warnings: string[] }; batch_card?: { lines: { id: string; warnings: string[] }[] } }

/** Whether the rule holds as things stand now. */
async function read(x: Company, a: string, b: string, what: string): Promise<Listed[]> {
  const items = await x.list(), of = (id: string) => items.find((i) => i.id === id)!, pd = await x.payday() as unknown as { now: Row[]; later: Row[]; maybe: Row[] };
  if (![a, b].every((id) => PAYS.includes(of(id).status))) return [];
  const open = [a, b].filter((id) => ["ready", "waiting_cfo"].includes(of(id).status));
  for (const id of open) {
    const other = id === a ? b : a, say = `${what}: ${id} ${of(id).status}, ${other} ${of(other).status}`;
    expect(of(id).double, say).toMatchObject({ id: other, other_bill: false }); for (const l of ["en", "nl"] as const) expect(of(id).double!.says[l], say).toContain(id === a ? b : a);
    expect((await x.get<Listed>(`/v1/invoices/${id}`)).double, say).toEqual(of(id).double);
    if (of(id).status !== "ready") continue;
    const row = [...pd.now, ...pd.later].find((r) => r.id === id)!; expect(row, say).toMatchObject({ tick: false, note: of(id).double!.says });
  }
  return open.map(of);
}

/** One order. `first`: the corrected one was there before the wrong one, as it was sent first or taken from the mail first; `settled`: and was paid before anybody asked. */
export async function walk(o: readonly Step[], h: (typeof HOW)[number], first: { settled: boolean } | null = null): Promise<void> {
  const x = await company("2026-12-14T09:00:00Z"), copy = h.no === "NK-401", corrected = async () => { const id = await x.bill("", "", "", { text: lined(h.no, h.total, h.total, h.vendor) }); expect(await status(x, id)).toBe(copy ? "blocked" : "ready"); return id; };
  let right = first ? await corrected() : ""; if (first) x.w.later(7); const old = await x.bill("", "", "", { text: lined("NK-401", "595.00", "630.00") });
  const pay = async (id: string) => { const p = (await x.batch([id])).json.proposal as { id: string }; expect((await x.sign(p.id)).json.status).toBe("approved"); await settle(x); expect(await status(x, id)).toBe("paid"); };
  if (first?.settled) await pay(right);
  for (const [n, step] of o.entries()) {
    x.w.later(7); const what = `${o.slice(0, n + 1).join(", ")}`;
    if (step === "ask") expect((await x.ask(old)).status, what).toBe(200);
    if (step === "comes") right = await corrected();
    if (step === "let go") {
      // What an owner reads before their passkey lets it go names the corrected one, whenever that came.
      if (right) for (const w of Object.values((await told(x, old)).says)) expect(w, what).toContain(right);
      await x.carryOn(old); expect(await status(x, old), what).toBe("ready");
    }
    if (step === "paid") { if (right) await read(x, old, right, what); await pay(old); }
    if (step === "closed") expect((await x.c.req("POST", `/v1/invoices/${old}/question`, { key: x.keys["owner"]!, body: { act: "close" } })).status, what).toBe(200);
    if (step === "night") await x.night();
    if (right) await read(x, old, right, what);
  }
  // What is ready goes into one batch; where the CFO signs, each line that may be the other one says so, in both languages.
  if (copy) { if (!o.includes("paid")) await pay(old); expect((await x.batch([right])).status).toBe(409); expect((await transfers(x)).map((t) => t.invoice_id)).toEqual([old]); return; }
  const open = await read(x, old, right, "at the end"), ready = open.map((i) => i.id);
  if (first?.settled && o.includes("paid")) { expect(ready).toEqual([]); expect((await transfers(x)).map((t) => t.invoice_id).sort()).toEqual([old, right].sort()); return; }
  expect(ready.length).toBeGreaterThan(0);
  const f = await x.batch(ready); expect(f.status, JSON.stringify(f.json)).toBe(201); const id = (f.json.proposal as { id: string }).id;
  for (const p of [f.json.proposal as unknown as Seen, (await x.get<{ proposal: Seen }>(`/v1/engine/proposals/${id}`)).proposal]) {
    const lines = p.batch_card ? p.batch_card.lines.map((l) => l.warnings.join(" ")) : [p.warnings.join(" ")]; expect(lines).toHaveLength(ready.length);
    const both = ready.length === 2 ? [/is in this batch too/, /zit ook in deze batch/] : [/is paid/, /is betaald/];
    for (const i of open) { const other = i.id === old ? right : old; for (const re of both) expect([...p.warnings, ...p.other_language!.warnings].some((w) => re.test(w) && w.includes(i.id === old ? right : old)), JSON.stringify(p.warnings)).toBe(true); expect(lines.some((l) => l.includes(other)), JSON.stringify(lines)).toBe(true); }
  }
  await read(x, old, right, "waits for a signature");
  // Whoever read all that and signs, pays: the rule is that nobody does it unknowing. Never more than once each.
  expect((await x.sign(id)).json.status).toBe("approved"); await settle(x);
  expect((await transfers(x)).map((t) => t.invoice_id).sort()).toEqual([old, right].sort());
}

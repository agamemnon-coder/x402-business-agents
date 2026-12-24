// A supplier's early-payment offer when things happen at once, late or half (cloud/src/a2a/offers.ts): two people accepting,
// an answer that was lost, an invoice corrected since, a key revoked since, twenty offers in one moment. What the card and
// the supplier are told is what the books say.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OFFERS_PER_INVOICE, offerRoutes, offerSkill } from "../cloud/src/a2a/offers.js";
import { statementOfAccount } from "../cloud/src/a2a/statement.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { vatRegime } from "../src/ap/coderCore.js";
import type { ApInvoiceRow } from "../src/ap/store.js";
import { earlyPlan } from "../src/engine/earlyPayment.js";
import { invoiceText } from "../src/sandbox/generator.js";
import { a2aNext, nextKit, type NextCtx } from "./support/a2aNext.js";
import { rpcOver, supplierKey, type RpcAsk } from "./support/a2aSupplier.js";
import { addPerson, signIn, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const BERGTEX = { name: "Bergtex Textil GmbH", iban: "DE89370400440532013000", bic: "COBADEFFXXX", street: "Textilweg 4", city: "72760 Reutlingen", language: "en" };
interface Card { id: string; state: string; invoice_no: string; proposal_id: string; code: string; can_accept: boolean; not_now: string; items: Card[] }
type Said = { offer_id: string; state: string; error?: { code: number; message: string } };
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
let c: TestCloud, A: TestTenant, berg: string, cfo: string, cfoPasskey: TestPerson["passkey"], ask: RpcAsk, go: ReturnType<typeof a2aNext>, n = 0;
const send = async (data: Record<string, unknown>) => (await ask("1.0", berg, "SendMessage", { message: { messageId: `r-${++n}`, role: "ROLE_USER", parts: [{ data }] } })).json;
const file = async (no: string, price: string): Promise<string> => ((await send({ skill: "invoice_submit", invoice: { supplier: BERGTEX, invoice_no: no, issue_date: day(-3), due_date: day(27), lines: [{ description: "Linen fabric", quantity: 1, unit_price: price }], vat_case: "intra_eu" } })).result!.task as { id: string }).id;
const offer = async (task_id: string, percent = "2", pay_by = day(5)): Promise<Said> => { const r = await send({ skill: "early_payment_offer", task_id, discount_percent: percent, pay_by }); return r.error ? { offer_id: "", state: "", error: r.error } : (r.result!.message as { parts: { data: Said }[] }).parts[0]!.data; };
const call = async (method: string, path: string, key: string, body?: unknown) => { const r = await go(`https://cloud.test${path}`, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: r.status, json: await r.json() as Card }; };
const accept = (o: Said, amount_cents: number, key = cfo) => call("POST", `/v1/a2a/offers/${o.offer_id}/accept`, key, { amount_cents });
const cards = async (key = cfo) => (await call("GET", "/v1/a2a/offers", key)).json.items;
const live = async (no: string) => (await c.env.engine!(A.id).invoices()).filter((v) => v.invoice_no.startsWith(no) && v.status !== "rejected").map((v) => v.total);
const stateOf = async (o: Said) => String((await c.env.sql.all<{ state: string }>("SELECT state FROM a2a_offers WHERE tenant_id = ? AND id = ?", [A.id, o.offer_id]))[0]!.state);
/** The engine with one method of the test's own while `fn` runs. */
async function withEngine<T>(m: Partial<EngineApi>, fn: (real: EngineApi) => Promise<T>): Promise<T> {
  const real = c.env.engine!;
  c.env.engine = (t) => new Proxy(real(t), { get: (e, k) => m[k as keyof EngineApi] ?? e[k as keyof EngineApi] });
  try { return await fn(real(A.id)); } finally { c.env.engine = real; }
}
const lost = { propose: async () => { throw new Error("the answer was lost"); } } as unknown as Partial<EngineApi>;
const failed = { earlyPaymentAgreed: async () => ({ ok: false as const, reason: "not now" }) } as Partial<EngineApi>;

beforeAll(async () => {
  c = testCloud({ engine: true });
  c.clock.now = new Date();
  go = a2aNext(c, { parts: { skills: { early_payment_offer: offerSkill, statement_of_account: statementOfAccount } }, extra: offerRoutes<NextCtx>(nextKit) });
  ask = rpcOver(go);
  A = await c.tenant("a2a-race-a", { pilot: true });
  berg = await supplierKey(c, A, BERGTEX.name);
  ({ session: cfo, passkey: cfoPasskey } = await addPerson(c, "a2a-race-a", A.session, "cfo"));
}, 120_000);
afterAll(() => c.close());
// The day's cap on offers counts a race's offers by how they fell: each test starts from none.
beforeEach(async () => { await c.env.sql.run("DELETE FROM rate_hits", []); });
beforeEach(() => { c.clock.now = new Date(c.clock.now.getTime() + 61_000); });

describe("accepting", { timeout: 60_000 }, () => {
  it("one accepted before its last day passed is finished after it, for the amount that was accepted and no other; its card still offers that", async () => {
    const o = await offer(await file("RACE-1", "1600.00"), "2", day(3)), t0 = c.clock.now;
    await withEngine(lost, () => expect(accept(o, 156_800)).rejects.toThrow());
    c.clock.now = new Date(t0.getTime() + 5 * 86_400_000);
    const later = await signIn(c, "a2a-race-a", cfoPasskey);
    const card = (await cards(later)).find((x) => x.id === o.offer_id), other = await accept(o, 156_700, later), r = await accept(o, 156_800, later);
    c.clock.now = t0;
    expect(card).toMatchObject({ state: "accepting", can_accept: true, amount_cents: 156_800 });
    expect([other.status, other.json.code]).toEqual([409, "amount_changed"]);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.proposal_id).toMatch(/^P-/);
    expect(await live("RACE-1")).toEqual(["1568.00"]);
  });
  it("by two at once, one of them failing: nobody can decline what the other is taking, and what is said is what was filed", async () => {
    for (const failsFirst of [true, false]) {
      const no = failsFirst ? "RACE-2" : "RACE-3", o = await offer(await file(no, failsFirst ? "1200.00" : "1300.00"));
      let calls = 0, both!: () => void, end!: () => void;
      const two = new Promise<void>((r) => { both = r; }), gate = new Promise<void>((r) => { end = r; });
      await withEngine({}, async (real) => {
        const agreed = (async (...a: Parameters<EngineApi["earlyPaymentAgreed"]>) => {
          const nth = ++calls;
          if (nth === 2) both(); else await two;
          if ((nth === 1) === failsFirst) return { ok: false as const, reason: "not now" };
          await gate;
          return real.earlyPaymentAgreed(...a);
        }) as EngineApi["earlyPaymentAgreed"];
        await withEngine({ earlyPaymentAgreed: agreed }, async () => {
          const cents = failsFirst ? 117_600 : 127_400, a = accept(o, cents);
          await expect.poll(() => calls).toBe(1);
          const b = accept(o, cents);
          await Promise.race([a, b]);
          const declined = await call("POST", `/v1/a2a/offers/${o.offer_id}/decline`, cfo, {});
          end();
          await Promise.all([a, b]);
          expect(declined.status, no).toBe(409);
        });
      });
      expect(await stateOf(o), no).toBe("accepted");
      expect((await live(no)).length).toBe(1);
    }
  });
  it("one the engine refuses is open again, also when an accept before it was cut off", async () => {
    const o = await offer(await file("RACE-4", "1450.00"));
    await withEngine(failed, async () => { expect((await accept(o, 142_100)).status).toBe(409); });
    expect(await stateOf(o)).toBe("open");
    await withEngine({ earlyPaymentAgreed: async () => { throw new Error("cut off"); } } as unknown as Partial<EngineApi>, () => expect(accept(o, 142_100)).rejects.toThrow());
    expect(await stateOf(o)).toBe("accepting");
    c.clock.now = new Date(c.clock.now.getTime() + 11 * 60_000);
    await withEngine(failed, async () => { expect((await accept(o, 142_100)).status).toBe(409); });
    expect(await stateOf(o)).toBe("open");
    expect(await live("RACE-4")).toEqual(["1450.00"]);
  });
  it("one whose agreed invoice was taken back is over: the company's card says so, the supplier's says not accepted and not why, and a new offer is taken", async () => {
    const id = await file("RACE-9", "1500.00"), o = await offer(id);
    const back = { earlyPaymentAgreed: async () => ({ ok: false as const, reason: "the agreed invoice was held", taken_back: true as const }) } as Partial<EngineApi>;
    await withEngine(back, async () => { expect((await accept(o, 147_000)).json).toMatchObject({ code: "not_taken" }); });
    const card = (await cards()).find((x) => x.id === o.offer_id)!;
    expect(card).toMatchObject({ state: "declined", can_accept: false, not_now: expect.stringMatching(/taken back/) as string });
    expect((await accept(o, 147_000)).status).toBe(409);
    const same = await ask("1.0", berg, "SendMessage", { message: { messageId: `r-${n}`, role: "ROLE_USER", parts: [{ data: { skill: "early_payment_offer", task_id: id, discount_percent: "2", pay_by: day(5) } }] } });
    expect(JSON.stringify(same.json)).toMatch(/"state":"not_accepted"/);
    expect(JSON.stringify(same.json)).not.toMatch(/taken back|held/);
    const next = await offer(id, "3");
    expect(next.error).toBeUndefined();
    expect((await accept(next, 145_500)).status).toBe(200);
    expect(await live("RACE-9")).toEqual(["1455.00"]);
  });
  it("one on an invoice whose amount changed since the offer is refused, and the card says so", async () => {
    const o = await offer(await file("RACE-5", "1750.00"));
    await c.env.sql.run("UPDATE a2a_offers SET original_cents = 100000 WHERE tenant_id = ? AND id = ?", [A.id, o.offer_id]);
    expect((await cards()).find((x) => x.id === o.offer_id)).toMatchObject({ can_accept: false, not_now: expect.stringMatching(/amount changed/) as string });
    expect((await accept(o, 171_500)).status).toBe(409);
    expect(await live("RACE-5")).toEqual(["1750.00"]);
  });
});

describe("offers", { timeout: 60_000 }, () => {
  it("sent all at once over a database that takes its time: no more than the cap, and the answer to one too many never tells that a person is accepting", async () => {
    const id = await file("RACE-6", "1900.00"), real = c.env.sql;
    c.env.sql = new Proxy(real, { get: (x, k) => { const f = Reflect.get(x, k) as unknown; return typeof f === "function" ? async (...a: unknown[]) => { await new Promise((r) => setTimeout(r, 2 + Math.random() * 6)); return (f as (...b: unknown[]) => unknown).apply(x, a); } : f; } });
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => offer(id, String(i + 1)))).finally(() => { c.env.sql = real; });
    const kept = Number((await real.all<{ n: number }>("SELECT COUNT(*) AS n FROM a2a_offers WHERE tenant_id = ? AND task_id = ?", [A.id, id]))[0]!.n);
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThanOrEqual(OFFERS_PER_INVOICE);
    expect(all.filter((x) => !x.error).length).toBe(kept);
    const other = await file("RACE-7", "2100.00"), o = await offer(other);
    let during: Said | null = null;
    await withEngine({ earlyPaymentAgreed: async () => { during = await offer(other, "3"); return { ok: false as const, reason: "not now" }; } } as Partial<EngineApi>, () => accept(o, 205_800));
    for (let i = 0; i < 5; i++) await offer(id, "4");
    expect(during!.error).toEqual((await offer(id, "5")).error);
  });
  it("replaced by later ones push no other offer off the company's list", async () => {
    const open = (await cards()).filter((x) => x.state === "open").map((x) => x.id);
    expect(open.length).toBeGreaterThan(0);
    const row = (await c.env.sql.all<Record<string, unknown>>("SELECT * FROM a2a_offers WHERE tenant_id = ? AND id = ?", [A.id, open[0]!]))[0]!;
    for (let i = 0; i < 60; i++) {
      const x: Record<string, unknown> = { ...row, id: `off_${String(i).padStart(32, "0")}`, message_id: `x-${i}`, invoice_id: `AP-9${i}`, state: i % 2 ? "replaced" : "declined", made_at: new Date(Date.now() + 86_400_000 + i).toISOString() };
      await c.env.sql.run(`INSERT INTO a2a_offers (${Object.keys(x).join(", ")}) VALUES (${Object.keys(x).map(() => "?").join(", ")})`, Object.values(x) as string[]);
    }
    expect((await cards()).map((x) => x.id)).toEqual(expect.arrayContaining(open));
  });
  it("one card the engine cannot work out does not take the others away", async () => {
    const real = c.env.engine!, all = (await cards()).filter((x) => x.state === "open");
    expect(all.length).toBeGreaterThan(1);
    let first = true;
    c.env.engine = (t) => new Proxy(real(t), { get: (e, m) => (m === "earlyPayment" ? async (...a: Parameters<EngineApi["earlyPayment"]>) => { if (first) { first = false; throw new Error("the bank does not answer"); } return e.earlyPayment(...a); } : e[m as keyof EngineApi]) });
    const r = await call("GET", "/v1/a2a/offers", cfo);
    c.env.engine = real;
    expect(r.status).toBe(200);
    expect(r.json.items.filter((x) => x.state === "open").length).toBe(all.length);
    expect(JSON.stringify(r.json)).not.toMatch(/does not answer/);
  });
  it("are twenty a day for one supplier's key: the next one is refused and is no card", async () => {
    const task = await file("RACE-10", "1200.00");
    expect((await offer(task)).error).toBeUndefined();
    await c.env.sql.run("UPDATE rate_hits SET count = 19 WHERE bucket LIKE 'a2a-offer:%'", []);
    expect((await offer(task, "2.10")).error).toBeUndefined();
    expect((await offer(task, "2.20")).error?.message).toBe("at most 20 offers a day");
    expect((await cards()).filter((x) => x.invoice_no === "RACE-10")).toMatchObject([{ discount_percent: "2.10" }]);
  });
  it("made with a key that was revoked since are not taken, and the card says so", async () => {
    const o = await offer(await file("RACE-8", "2300.00"));
    expect(o.error).toBeUndefined();
    await c.env.sql.run("UPDATE api_keys SET revoked_at = ? WHERE tenant_id = ? AND name LIKE '%Bergtex%'", [c.clock.now.toISOString(), A.id]);
    expect((await cards()).find((x) => x.id === o.offer_id)).toMatchObject({ can_accept: false, not_now: expect.stringMatching(/key/) as string });
    expect((await accept(o, 225_400)).status).toBe(409);
    expect(await live("RACE-8")).toEqual(["2300.00"]);
  });
});

describe("the agreed invoice's VAT", () => {
  const row = { id: "AP-1", doc_kind: "invoice", vendor: "Schoonhuis Facilitair B.V.", invoice_no: "RC-1", issue_date: "2026-12-01", due_date: "2026-12-31", currency: "EUR", subtotal: "1000.00", tax: "0.00", total: "1000.00", reading: { iban: "NL91ABNA0417164300", bic: "", vat_id: "NL862349510B01" } } as unknown as ApInvoiceRow;
  const plan = (text: string) => earlyPlan(row, { offer_id: "off_1", percent_bps: 200, pay_by: "2026-12-28" }, "2026-12-24", text);
  const regime = (text: string) => vatRegime({ supplierVatId: "NL862349510B01", supplierCountry: "NL", companyCountry: "NL", tax: "0.00", text }).reverse_charge;
  it("is reverse-charged when the original says so, and claims nothing when it does not", () => {
    for (const words of ["Schoonmaak\nBTW verlegd naar de afnemer.", "Schoonmaak\nBTW 0%"]) {
      const p = plan(words);
      if (!p.ok) throw new Error(p.reason);
      expect(regime(invoiceText(p.plan.doc, "Company"))).toBe(regime(words));
    }
    expect(regime("Schoonmaak\nBTW verlegd naar de afnemer.")).toBe("nl");
  });
  it("without VAT and with no text to read why: no agreed invoice", () => { expect(plan(" ").ok).toBe(false); });
});

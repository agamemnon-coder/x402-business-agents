// The discount a supplier prints for paying early, in the portal (24 Dec 2026): a line to read on the invoice and on Home,
// never on a held bill, and never a change to what is paid. The parsing itself: test/printed-discount.test.ts. No network.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

// Several bills are filed in one test: on a busy machine that takes longer than the usual five seconds.
vi.setConfig({ testTimeout: 90_000 });
const OFFER = "Bij betaling binnen 14 dagen mag u 2% korting aftrekken.";
const ON_FILE = "DE89 3704 0044 0532 0130 00"; // the published test IBAN of the supplier on file
const DAY = 86_400_000;
interface Disc { line: string; until: string; pay: string; keep: string; kind: string; check_first: boolean; purser_pays_all: boolean }
interface Inv { id: string; status: string; total: string; payable: boolean; proposal: unknown; printed_discount?: Disc; findings: { code: string; level: string }[] }

let c: TestCloud, S: TestTenant, O: TestTenant, P: TestTenant;
const day = (n: number) => new Date(c.clock.now.getTime() + n * DAY).toISOString().slice(0, 10);
const bill = (no: string, o: { iban?: string; vendor?: string; offer?: string; issued?: number; due?: number; net?: number; above?: string } = {}) => [
  o.vendor ?? "Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", `INVOICE ${no}`, `Invoice date: ${day(o.issued ?? -1)}`, `Due date: ${day(o.due ?? 29)}`,
  ...(o.above ? [o.above] : []), ...((n) => [`Subtotal EUR ${n}.00`, `VAT 19% EUR ${(n * 0.19).toFixed(2)}`, `Total due EUR ${(n * 1.19).toFixed(2)}`])(o.net ?? 1000), ...(o.offer === "" ? [] : [o.offer ?? OFFER]), `IBAN: ${o.iban ?? ON_FILE}`, "BIC: COBADEFFXXX", `Payment reference: ${no}`,
].join("\n");
async function file(t: TestTenant, text: string): Promise<Inv> {
  const r = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "bill.pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.invoice as Inv;
}
const listed = async (t: TestTenant, id: string) => ((await c.req("GET", "/v1/engine/invoices", { key: t.session })).json.items as Inv[]).find((x) => x.id === id)!;
const home = async (t: TestTenant) => ((await c.req("GET", "/v1/engine", { key: t.session })).json.discounts ?? []) as { id: string; keep: string; until: string; vendor: string }[];

// The engine reads the machine's own clock (only the cloud's is the test's): both stand on the same day here.
const AT = new Date("2026-11-08T12:00:00Z");
beforeAll(async () => { vi.useFakeTimers({ now: AT, toFake: ["Date"] }); c = testCloud({ engine: true }); S = await c.tenant("disc-co", { pilot: true }); O = await c.tenant("disc-other"); P = await c.tenant("disc-plain"); }, 120_000);
afterAll(async () => { vi.useRealTimers(); await c.close(); });

describe("never shown", () => {
  it("on a bill the checks hold: changed bank details with a discount for paying fast is how a thief writes", async () => {
    const inv = await file(O, bill("BTX-2026-701", { iban: "NL91 ABNA 0417 1643 00" }));
    expect(["needs_review", "blocked"]).toContain(inv.status);
    expect(inv.printed_discount).toBeUndefined();
    expect(await home(O)).toEqual([]);
  });
  it("on a duplicate, on a bill without an offer, and once its last day has passed", async () => {
    const first = await file(O, bill("BTX-2026-702"));
    expect(first.printed_discount, JSON.stringify(first.findings)).toBeDefined();
    const again = await file(O, bill("BTX-2026-702", { due: 28 }));
    expect(again.findings.map((f) => f.code).join()).toContain("duplicate");
    expect(again.printed_discount).toBeUndefined();
    // These two nothing holds: each other amount, so that no check stands in the way of the reason tested.
    for (const inv of [await file(O, bill("BTX-2026-703", { offer: "", net: 300 })), await file(O, bill("BTX-2026-704", { issued: -20, net: 400 }))]) {
      expect(inv.status, JSON.stringify(inv.findings)).toBe("ready");
      expect(inv.printed_discount).toBeUndefined();
    }
  });
  it("on a payable bill whose next line says it was taken off already, or does not hold", async () => {
    for (const [i, beside] of ["Reeds in mindering gebracht.", "Geldt niet voor deze factuur."].entries()) {
      const inv = await file(O, bill(`BTX-2026-72${i}`, { offer: `${OFFER}\n${beside}`, net: 830 + 110 * i }));
      expect([beside, inv.status, inv.printed_discount], JSON.stringify(inv.findings)).toEqual([beside, "ready", undefined]);
    }
  });
  it("on a payable bill that took the discount off already, as its own line in the totals or right under the offer", async () => {
    const twice = [{ above: "Goods EUR 377.55\nEarly payment discount 2% EUR -7.55", offer: "2/10 net 30", net: 370 }, { above: "Goederen EUR 448.98\nBetalingskorting 2% EUR -8.98", net: 440 }, { offer: "2/10 net 30\nDiscount taken: EUR 8.00", net: 510 }, { offer: `${OFFER}\nDe korting zit in het totaal.`, net: 580 }, { offer: "2/10 net 30\nYour order 4411\nOnly in USDC.", net: 650 }];
    for (const [i, o] of twice.entries()) {
      const inv = await file(P, bill(`BTX-2026-73${i}`, o));
      expect([i, inv.status, inv.printed_discount], JSON.stringify(inv.findings)).toEqual([i, "ready", undefined]);
    }
  });
  it("the short form on a payable bill, in crypto or taken off already; the plain short form is shown", async () => {
    const [crypto, taken, plain] = [await file(O, bill("BTX-2026-705", { offer: "2/10 net 30 when paid in USDC", net: 510 })), await file(O, bill("BTX-2026-706", { offer: "Terms: 2/10 net 30, already deducted from the total", net: 620 })), await file(O, bill("BTX-2026-707", { offer: "Terms: 2/10 net 30", net: 730 }))];
    expect([crypto, taken, plain].map((x) => [x.status, !!x.printed_discount]), JSON.stringify([crypto.findings, taken.findings])).toEqual([["ready", false], ["ready", false], ["ready", true]]);
  });
});

describe("shown, and nothing else", () => {
  it("on a bill that can be paid: the supplier's own line, the amounts, and that Purser pays the full total; what is to be paid stays", async () => {
    const inv = await file(S, bill("BTX-2026-710"));
    expect(inv.status, JSON.stringify(inv.findings)).toBe("ready");
    expect(inv.printed_discount).toEqual({ line: OFFER.slice(0, -1), until: day(13), pay: "1166.20", keep: "23.80", kind: "discount", check_first: false, purser_pays_all: true });
    expect(await home(S)).toEqual([expect.objectContaining({ id: inv.id, keep: "23.80", until: day(13) })]);
    const twin = await file(P, bill("BTX-2026-710", { offer: "" }));
    // The same bill with and without the line: the same amount, state and findings.
    expect([inv.total, inv.payable, inv.findings.map((f) => f.code)]).toEqual([twin.total, twin.payable, twin.findings.map((f) => f.code)]);
    const paid = await c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: S.session, body: {} });
    expect(paid.status, JSON.stringify(paid.json)).toBeLessThan(300);
    expect(JSON.stringify(paid.json)).toContain("1190.00");
    expect((paid.json as { proposal?: unknown }).proposal ?? paid.json).not.toMatchObject({ amount: "1166.20" });
    // Another company sees nothing of it.
    expect(await home(P)).toEqual([]);
  });
  it("on a pilot firm's own bill from a new supplier: check who they are first, and Purser does not pay it", async () => {
    const inv = await file(S, bill("PB-77", { vendor: "Papierhandel Oost BV", iban: "NL02 ABNA 0123 4567 89" }));
    expect(inv.payable).toBe(false);
    expect(inv.printed_discount, JSON.stringify(inv.findings)).toMatchObject({ check_first: true, purser_pays_all: false, keep: "23.80" });
    // Home shows this bill as held, so no deadline stands there beside it.
    expect((await home(S)).map((x) => x.id)).not.toContain(inv.id);
  });
  it("stops the day after its last day", async () => {
    const inv = await file(S, bill("BTX-2026-712", { net: 200 }));
    expect(inv.printed_discount, JSON.stringify([inv.status, inv.findings])).toBeDefined();
    vi.setSystemTime(new Date(AT.getTime() + 13 * DAY));
    expect((await listed(S, inv.id)).printed_discount, "the last day itself").toBeDefined();
    vi.setSystemTime(new Date(AT.getTime() + 14 * DAY));
    expect((await listed(S, inv.id)).printed_discount).toBeUndefined();
    expect(await home(S)).toEqual([]);
    vi.setSystemTime(AT);
  });
});

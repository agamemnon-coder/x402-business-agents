// "Change booking" (src/ap/changeBooking.ts, during-pilot item 1, 22 Dec 2026). Refusals first: who may, what it can never
// touch (an amount, a payee, a status, an approval), a closed month. Then what it does: the account, the cost centre and
// the VAT code of a booked bill, with the old booking still readable, and VAT that may not be claimed back.
import { describe, expect, it } from "vitest";
import { changeBooking, bookingChanges, SPLITS, splitLine } from "../src/ap/changeBooking.js";
import { apInvoice, apInvoices, setStatus } from "../src/ap/store.js";
import { storeCorrection } from "../src/ap/correct.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { useDocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { lockMonth, verifyLedger } from "../src/ledger/core.js";
import { syncLedger } from "../src/ledger/feed.js";
import { trialBalance, vatOverview } from "../src/ledger/reports.js";
import { VAT_CODES } from "../src/ledger/vat.js";
import { pdfOf } from "./fakes/pdf.js";

const PERSON = "u_books1";
const NOW = new Date("2026-11-08T10:00:00Z");
const bill = (o: { no: string; net: string; vat: string; total: string; rate?: string; id?: string | null }) => `Bergtex Textil GmbH
Textilweg 4, 72760 Reutlingen
${o.id === null ? "" : `BTW-nummer: ${o.id ?? "NL123456789B01"}\n`}Factuur
Factuurnummer: ${o.no}
Factuurdatum: 05-11-2026
Vervaldatum: 19-11-2026
Subtotaal € ${o.net}
BTW ${o.rate ?? ""} € ${o.vat}
Totaal te betalen € ${o.total}
IBAN: DE89 3704 0044 0532 0130 00
BIC: COBADEFFXXX`;
const B21 = bill({ no: "BT-21", net: "100,00", vat: "21,00", total: "121,00", rate: "21%" });
/** 40.00 at 21% (8.40) and 60.00 at 9% (5.40): one line for the engine, at no single rate. */
const MIXED = bill({ no: "BT-22", net: "100,00", vat: "13,80", total: "113,80" });

async function engine() {
  const db = openDb(":memory:");
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const bank = standInBank(store);
  const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
  const host = new EngineHost({
    db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), now: () => NOW,
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Fix Co", lang: "en" }, vault: null, feed: null,
  });
  await host.seed();
  const upload = async (text: string) => { const inv = (await host.upload({ bytes: await pdfOf(text), filename: "a.pdf" })).invoice!; syncLedger(db, NOW); return inv.id; };
  return { db, host, bank, upload };
}
/** Everything that decides whether and what is paid: every table but the books, the audit log and the change itself. */
function money(db: DB): string {
  // A table made when it is first asked for (the stopped files, src/ap/fileQuarantine.ts) holds nothing yet: only rows count.
  const skip = /^(sqlite_|ledger_|audit_|ap_booking_changes$|doc_)/;
  const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name).filter((n) => !skip.test(n));
  return JSON.stringify(names.map((n) => [n, db.prepare(`SELECT * FROM "${n}"`).all()] as const).filter(([, rows]) => rows.length), (_k, v: unknown) => (typeof v === "bigint" ? String(v) : Buffer.isBuffer(v) ? v.toString("hex") : v));
}
const events = (db: DB, id: string, event: string) => (db.prepare("SELECT actor, payload_json FROM audit_log WHERE subject = ? AND event = ? ORDER BY seq").all(id, event) as { actor: string; payload_json: string }[]).map((r) => ({ actor: r.actor, ...(JSON.parse(r.payload_json) as Record<string, unknown>) }));
const line = (o: Partial<{ line_no: number; account: string; own_account: string | null; cost_centre: string; vat_code: string | null }> = {}) => ({ line_no: 1, account: "6100", own_account: null, cost_centre: "CC300", vat_code: "P21", ...o });
const standing = (db: DB) => db.prepare(`SELECT l.account, l.debit_cents AS d, l.credit_cents AS c, l.cost_centre AS cc, l.vat_code AS code, l.vat_cents AS vat, l.own_account AS own FROM ledger_lines l JOIN ledger_entries e ON e.entry_id = l.entry_id
  WHERE e.reverses IS NULL AND e.source_key LIKE 'ap-accrual|%' AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses = e.entry_id) ORDER BY e.entry_id, l.line_no`).all() as Record<string, string | number | null>[];

describe("what Change booking can never do", () => {
  it.each(["treasury", "checker", "payer", "system", "claude", "books"] as const)("no agent, tool or model: %s is refused, recorded, nothing changed", async (actor) => {
    const e = await engine();
    const id = await e.upload(B21), before = money(e.db), books = standing(e.db);
    expect(() => changeBooking(e.db, id, { by: "Purser", actor, reason: "x", lines: [line()] }, NOW)).toThrow(/only a person/);
    expect(money(e.db)).toBe(before);
    expect(standing(e.db)).toEqual(books);
    expect(events(e.db, id, "ap.booking_change_refused")).toHaveLength(1);
    expect(events(e.db, id, "ap.booking_refused")).toEqual([]);
    expect(events(e.db, id, "ap.booking_changed")).toEqual([]);
  });

  it("not without a name", async () => {
    const e = await engine();
    const id = await e.upload(B21);
    const r = await e.host.changeBooking({ person: "  ", invoice_id: id, reason: "x", lines: [line()] });
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/person/) as string });
  });

  it.each([
    ["net_cents", 1], ["vat_cents", 0], ["total", "1.00"], ["amount", "1.00"], ["iban", "NL00TEST0000000000"], ["vendor", "Someone else"], ["status", "paid"], ["approved", true],
  ])("a line that names %s is refused whole: an amount or a payee is never a booking", async (field, value) => {
    const e = await engine();
    const id = await e.upload(B21), before = money(e.db);
    const r = await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [{ ...line(), [field]: value }] as never });
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/only the account, the cost centre and the VAT code/) as string });
    expect(money(e.db)).toBe(before);
    expect(bookingChanges(e.db, id)).toEqual([]);
  });

  it("nothing that decides a payment changes: not the bill, its checks, a proposal, a hold or an approval", async () => {
    const e = await engine();
    const id = await e.upload(B21);
    expect((await payApInvoice(e.db, e.bank, id)).kind).toBe("proposed");
    const before = money(e.db), status = apInvoice(e.db, id)!.status;
    const r = await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "It is software", lines: [line({ account: "6150" })] });
    expect(r.ok).toBe(true);
    expect(money(e.db)).toBe(before);
    expect(apInvoice(e.db, id)!.status).toBe(status);
    expect(e.db.prepare("SELECT COUNT(*) AS n FROM approvals").get()).toEqual({ n: 0 });
  });

  it("a VAT code that is not the VAT on the bill is refused: no rate is invented", async () => {
    const e = await engine();
    const id = await e.upload(B21);
    for (const [vat_code, why] of [["P9", /9%/], ["P0", /VAT/], ["PRC_EU", /VAT/], ["S21", /purchase/], ["P19", /purchase/], ["P9+P21", /9% and 21%/], ["PF_DE19", /VAT id is from NL/]] as const) {
      const r = await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [line({ vat_code })] });
      expect(r, vat_code).toMatchObject({ ok: false, reason: expect.stringMatching(why) as string });
    }
    expect(bookingChanges(e.db, id)).toEqual([]);
  });

  it("an account outside the expense accounts is refused (the bank, what is owed, VAT)", async () => {
    const e = await engine();
    const id = await e.upload(B21);
    for (const account of ["1200", "2100", "1510", "9999"]) {
      expect(await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [line({ account })] })).toMatchObject({ ok: false, reason: expect.stringMatching(/account/) as string });
    }
  });

  it("an account or cost centre that is no code is refused (it is text for a file others open)", async () => {
    const e = await engine();
    const id = await e.upload(B21);
    for (const o of [{ own_account: "=1+1" }, { own_account: "x".repeat(30) }, { cost_centre: "a\nb" }, { cost_centre: "@cmd" }]) {
      expect((await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [line(o)] })).ok).toBe(false);
    }
  });

  it("a bill that is not in the books, or a line that is not on it, is refused", async () => {
    const e = await engine();
    const id = await e.upload(B21);
    expect(await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [line({ line_no: 7 })] })).toMatchObject({ ok: false, reason: expect.stringMatching(/line 7/) as string });
    expect(await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [line(), line()] })).toMatchObject({ ok: false, reason: expect.stringMatching(/twice/) as string });
    expect((await e.host.changeBooking({ person: PERSON, invoice_id: "AP-9999", reason: "x", lines: [line()] })).ok).toBe(false);
    setStatus(e.db, id, "rejected", "system");
    expect(await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [line()] })).toMatchObject({ ok: false, reason: expect.stringMatching(/not in the books/) as string });
  });

  it("the database keeps every change as it was made", async () => {
    const e = await engine();
    const id = await e.upload(B21);
    expect((await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [line({ account: "6150" })] })).ok).toBe(true);
    expect(() => e.db.prepare("UPDATE ap_booking_changes SET reason = 'y'").run()).toThrow(/never changed/);
    expect(() => e.db.prepare("DELETE FROM ap_booking_changes").run()).toThrow(/never changed/);
  });

  it("a closed month stays closed: its entries stand, the correction lands in the first open month", async () => {
    const e = await engine();
    const id = await e.upload(B21);
    lockMonth(e.db, "2026-11", "cfo", NOW);
    const inNov = () => JSON.stringify(e.db.prepare("SELECT e.*, l.* FROM ledger_entries e JOIN ledger_lines l ON l.entry_id = e.entry_id WHERE posting_date < '2026-12-01' ORDER BY e.entry_id, l.line_no").all());
    const nov = inNov();
    const r = await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "It is software", lines: [line({ account: "6150" })] });
    expect(r).toMatchObject({ ok: true, posts_in: "2026-12" });
    expect(inNov()).toBe(nov);
    const later = e.db.prepare("SELECT posting_date FROM ledger_entries WHERE posting_date >= '2026-12-01' AND source_key NOT LIKE 'opening|%'").all();
    expect(later).toEqual([{ posting_date: "2026-12-01" }, { posting_date: "2026-12-01" }]);
    expect(verifyLedger(e.db)).toMatchObject({ ok: true });
  });
});

describe("VAT of another country is never Dutch VAT to reclaim", () => {
  /** What stands on 1510 (Dutch VAT to reclaim), on 1515 (another country's), and in box 5b of the return. */
  const vat = (db: DB) => { const on = (a: string) => standing(db).filter((l) => l.account === a).reduce((n, l) => n + Number(l.d) - Number(l.c), 0); return { dutch: on("1510"), abroad: on("1515"), box5b: vatOverview(db, "2026Q4").input_5b_cents }; };
  const FR = bill({ no: "FR-20", net: "100,00", vat: "20,00", total: "120,00", rate: "20%", id: "FR40303265045" });
  const DE = bill({ no: "DE-19", net: "100,00", vat: "19,00", total: "119,00", rate: "19%", id: "DE123456789" });
  const BE = bill({ no: "BE-21", net: "100,00", vat: "21,00", total: "121,00", rate: "21%", id: "BE0403019261" });
  const say = (e: Awaited<ReturnType<typeof engine>>, id: string, vat_code: string, more: object = {}) => e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [{ ...line({ vat_code }), ...more }] });

  it.each([["French 20%", FR, 2000], ["German 19%", DE, 1900], ["Belgian 21%", BE, 2100]] as const)("%s is never split into Dutch rates, also when a person says it is Dutch", async (_n, text, cents) => {
    const e = await engine(), id = await e.upload(text);
    expect(vat(e.db)).toEqual({ dutch: 0, abroad: cents, box5b: 0 });
    for (const code of Object.keys(SPLITS)) for (const more of [{}, { dutch_vat: true }]) {
      expect(await say(e, id, code, more), code).toMatchObject({ ok: false, reason: expect.stringMatching(/VAT id is from (FR|DE|BE)/) as string });
    }
    expect(vat(e.db)).toEqual({ dutch: 0, abroad: cents, box5b: 0 });
    expect(bookingChanges(e.db, id)).toEqual([]);
  });

  it("Belgian 21% is Dutch 21% only when a person says that Dutch VAT was charged, and the audit log keeps that", async () => {
    const e = await engine(), id = await e.upload(BE);
    for (const more of [{}, { dutch_vat: false }]) for (const code of ["P21", "P21N"]) expect(await say(e, id, code, more)).toMatchObject({ ok: false, reason: expect.stringMatching(/VAT id is from BE: say that this bill charges Dutch VAT/) as string });
    expect(vat(e.db)).toEqual({ dutch: 0, abroad: 2100, box5b: 0 });
    expect(await say(e, id, "P21", { dutch_vat: true })).toMatchObject({ ok: true });
    expect(vat(e.db)).toEqual({ dutch: 2100, abroad: 0, box5b: 2100 });
    expect(events(e.db, id, "ap.booking_changed")).toMatchObject([{ by: PERSON, supplier_vat_country: "BE", said_dutch_vat: true }]);
    expect(apInvoice(e.db, id)!.coding!.reason).toMatch(/said that it charges Dutch VAT/);
    // Another account later is no new VAT: it is not asked twice.
    expect(await say(e, id, "P21", { account: "6150" })).toMatchObject({ ok: true });
  });

  it("with no VAT id on the bill Purser asks: no Dutch code by itself, whichever way the VAT is split", async () => {
    const e = await engine();
    const mixed = await e.upload(bill({ no: "NO-1", net: "100,00", vat: "13,80", total: "113,80", id: null }));
    expect(e.host.booking({ invoice_id: mixed })).toMatchObject({ vat_country: null, lines: [{ vat_code: null }] });
    for (const code of ["P9+P21", "P9N+P21N", "P21+P0"]) expect(await say(e, mixed, code), code).toMatchObject({ ok: false, reason: expect.stringMatching(/no VAT id was read on this bill: say that this bill charges Dutch VAT/) as string });
    expect(vat(e.db).dutch).toBe(0);
    expect(await say(e, mixed, "P9+P21", { dutch_vat: true })).toMatchObject({ ok: true });
    expect(vat(e.db)).toEqual({ dutch: 1380, abroad: 0, box5b: 1380 });
  });

  it.each([["Purser's own booking again", { from_bill: true }], ["a plain change", {}]] as const)("a bill set to VAT of another country goes back to Dutch VAT only on the person's word: %s", async (_n, how) => {
    const e = await engine(), id = await e.upload(bill({ no: "NO-2", net: "300,00", vat: "63,00", total: "363,00", id: null }));
    const back = (o: object) => e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", ...how, lines: [{ ...line(), ...o }] });
    expect(vat(e.db)).toEqual({ dutch: 6300, abroad: 0, box5b: 6300 });
    expect(await say(e, id, "PF")).toMatchObject({ ok: true });
    // No code at all is no way around it: at 21% and with no VAT id the books would take the VAT for Dutch.
    for (const o of [{}, { dutch_vat: false }, { vat_code: null }]) expect(await back(o), JSON.stringify(o)).toMatchObject({ ok: false, reason: "no VAT id was read on this bill: say that this bill charges Dutch VAT, or choose VAT of another country" });
    expect(vat(e.db)).toEqual({ dutch: 0, abroad: 6300, box5b: 0 });
    expect(bookingChanges(e.db, id)).toHaveLength(1);
    expect(await back({ dutch_vat: true })).toMatchObject({ ok: true });
    expect(vat(e.db)).toEqual({ dutch: 6300, abroad: 0, box5b: 6300 });
    expect(events(e.db, id, "ap.booking_changed").at(-1)).toMatchObject({ supplier_vat_country: null, said_dutch_vat: true });
  });

  it("a line that is not named does not go back to Dutch VAT unasked, and a booking that is Dutch now is not asked again", async () => {
    const e = await engine(), id = await e.upload(bill({ no: "NO-3", net: "200,00", vat: "30,00", total: "230,00", id: null }));
    const coded = (line_no: number, vat_code: string, vat_cents: number) => ({ line_no, description: "", account: "6100", cost_centre: "CC300", vat_code, net_cents: 10000, vat_cents });
    e.db.prepare("INSERT INTO ap_codings (invoice_id, coding_json, source, status, model, coded_at) VALUES (?, ?, 'fallback', 'coded', NULL, ?)").run(id, JSON.stringify({ status: "coded", source: "fallback", overridden_by: null, refused_because: null, review: null, reason: "", lines: [coded(1, "P21", 2100), coded(2, "P9", 900)], net_cents: 20000, vat_cents: 3000, total_cents: 23000 }), NOW.toISOString());
    const change = (lines: object[], more: object = {}) => e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", ...more, lines: lines as ReturnType<typeof line>[] });
    // Dutch now, and back to Purser's own: the same VAT, so nothing new to say.
    expect(await change([line({ account: "6150" })])).toMatchObject({ ok: true });
    expect(await change([line({ account: "6200" })], { from_bill: true })).toMatchObject({ ok: true });
    expect(await change([line({ vat_code: "PF" }), line({ line_no: 2, vat_code: "PF" })])).toMatchObject({ ok: true });
    expect(vat(e.db)).toEqual({ dutch: 0, abroad: 3000, box5b: 0 });
    expect(await change([{ ...line(), dutch_vat: true }], { from_bill: true })).toMatchObject({ ok: false, reason: "line 2 would go back to Dutch VAT: name it too, and say that this bill charges Dutch VAT" });
    expect(vat(e.db)).toEqual({ dutch: 0, abroad: 3000, box5b: 0 });
    expect(await change([{ ...line(), dutch_vat: true }, { ...line({ line_no: 2, vat_code: "P9" }), dutch_vat: true }], { from_bill: true })).toMatchObject({ ok: true });
    expect(vat(e.db)).toEqual({ dutch: 3000, abroad: 0, box5b: 3000 });
  });

  it("has a code of its own, at any rate: 1515, its own row of the overview, never 5b", async () => {
    const e = await engine(), id = await e.upload(FR);
    expect(e.host.booking({ invoice_id: id })).toMatchObject({ vat_country: "FR" });
    expect(await say(e, id, "PF")).toMatchObject({ ok: true });
    expect(standing(e.db)).toMatchObject([{ d: 10000, code: "PF", vat: 2000 }, { account: "1515", d: 2000 }, { account: "2100", c: 12000 }]);
    expect(vatOverview(e.db, "2026Q4")).toMatchObject({ input_5b_cents: 0, foreign_vat: { lines: 1, base_cents: 10000, vat_cents: 2000 } });
    // Only on a line that has VAT; and German VAT only from a German supplier, or one whose country is not known.
    const none = await e.upload(bill({ no: "FR-0", net: "50,00", vat: "0,00", total: "50,00", id: "FR40303265045" }));
    expect(await say(e, none, "PF")).toMatchObject({ ok: false, reason: expect.stringMatching(/no VAT on this line/) as string });
    const nl = await e.upload(bill({ no: "NL-19", net: "200,00", vat: "38,00", total: "238,00" }));
    expect(await say(e, nl, "PF_DE19")).toMatchObject({ ok: false, reason: expect.stringMatching(/VAT id is from NL/) as string });
  });
});

describe("a bill with a part without VAT", () => {
  const HOTEL = bill({ no: "HO-1", net: "110,00", vat: "9,00", total: "119,00" });
  it("is one rate and a part without VAT, worked out from the VAT itself; the total and the VAT stay to the cent", async () => {
    const e = await engine(), id = await e.upload(HOTEL);
    // Neither rate fits the whole line, and it is not 9% and 21% together.
    for (const vat_code of ["P9", "P21", "P9+P21", "P0"]) expect(await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [line({ vat_code })] })).toMatchObject({ ok: false });
    expect(await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "Tourist tax", lines: [line({ vat_code: "P9+P0" })] })).toMatchObject({ ok: true });
    expect(standing(e.db)).toMatchObject([{ d: 10000, code: "P9", vat: 900 }, { d: 1000, code: "P0", vat: 0 }, { account: "1510", d: 900 }, { account: "2100", c: 11900 }]);
    expect(vatOverview(e.db, "2026Q4").input_5b_cents).toBe(900);
  });

  it("also where the VAT may not be claimed back: lunch with a tip", async () => {
    const e = await engine(), id = await e.upload(HOTEL);
    expect(await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "Tip", lines: [line({ vat_code: "P9N+P0" })] })).toMatchObject({ ok: true });
    expect(standing(e.db)).toMatchObject([{ d: 10900, code: "P9N", vat: 900 }, { d: 1000, code: "P0", vat: 0 }, { account: "2100", c: 11900 }]);
  });

  it("is refused where the whole line is at that rate, or holds more VAT than the rate gives", async () => {
    const e = await engine(), whole = await e.upload(B21), more = await e.upload(MIXED);
    expect(await e.host.changeBooking({ person: PERSON, invoice_id: whole, reason: "x", lines: [line({ vat_code: "P21+P0" })] })).toMatchObject({ ok: false, reason: expect.stringMatching(/no part without VAT beside 21%/) as string });
    expect(await e.host.changeBooking({ person: PERSON, invoice_id: more, reason: "x", lines: [line({ vat_code: "P9+P0" })] })).toMatchObject({ ok: false, reason: expect.stringMatching(/no part without VAT beside 9%/) as string });
  });

  it("every split keeps the net and the VAT, or is refused", () => {
    for (const net of [1, 7, 119, 10_000, 11_000, 123_457]) for (const vat of [1, 2, 9, 210, 899, 900, 901, 1380, 2099, 2100, 2500]) for (const code of Object.keys(SPLITS)) {
      const parts = splitLine(code, net, vat);
      if (!parts) continue;
      const at = `${code} ${net} ${vat}`;
      expect(parts.reduce((n, x) => n + x.net, 0), at).toBe(net);
      expect(parts.reduce((n, x) => n + x.vat, 0), at).toBe(vat);
      for (const x of parts) { expect(x.net, at).toBeGreaterThan(0); expect(Math.abs(Math.round(x.net * VAT_CODES[x.code]!.rate / 100) - x.vat), at).toBeLessThanOrEqual(1); }
    }
  });

  it("a wrong split is undone from the bill's own line: the first choice is never final", async () => {
    const e = await engine(), id = await e.upload(MIXED);
    expect(e.host.booking({ invoice_id: id })).toMatchObject({ first: null });
    expect(await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "Both rates", lines: [line({ vat_code: "P9+P21" })] })).toMatchObject({ ok: true });
    expect(e.host.booking({ invoice_id: id })).toMatchObject({ lines: [{ line_no: 1 }, { line_no: 2 }], first: [{ line_no: 1, vat_code: null, net_cents: 10000, vat_cents: 1380 }] });
    expect(await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [line({ vat_code: "P21" })] })).toMatchObject({ ok: false });
    expect(await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "It was 21% and a deposit", from_bill: true, lines: [line({ vat_code: "P21+P0" })] })).toMatchObject({ ok: true });
    expect(standing(e.db)).toMatchObject([{ d: 6571, code: "P21", vat: 1380 }, { d: 3429, code: "P0", vat: 0 }, { account: "1510", d: 1380 }, { account: "2100", c: 11380 }]);
    expect(bookingChanges(e.db, id).map((c) => c.before.length)).toEqual([1, 2]);
    expect(verifyLedger(e.db)).toMatchObject({ ok: true });
  });
});

describe("what it does", () => {
  it("the bill moves to the firm's own account, cost centre and code; who, when and why stay with the old booking", async () => {
    const e = await engine();
    const id = await e.upload(B21);
    const r = await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "Our phone bill", lines: [line({ account: "6900", own_account: "4350", cost_centre: "AMS" })] });
    expect(r).toMatchObject({ ok: true, posts_in: "2026-11" });
    expect(standing(e.db)).toEqual([
      { account: "6900", d: 10000, c: 0, cc: "AMS", code: "P21", vat: 2100, own: "4350" },
      { account: "1510", d: 2100, c: 0, cc: null, code: null, vat: null, own: null },
      { account: "2100", d: 0, c: 12100, cc: null, code: null, vat: null, own: null },
    ]);
    expect(events(e.db, id, "ap.booking_changed")).toMatchObject([{ actor: "human", by: PERSON, reason: "Our phone bill" }]);
    const [c] = bookingChanges(e.db, id);
    expect(c).toMatchObject({ by: PERSON, reason: "Our phone bill", before: [{ account: expect.any(String) as string, vat_code: "P21", net_cents: 10000, vat_cents: 2100 }], after: [{ account: "6900", own_account: "4350", cost_centre: "AMS" }] });
    expect(verifyLedger(e.db)).toMatchObject({ ok: true });
    expect(trialBalance(e.db).filter((r) => r.currency === "EUR").reduce((n, r) => n + r.balance_cents, 0)).toBe(0);
    // The quarter counts the VAT once: the old entry is taken back on the day it stood.
    expect(vatOverview(e.db, "2026Q4").input_5b_cents).toBe(2100);
    // Again: the feed adds nothing.
    expect(syncLedger(e.db, NOW)).toMatchObject({ posted: 0, reversed: 0 });
  });

  it("a person corrects the bill's amounts afterwards: the booking made on the old amounts no longer stands, and stays readable", async () => {
    const e = await engine();
    const id = await e.upload(B21);
    expect((await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [line({ account: "6900", own_account: "4350" })] })).ok).toBe(true);
    storeCorrection(e.db, id, { by: "Clerk", actor: "human", fields: { subtotal: "111.01", tax: "9.99" } }, NOW);
    syncLedger(e.db, NOW);
    expect(apInvoice(e.db, id)!.coding).toBeUndefined();
    expect(apInvoices(e.db).find((i) => i.id === id)!.coding).toBeUndefined();
    expect(standing(e.db).filter((l) => l.own)).toEqual([]);
    expect(bookingChanges(e.db, id)).toHaveLength(1);
    expect(syncLedger(e.db, NOW)).toMatchObject({ posted: 0, reversed: 0 });
  });

  it("another supplier with the same amounts: the old supplier's account leaves the ledger too", async () => {
    const e = await engine();
    const id = await e.upload(B21), now = apInvoice(e.db, id)!;
    expect((await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [line({ account: now.gl_account, own_account: "4350", cost_centre: now.cost_centre })] })).ok).toBe(true);
    expect(standing(e.db)[0]).toMatchObject({ own: "4350" });
    storeCorrection(e.db, id, { by: "Clerk", actor: "human", fields: { vendor: "Another Textil GmbH" } }, NOW);
    setStatus(e.db, id, "ready", "system");
    syncLedger(e.db, NOW);
    expect(standing(e.db).filter((l) => l.own)).toEqual([]);
    expect(standing(e.db).length).toBeGreaterThan(0);
  });

  it("a corrected invoice number leaves the booking as the person made it", async () => {
    const e = await engine();
    const id = await e.upload(B21);
    expect((await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [line({ own_account: "4350" })] })).ok).toBe(true);
    storeCorrection(e.db, id, { by: "Clerk", actor: "human", fields: { invoice_no: "BT-2100" } }, NOW);
    expect(apInvoice(e.db, id)!.coding?.lines[0]).toMatchObject({ own_account: "4350" });
  });

  it("the same booking again changes nothing", async () => {
    const e = await engine();
    const id = await e.upload(B21);
    const now = apInvoice(e.db, id)!;
    const r = await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "x", lines: [line({ account: now.gl_account, cost_centre: now.cost_centre })] });
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/already booked/) as string });
  });

  it("VAT that may not be claimed back is part of the cost: not in 1510, not in 5b, and not a line without a code", async () => {
    const e = await engine();
    const id = await e.upload(B21);
    const uncoded = vatOverview(e.db, "2026Q4").uncoded_lines;
    expect((await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "Lunch with a client in a restaurant", lines: [line({ vat_code: "P21N" })] })).ok).toBe(true);
    expect(standing(e.db)).toEqual([
      { account: "6100", d: 12100, c: 0, cc: "CC300", code: "P21N", vat: 2100, own: null },
      { account: "2100", d: 0, c: 12100, cc: null, code: null, vat: null, own: null },
    ]);
    const v = vatOverview(e.db, "2026Q4");
    expect([v.input_5b_cents, v.uncoded_lines]).toEqual([0, uncoded]);
  });

  it("a bill with 9% and 21% on one line is split by code, to the cent, and never changes its total", async () => {
    const e = await engine();
    const id = await e.upload(MIXED);
    expect(e.host.booking({ invoice_id: id })).toMatchObject({ lines: [{ line_no: 1, vat_code: null, net_cents: 10000, vat_cents: 1380 }] });
    expect((await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "Food 9%, wine 21%", lines: [line({ vat_code: "P9N+P21N" })] })).ok).toBe(true);
    expect(standing(e.db)).toMatchObject([{ d: 6540, code: "P9N", vat: 540 }, { d: 4840, code: "P21N", vat: 840 }, { account: "2100", c: 11380 }]);
    expect((await e.host.changeBooking({ person: PERSON, invoice_id: id, reason: "Not a restaurant", lines: [line({ vat_code: "P9" }), line({ line_no: 2, vat_code: "P21" })] })).ok).toBe(true);
    expect(standing(e.db)).toMatchObject([{ d: 6000, code: "P9", vat: 540 }, { d: 4000, code: "P21", vat: 840 }, { account: "1510", d: 1380 }, { account: "2100", c: 11380 }]);
    expect(bookingChanges(e.db, id)).toHaveLength(2);
    expect(vatOverview(e.db, "2026Q4").input_5b_cents).toBe(1380);
  });
});

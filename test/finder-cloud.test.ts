// The Finder over a company's own engine and its page's routes (docs/finder.md). Refusals first: who may answer, whose
// findings these are, what a request may not say. Then that finding changes nothing: no status, no proposal, no audit
// row. Then the answers: what is turned down stays away, and each euro counts once and only when a person said so.
import { BY_BILL_WORDS } from "../src/ap/billWords.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { apInvoice, apInvoices } from "../src/ap/store.js";
import { clearReasons, ingestDocument } from "../src/ap/inbox.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { useDocStore } from "../src/ap/docStore.js";
import { DocUnopenable, LEDGER_SEALED, useLedgerSeal } from "../src/db/ledgerSeal.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { STOP_KEY } from "../src/policy/emergencyStop.js";
import { ensurePayeeCoolingTables } from "../src/policy/payeeCooling.js";
import { CALLBACK_KEY, ensureCallbackTables } from "../src/policy/callbackVerify.js";
import { ensureVopTables, VOP_KEY } from "../src/policy/vop.js";
import { ibanSha } from "../src/lib/ibanSha.js";
import { guardKeys, payeeKey } from "../src/policy/guardHold.js";
import { finderRun } from "../src/finder/ledger.js";
import { pdfOf } from "./fakes/pdf.js";
import { listedSession, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = "2026-12-22T09:00:00Z";
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date(NOW)); });
afterAll(() => { vi.useRealTimers(); });

const nl = (c: number) => (c / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const IBAN = "NL91ABNA0417164300";
/** One monthly bill: `day` 2026-MM-DD, `cents` excluding VAT for `qty` pieces. */
function bill(o: { no: string; day: string; what: string; cents: number; vendor?: string; period?: string; foot?: string }): string {
  const vat = Math.round(o.cents * 0.21), [y, m, d] = o.day.split("-");
  return [o.vendor ?? "Testlijn Internet B.V.", "Voorbeeldweg 1", "1234 AB Teststad", "Btw-nr. NL000000000B00", `IBAN ${IBAN}`, "FACTUUR", "Aan: Northwind B.V.", `Factuurnummer: ${o.no}`, `Factuurdatum: ${d}-${m}-${y}`,
    ...(o.period ? [`Periode: ${o.period}`] : []), "Omschrijving Aantal Prijs Bedrag", `${o.what} 1 € ${nl(o.cents)} € ${nl(o.cents)}`, `Subtotaal € ${nl(o.cents)}`, `BTW 21% € ${nl(vat)}`, `Totaal € ${nl(o.cents + vat)}`, ...(o.foot ? [o.foot] : [])].join("\n");
}
const months = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i).padStart(2, "0"));
const NAMES = ["", "januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
/** A subscription that went from 100,00 to 112,00 in September. */
const RISE = months(1, 12).map((m, i) => bill({ no: `TL-${2000 + i}`, day: `2026-${m}-03`, what: `Internet abonnement ${NAMES[Number(m)]} 2026`, cents: i < 8 ? 10000 : 11200 }));

async function ledger(texts: readonly string[]) {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const reader = { ask: async (_a: unknown, f: () => unknown) => ({ value: f(), source: "fallback", model: null, note: "" }) } as never;
  for (const [i, t] of texts.entries()) await ingestDocument(db, { dir: "", reader, now: () => new Date(NOW) }, { bytes: await pdfOf(t), filename: `${i}.pdf`, source: "upload", meta: {} });
  return { db, docs };
}
const everything = (db: DB) => Object.fromEntries((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).filter((t) => t.name !== "ap_finder_facts").map((t) => [t.name, JSON.stringify(db.prepare(`SELECT * FROM "${t.name}"`).all())]));

describe("over one company's ledger", () => {
  it("changes nothing but its own notes: no status, no proposal, no audit row, no supplier", async () => {
    const { db } = await ledger(RISE), before = everything(db);
    const r = await finderRun(db, new Date(NOW));
    expect(r.reading).toEqual({ of: 12, done: 12, unopened: 0, older: 0, cut: false });
    expect(r.found.map((f) => [f.kind, f.cents, f.basis])).toEqual([["price_up", 14400, "year"]]);
    expect(everything(db)).toEqual(before);
  });

  it("keeps no bank account in its notes or its findings", async () => {
    const { db } = await ledger(RISE), r = await finderRun(db, new Date(NOW));
    const kept = JSON.stringify(db.prepare("SELECT * FROM ap_finder_facts").all()) + JSON.stringify(r.found);
    expect(kept).not.toContain(IBAN);
    expect(kept).not.toContain("0417164300");
  });

  it("finds nothing until every document is read, some at a time", async () => {
    const { db } = await ledger(RISE), run = () => finderRun(db, new Date(NOW), { atOnce: 5 });
    expect(await run()).toEqual({ reading: { of: 12, done: 5, unopened: 0, older: 0, cut: false }, found: [] });
    expect((await run()).found).toEqual([]);
    expect((await run()).found).toHaveLength(1);
  });

  describe("papers the inbox did not take for an invoice never make, change or hide a finding", () => {
    const said = async (db: DB) => (await finderRun(db, new Date(NOW))).found;
    /** Everything a finding says but the doubt. */
    const bare = (fs: Awaited<ReturnType<typeof said>>) => fs.map(({ unsure: _u, paper: _p, ...f }) => f);
    const doubted = (fs: Awaited<ReturnType<typeof said>>) => fs.map((f) => [f.kind, f.unsure.includes("not_filed"), f.paper?.date]);
    const paper = (o: Parameters<typeof bill>[0]) => bill(o).replace("FACTUUR", "HUURNOTA").replace("Factuurnummer", "Kenmerk").replace("Factuurdatum", "Datum");
    const letter = bill({ no: "TL-X1", day: "2026-06-03", what: "Iets anders", cents: 900 }).replace("FACTUUR", "BRIEF").replace("Factuurnummer", "Kenmerk").replace("Factuurdatum", "Datum");
    /** Its day and money as set here: the inbox reads neither from a paper it files as other. */
    const other = (db: DB, set: string) => db.prepare(`UPDATE ap_invoices SET ${set} WHERE NOT (${FILED})`).run();
    /** What the inbox did take: not the papers it holds as "is this a bill?" either. */
    const FILED = `doc_kind = 'invoice' AND classified_by <> '${BY_BILL_WORDS}'`;
    const DEC = "issue_date = '2026-12-10', received_at = '2026-12-10T09:00:00Z'";
    const internet = (no: string, day: string, cents: number, foot?: string) => bill({ no, day, what: `Internet abonnement ${NAMES[Number(day.slice(5, 7))]} 2026`, cents, ...(foot ? { foot } : {}) });
    const internetPaper = (no: string, day: string, cents: number, foot?: string) => paper({ no, day, what: `Internet abonnement ${NAMES[Number(day.slice(5, 7))]} 2026`, cents, ...(foot ? { foot } : {}) });

    it("a row of them alone says nothing, and nothing in the ledger changes", async () => {
      const { db } = await ledger(RISE.map((t) => t.replace("FACTUUR", "HUURNOTA").replace("Factuurnummer", "Kenmerk").replace("Factuurdatum", "Datum")));
      expect((db.prepare("SELECT DISTINCT doc_kind || ' ' || classified_by || ' ' || status AS k FROM ap_invoices").all() as { k: string }[]).map((x) => x.k)).toEqual([`invoice ${BY_BILL_WORDS} needs_review`]);
      const before = everything(db), r = await finderRun(db, new Date(NOW));
      expect(r).toEqual({ reading: { of: 0, done: 0, unopened: 0, older: 0, cut: false }, found: [] });
      expect(everything(db)).toEqual(before);
    });
    // 24 Dec 2026 (review): the words stay on the bill once a person answered them, and the Finder went on reading only the words.
    it("once a person said yes they are bills like any other; the ones not answered stay out", async () => {
      const { db } = await ledger(RISE.map((t) => t.replace("FACTUUR", "HUURNOTA").replace("Factuurnummer", "Kenmerk").replace("Factuurdatum", "Datum")));
      expect(await said(db)).toEqual([]);
      const ids = apInvoices(db).map((i) => i.id), now = () => new Date(NOW);
      const yes = async (id: string) => { const i = apInvoice(db, id)!; await clearReasons(db, { now }, id, { by: "u_owner1", actor: "human", note: "this is our rent", hold_sha256: holdAsked(i).hold_sha256 }); };
      await yes(ids[0]!);
      expect(apInvoice(db, ids[0]!)!.findings).toContainEqual(expect.objectContaining({ code: "maybe_a_bill", level: "warn", cleared: expect.any(String) as unknown }));
      expect((await finderRun(db, now())).reading).toMatchObject({ of: 1, done: 1 });
      for (const id of ids.slice(1)) await yes(id);
      const r = await finderRun(db, now());
      expect(r.reading).toMatchObject({ of: 12, done: 12 });
      expect(r.found.map((f) => [f.kind, f.cents])).toEqual([["price_up", 14400]]);
    });
    it("in other money, it does not give its currency to bills that print none", async () => {
      const june = (no: string, day: string) => internet(no, day, 10000).replace(/€ /g, "");
      const { db } = await ledger([june("TL-1", "2026-06-03"), june("TL-2", "2026-06-20"), paper({ no: "X-1", day: "2026-12-10", what: "Router", cents: 4000 })]);
      db.prepare(`UPDATE ap_invoices SET currency = '', status = 'paid', findings_json = '[]' WHERE ${FILED}`).run(); other(db, `${DEC}, currency = 'USD'`);
      expect((await said(db)).map((f) => [f.kind, f.cents, f.currency, f.unsure])).toEqual([["twice", 12100, "EUR", []]]);
    });
    it("two contracts with the same words keep their two rises, whatever papers name one of them", async () => {
      const c = (k: string, to: number) => months(1, 12).map((m, i) => internet(`${k}-${m}`, `2026-${m}-03`, i < 8 ? 10000 : to, `Contractnummer: ${k}`));
      const filed = [...c("C100", 11200), ...c("C200", 11500)], papers = ["2026-11-15", "2026-12-15"].map((d, i) => internetPaper(`X-${i}`, d, 9000, "Contractnummer: C200"));
      const alone = await said((await ledger(filed)).db), { db } = await ledger([...filed, ...papers]);
      expect(alone.filter((f) => f.kind === "price_up").map((f) => f.detail.to).sort()).toEqual([11200, 11500]);
      expect(bare(await said(db))).toEqual(bare(alone));
    });
    it("a rise whose last bills print no currency stands beside a paper in dollars", async () => {
      const { db } = await ledger([paper({ no: "X-0", day: "2026-12-10", what: "Modem", cents: 5000 }), ...RISE, paper({ no: "X-1", day: "2026-12-10", what: "Router", cents: 4000 })]);
      db.prepare("UPDATE ap_invoices SET currency = '' WHERE invoice_no IN ('TL-2008', 'TL-2009', 'TL-2010', 'TL-2011')").run(); other(db, `${DEC}, currency = 'USD'`);
      expect(doubted(await said(db))).toEqual([["price_up", false, undefined]]);
    });
    it.each([["cheaper", [9500, 9500, 9500]], ["dearer", [12500]], ["much cheaper", [9000]]])("%s ones leave the rise, its key and its euros as they are, told once and as a maybe", async (_n, prices) => {
      const alone = await said((await ledger(RISE)).db), { db } = await ledger([...RISE, ...prices.map((c, i) => internetPaper(`X-${i}`, `2026-12-1${i}`, c))]);
      other(db, DEC);
      const now = await said(db);
      expect(bare(now)).toEqual(bare(alone));
      expect(doubted(now)).toEqual([["price_up", true, "2026-12-10"]]);
      // Turned down by a person, it raises no doubt either.
      other(db, "status = 'rejected'"); expect(doubted(await said(db))).toEqual([["price_up", false, undefined]]);
    });
    it("one dated after today, in other money, or that is no bill at all, raises no doubt about a rise", async () => {
      const { db } = await ledger([...RISE, paper({ no: "X-1", day: "2026-12-10", what: "Router", cents: 4000 })]);
      other(db, "issue_date = '2027-03-10'"); expect(doubted(await said(db))).toEqual([["price_up", false, undefined]]);
      other(db, "issue_date = '2026-12-10', currency = 'USD'"); expect(doubted(await said(db))).toEqual([["price_up", false, undefined]]);
      const quote = await ledger([...RISE, letter]); expect(doubted(await said(quote.db))).toEqual([["price_up", false, undefined]]);
    });
    it("a period billed twice on two filed invoices stays certain", async () => {
      const { db } = await ledger([...RISE, internet("TL-3000", "2026-11-20", 11200), paper({ no: "X-1", day: "2026-12-10", what: "Router", cents: 4000 })]);
      other(db, DEC); db.prepare(`UPDATE ap_invoices SET findings_json = '[]', status = 'paid' WHERE ${FILED}`).run();
      expect(doubted(await said(db))).toEqual(expect.arrayContaining([["twice", false, undefined], ["price_up", true, "2026-12-10"]]));
    });
    it.each(["needs_review", "rejected", "blocked"])("%s: a missing invoice it may be is a maybe, and names it", async (status) => {
      const { db } = await ledger([...RISE.slice(0, 10), internetPaper("X-1", "2026-12-03", 11200)]);
      db.exec(`UPDATE ap_invoices SET received_at = issue_date || 'T09:00:00Z' WHERE ${FILED}`); other(db, `status = '${status}', issue_date = '2026-12-03', received_at = '2026-12-03T09:00:00Z'`);
      expect(doubted(await said(db))).toEqual(expect.arrayContaining([["missing", true, "2026-12-03"]]));
    });
    it("a letter from around the time makes a missing invoice and an unused credit a maybe, and hides neither", async () => {
      const credit = bill({ no: "TL-C1", day: "2026-08-20", what: "Storing vergoed", cents: 6400 }).replace("FACTUUR", "CREDITNOTA").replace("Factuurnummer", "Creditnotanummer").replace("Factuurdatum", "Creditdatum");
      const { db } = await ledger([...RISE.filter((_, i) => i !== 5), credit, letter]);
      db.prepare("UPDATE ap_invoices SET received_at = '2026-08-21T09:00:00Z', issue_date = '2026-08-20' WHERE invoice_no = 'TL-C1'").run();
      const maybe = async (day: string, vendor = "Testlijn Internet B.V.") => { db.prepare("UPDATE ap_invoices SET doc_kind = 'other', vendor = ?, issue_date = ?, received_at = ? WHERE total = '10.89'").run(vendor, day, `${day}T09:00:00Z`); return doubted(await said(db)).filter(([, m]) => m).map(([k]) => k).sort(); };
      // An old letter explains neither; one from that month both; one of long after the month only the credit.
      expect(await maybe("2025-01-10")).toEqual([]);
      expect(await maybe("2026-06-10")).toEqual(["credit", "missing"]);
      expect(await maybe("2026-12-10")).toEqual(["credit"]);
      expect((await said(db)).map((f) => f.kind).sort()).toEqual(["credit", "missing", "price_up"]);
      // Another supplier's letter says nothing about this one (its own letterhead is not this supplier's either).
      const strange = await ledger([...RISE.filter((_, i) => i !== 5), letter.replace("Testlijn Internet B.V.", "Iemand Anders B.V.")]);
      strange.db.prepare("UPDATE ap_invoices SET received_at = '2026-06-10T09:00:00Z' WHERE doc_kind = 'other'").run();
      expect(doubted(await said(strange.db)).filter(([, m]) => m)).toEqual([]);
    });
    it.each([["everything uploaded in one go", "2026-06-03", "2026-12-22"], ["no day printed, received much later", "", "2026-10-10"], ["another spelling of the name", "2026-06-03", "2026-12-22", "Testlijn Internet"], ["a spaced legal form", "2026-06-03", "2026-06-04", "Testlijn Internet B. V."], ["a glued legal form", "2026-06-03", "2026-06-04", "Testlijn InternetB.V."]])("%s: the missing invoice may be the paper on file", async (_n, printed, came, name = "Testlijn Internet B.V.") => {
      const { db } = await ledger([...RISE.filter((_, i) => i !== 5), internetPaper("X-1", "2026-06-03", 10000).replaceAll("Testlijn Internet B.V.", name)]);
      db.prepare("UPDATE ap_invoices SET received_at = ?").run(`${came}T09:00:00Z`); db.prepare("UPDATE ap_invoices SET vendor = ?, issue_date = ? WHERE doc_kind = 'other'").run(name, printed);
      expect(doubted(await said(db)).filter(([k]) => k === "missing")).toEqual([["missing", true, came]]);
    });
    it.each(["CREDITERING", "TEGOEDBON", "RESTITUTIE"])("a paper headed %s makes billed twice a maybe, also when it names its invoice or comes between the two; one from before does not", async (head) => {
      const june = (no: string, day: string) => internet(no, day, 10000), back = june("TL-9", "2026-07-10").replace("FACTUUR", head).replace("Factuurnummer", "Kenmerk").replace("Factuurdatum", "Datum");
      const { db } = await ledger([june("TL-1", "2026-06-03"), june("TL-2", "2026-06-20"), back]);
      db.prepare(`UPDATE ap_invoices SET status = 'paid', findings_json = '[]' WHERE ${FILED}`).run();
      other(db, "issue_date = '2026-07-10', received_at = '2026-07-10T09:00:00Z'"); const now = await said(db);
      expect([doubted(now), now[0]!.cents]).toEqual([[["twice", true, "2026-07-10"]], 12100]);
      other(db, "issue_date = '2026-06-10', received_at = '2026-06-10T09:00:00Z'"); expect(doubted(await said(db))).toEqual([["twice", true, "2026-06-10"]]);
      other(db, "issue_date = '2026-06-01', received_at = '2026-06-01T09:00:00Z'"); expect(doubted(await said(db))).toEqual([["twice", false, undefined]]);
      const naming = await ledger([june("TL-1", "2026-06-03"), june("TL-2", "2026-06-20"), back.replace("Kenmerk: TL-9", "Kenmerk: TL-9\nFactuurnummer: TL-2")]);
      naming.db.prepare(`UPDATE ap_invoices SET status = 'paid', findings_json = '[]' WHERE ${FILED}`).run();
      expect((naming.db.prepare(`SELECT total FROM ap_invoices WHERE NOT (${FILED})`).all() as { total: string }[]).map((x) => x.total)).toEqual(["121.00"]);
      other(naming.db, "issue_date = '2026-07-10', received_at = '2026-07-10T09:00:00Z'"); expect(doubted(await said(naming.db))).toEqual([["twice", true, "2026-07-10"]]);
    });
    it("a renewal stands, as a maybe that names the paper that came after it: it may be the cancellation", async () => {
      const { db } = await ledger([bill({ no: "K-1", day: "2026-11-03", what: "Onderhoudscontract", cents: 50000, foot: "Dit contract wordt per 31-01-2027 stilzwijgend verlengd." }), letter]);
      const at = (day: string) => other(db, `received_at = '${day}T09:00:00Z'`);
      at("2026-10-01"); expect(doubted(await said(db))).toEqual([["renewal", false, undefined]]);
      at("2026-12-01"); expect(doubted(await said(db))).toEqual([["renewal", true, "2026-12-01"]]);
    });
    it("takes no filed invoice's place among the newest that are compared", async () => {
      const { db } = await ledger([...RISE, internetPaper("X-1", "2026-12-10", 9000)]); other(db, DEC);
      const copy = (table: string, key: string) => {
        const cols = (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((c) => c.name).filter((c) => !["id", "doc_sha256", "sha256"].includes(c)).join(", ");
        return (n: number) => { const sha = String(n).padStart(64, "0"); db.prepare(`INSERT INTO ${table} (${key}, ${cols}) SELECT ${key.split(", ").map(() => "?").join(", ")}, ${cols} FROM ${table} WHERE ${table === "ap_invoices" ? "" : "sha256 = (SELECT doc_sha256 FROM ap_invoices WHERE "}doc_kind = 'other'${table === "ap_invoices" ? "" : ")"} LIMIT 1`).run(...(key.includes("id") ? [`AP-9${n}`, sha] : [sha])); };
      };
      const [doc, inv] = [copy("ap_documents", "sha256"), copy("ap_invoices", "id, doc_sha256")];
      for (let n = 100; n < 520; n++) { doc(n); inv(n); }
      let r = await finderRun(db, new Date(NOW), { atOnce: 1000 }); for (let n = 0; n < 60 && r.reading.done + r.reading.unopened < r.reading.of; n++) r = await finderRun(db, new Date(NOW), { atOnce: 1000 });
      expect([r.reading.of, r.reading.older, bare(r.found).map((f) => [f.kind, f.cents])]).toEqual([12, 0, [["price_up", 14400]]]);
    });
  });

  it("an invoice that was turned down or stopped is no evidence, only that it arrived", async () => {
    const { db } = await ledger(RISE);
    for (const i of apInvoices(db)) if (i.total === "135.52") db.prepare("UPDATE ap_invoices SET status = 'blocked' WHERE id = ?").run(i.id);
    expect((await finderRun(db, new Date(NOW))).found).toEqual([]);
  });

  it("a possible fraud on an invoice keeps it out, whatever price it asks", async () => {
    const { db } = await ledger(RISE);
    for (const i of apInvoices(db)) if (i.total === "135.52") db.prepare("UPDATE ap_invoices SET status = 'needs_review', findings_json = ? WHERE id = ?").run(JSON.stringify([{ code: "bank_details_changed", level: "review", detail: "x" }]), i.id);
    expect((await finderRun(db, new Date(NOW))).found).toEqual([]);
  });

  it("reads a document again when a person corrected what was read, and when its notes were touched", async () => {
    const { db } = await ledger(RISE);
    await finderRun(db, new Date(NOW));
    const at = () => (db.prepare("SELECT basis FROM ap_finder_facts ORDER BY doc_sha256").all() as { basis: string }[]).map((x) => x.basis);
    const before = at(), one = apInvoices(db)[0]!;
    db.prepare("UPDATE ap_invoices SET issue_date = '2026-01-04' WHERE id = ?").run(one.id);
    db.prepare("UPDATE ap_finder_facts SET facts = '{\"v\":1}' WHERE doc_sha256 = ?").run(apInvoices(db)[1]!.doc_sha256);
    expect((await finderRun(db, new Date(NOW))).found).toHaveLength(1);
    expect(at().filter((b, i) => b !== before[i])).toHaveLength(1);
    expect((db.prepare("SELECT facts FROM ap_finder_facts WHERE facts = '{\"v\":1}'").all())).toEqual([]);
  });

  it("a document that does not open is counted, and the rest still speaks", async () => {
    const { db, docs } = await ledger([...RISE, bill({ no: "Z-1", day: "2026-05-01", what: "Bureaustoel", cents: 25000, vendor: "Testzit Meubels B.V." })]);
    const odd = apInvoices(db).find((i) => i.invoice_no === "Z-1")!;
    docs.delete(`mem:${odd.doc_sha256}`);
    const r = await finderRun(db, new Date(NOW));
    expect(r.reading).toEqual({ of: 13, done: 12, unopened: 1, older: 0, cut: false });
    expect(r.found).toHaveLength(1);
  });

  it("says to pay only an invoice nothing holds: not one that waits for a person, is debited, copied, turned down, or refused by the engine", async () => {
    const { db } = await ledger([bill({ no: "K-1", day: "2026-12-18", what: "Papier", cents: 100000, foot: "2% korting bij betaling binnen 14 dagen na factuurdatum." })]);
    const [i] = apInvoices(db), put = (status: string, codes: [string, string][] = []) => db.prepare("UPDATE ap_invoices SET status = ?, findings_json = ? WHERE id = ?").run(status, JSON.stringify(codes.map(([code, level]) => ({ code, level, detail: "x" }))), i!.id);
    const told = async (o = {}) => (await finderRun(db, new Date(NOW), o)).found.map((f) => f.kind);
    put("ready"); expect(await told()).toEqual(["early_discount"]);
    put("waiting_cfo"); expect(await told()).toEqual(["early_discount"]);
    expect(await told({ mayPay: () => false })).toEqual([]);
    expect(await told({ refused: [i!.id] })).toEqual([]);
    expect(await told({ paid: [i!.id] })).toEqual([]);
    put("needs_vendor"); expect(await told()).toEqual([]);
    for (const c of ["direct_debit", "possible_duplicate", "totals_mismatch", "unusual_amount", "new_supplier"]) { put("needs_review", [[c, "review"]]); expect(await told()).toEqual([]); }
    for (const c of ["direct_debit", "instructions_in_document"]) { put("ready", [[c, "warn"]]); expect(await told()).toEqual([]); }
  });

  it("the engine never says to pay past its own holds: a frozen supplier, a payment on hold, the emergency stop", async () => {
    const { db } = await ledger([bill({ no: "K-2", day: "2026-12-18", what: "Papier", cents: 100000, foot: "2% korting bij betaling binnen 14 dagen na factuurdatum." })]);
    const bank = standInBank({ load: () => null, save: () => undefined }), host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Northwind B.V.", lang: "en" }, vault: null, feed: null });
    db.prepare("UPDATE ap_invoices SET status = 'ready', findings_json = '[]', proposal_id = NULL").run();
    const told = async () => (await host.finder([])).found.map((f) => f.kind), set = (k: string, v: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, '2026-12-22T08:00:00Z') ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(k, v);
    // Not on file yet: nothing is said.
    expect(await told()).toEqual([]);
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_t', 'Testlijn Internet B.V.', '4300', ?, 'TESTNL2A', 'EUR', 'LOCAL')").run(ibanSha(IBAN));
    expect(await told()).toEqual(["early_discount"]);
    // What the execution guard asks of the account: its bank said it is someone else's; it is cooling off; nobody called back.
    ensureVopTables(db); ensurePayeeCoolingTables(db); ensureCallbackTables(db);
    set(VOP_KEY, "on");
    db.prepare("INSERT INTO vop_checks (check_id, vendor, account_sha256, account_last4, result, provider, provider_ref, checked_by, checked_at) VALUES ('V-1', 'Testlijn Internet B.V.', ?, '4300', 'no_match', 'test-bank', 'r-1', 'treasury', '2026-12-20T09:00:00Z')").run(ibanSha(IBAN));
    expect(await told()).toEqual([]);
    set(VOP_KEY, "off"); expect(await told()).toEqual(["early_discount"]);
    db.prepare("INSERT INTO payee_cooling (cooling_id, vendor, beneficiary_id, account_sha256, account_last4, reason, source_proposal_id, started_at, hours, small_eur, micro_required, micro_status) VALUES ('C-1', 'Testlijn Internet B.V.', 'ben_t', ?, '4300', 'account_change', 'P-0', '2026-12-22T08:00:00Z', 72, '100.00', 0, 'NONE')").run(ibanSha(IBAN));
    expect(await told()).toEqual([]);
    set(CALLBACK_KEY, "on"); expect(await told()).toEqual([]);
    db.prepare("UPDATE payee_cooling SET hours = 0").run();
    expect(await told()).toEqual([]);
    set(CALLBACK_KEY, "off"); expect(await told()).toEqual(["early_discount"]);
    for (const k of [guardKeys.freeze(payeeKey("Testlijn Internet B.V.")!), STOP_KEY]) {
      const was = (db.prepare("SELECT value FROM settings WHERE key = ?").get(k) as { value: string } | undefined)?.value ?? "off";
      set(k, "on"); expect(await told()).toEqual([]);
      set(k, was); expect(await told()).toEqual(["early_discount"]);
    }
    db.prepare("UPDATE ap_invoices SET status = 'waiting_cfo', proposal_id = 'P-1'").run();
    expect(await told()).toEqual(["early_discount"]);
    set(guardKeys.hold("P-1"), "on"); expect(await told()).toEqual([]);
  });

  it("opens a document that breaks the process three times and no more, and keeps the mark over a restart", async () => {
    const { db } = await ledger([RISE[0]!]), sha = apInvoices(db)[0]!.doc_sha256;
    await finderRun(db, new Date(NOW));
    const basis = (db.prepare("SELECT basis FROM ap_finder_facts").get() as { basis: string }).basis, mark = (n: number) => db.prepare("UPDATE ap_finder_facts SET basis = ?, facts = '' WHERE doc_sha256 = ?").run(`tried|${basis}|${n}`, sha);
    mark(2); expect((await finderRun(db, new Date(NOW))).reading).toMatchObject({ done: 1, unopened: 0 });
    mark(3); expect((await finderRun(db, new Date(NOW))).reading).toMatchObject({ done: 0, unopened: 1 });
  });

  it("a comparison that breaks the process three times is not begun again, until the invoices change", async () => {
    const { db, docs } = await ledger(RISE), like = (o: Partial<DB>) => { const p = new Proxy(db, { get: (t, k) => { const v = (k in o ? Reflect.get(o, k) : Reflect.get(t, k)) as unknown; return typeof v === "function" ? (v as () => unknown).bind(t) : v; } }); useDocStore(p, { put: (sha) => `mem:${sha}`, get: (x) => docs.get(x)! }); return p; }, mark = () => (db.prepare("SELECT basis FROM ap_finder_facts WHERE doc_sha256 = 'comparing'").get() as { basis: string } | undefined)?.basis;
    let basis = "";
    const watched = like({ prepare: (sql: string) => { if (sql.startsWith("DELETE FROM ap_finder_facts")) basis = mark() ?? basis; return db.prepare(sql); } });
    expect((await finderRun(watched, new Date(NOW))).found).toHaveLength(1);
    expect(mark()).toBeUndefined();
    db.prepare("INSERT INTO ap_finder_facts (doc_sha256, basis, facts, read_at) VALUES ('comparing', ?, '', ?)").run(basis.replace(/\|1$/, "|3"), NOW);
    // Another process: nothing kept in memory.
    const again = like({});
    expect(await finderRun(again, new Date(NOW))).toMatchObject({ reading: { cut: true }, found: [] });
    expect((await finderRun(again, new Date(NOW), { paid: ["other"] })).found).toHaveLength(1);
  });

  it("a document whose key is not there now is asked again, and nothing is found while it is", async () => {
    const { db, docs } = await ledger(RISE), all = new Map(docs), odd = apInvoices(db)[3]!.doc_sha256;
    useDocStore(db, { put: (sha) => `mem:${sha}`, get: (p) => { if (p === `mem:${odd}` && all.has("busy")) throw new DocUnopenable("no key now"); return docs.get(p)!; } });
    all.set("busy", Buffer.alloc(0));
    expect(await finderRun(db, new Date(NOW))).toMatchObject({ reading: { done: 11, unopened: 0 }, found: [] });
    all.delete("busy");
    expect(await finderRun(db, new Date(NOW))).toMatchObject({ reading: { done: 12, unopened: 0 }, found: [{ kind: "price_up" }] });
  });

  it("keeps its notes encrypted where the ledger has a key; one that was plain, moved or changed is read again from the document", async () => {
    const { db } = await ledger(RISE), rows = () => db.prepare("SELECT doc_sha256, facts FROM ap_finder_facts ORDER BY doc_sha256").all() as { doc_sha256: string; facts: string }[];
    await finderRun(db, new Date(NOW));
    expect(rows()[0]!.facts).toContain("abonnement");
    // A stand-in for the engine's file key: bound to what it was made for, as cloud/src/engine/fileKey.ts does.
    useLedgerSeal(db, { on: () => true, seal: (p, aad) => Buffer.from(JSON.stringify([aad, p])).toString("base64"), open: (x, aad) => { const [a, p] = JSON.parse(Buffer.from(x, "base64").toString()) as [string, string]; if (a !== aad) throw new DocUnopenable("made for another"); return p; } });
    await finderRun(db, new Date(NOW));
    expect(rows().every((r) => r.facts.startsWith(LEDGER_SEALED) && !r.facts.includes("abonnement"))).toBe(true);
    const [a, b] = rows();
    db.prepare("UPDATE ap_finder_facts SET facts = ? WHERE doc_sha256 = ?").run(b!.facts, a!.doc_sha256);
    expect((await finderRun(db, new Date(NOW))).found).toHaveLength(1);
    expect(rows()[0]).toEqual(a);
  });

  it("does not take the company itself for a supplier", async () => {
    const { db } = await ledger(RISE);
    db.prepare("UPDATE ap_invoices SET vendor = 'Klant Northwind B.V.'").run();
    const r = await finderRun(db, new Date(NOW), { own: "Northwind B.V." });
    expect(r.found.map((f) => f.vendor)).toEqual(["Testlijn Internet B.V."]);
  });
});

describe("the page's routes", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant, viewer: string;
  interface Item { id: string; kind: string; vendor: string; cents: number | null; invoices: { id: string }[]; answer?: string }
  interface View { on: boolean; reading: { of: number; done: number }; items: Item[]; answered: Item[]; quiet: number; money: { confirmed: { currency: string; year: number; once: number }[]; open: { currency: string; year: number; once: number }[] } }
  const look = async (key: string) => (await c.req("GET", "/v1/finder", { key })).json as unknown as View;
  const say = (key: string, body: unknown) => c.req("POST", "/v1/finder/answers", { key, body });
  const upload = async (t: TestTenant, texts: readonly string[]) => { for (const [i, x] of texts.entries()) expect((await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: `f${i}.pdf`, base64: (await pdfOf(x)).toString("base64") } })).status).toBe(200); };
  beforeAll(async () => {
    c = testCloud({ engine: true });
    A = await c.tenant("northwind");
    B = await c.tenant("bravo");
    const v = await c.req("POST", "/v1/users", { key: A.session, body: { display_name: "Test Viewer", role: "viewer" } });
    viewer = await listedSession(c, { tenantId: A.id, userId: v.json.id as string, role: "viewer" });
    await upload(A, RISE);
  }, 60_000);
  afterAll(() => c.close());

  it("needs a sign-in", async () => { expect((await c.req("GET", "/v1/finder", {})).status).toBe(401); });

  it("another company sees nothing of it, and cannot answer it", async () => {
    const [mine] = (await look(A.session)).items;
    expect(mine!.cents).toBe(14400);
    expect(await look(B.session)).toMatchObject({ on: true, reading: { of: 0, done: 0 }, items: [], answered: [] });
    expect((await say(B.session, { id: mine!.id, answer: "right" })).status).toBe(404);
    expect((await look(B.session)).money).toEqual({ confirmed: [], open: [] });
    expect((await look(A.session)).money.confirmed).toEqual([]);
  });

  it("an API key and someone who only reads cannot answer", async () => {
    const [mine] = (await look(A.session)).items;
    const key = (await c.req("POST", "/v1/keys", { key: A.session, body: { name: "a", scopes: ["read", "ap"] } })).json.api_key as string;
    expect((await say(key ?? A.key, { id: mine!.id, answer: "right" })).status).toBe(403);
    expect((await say(viewer, { id: mine!.id, answer: "right" })).status).toBe(403);
    expect((await look(A.session)).answered).toEqual([]);
  });

  it("someone signed in through a provider only reads: no answer", async () => {
    const me = (await c.env.sql.first<{ id: string }>("SELECT id FROM users WHERE tenant_id = ? AND role = 'owner'", [A.id]))!, via = await listedSession(c, { tenantId: A.id, userId: me.id, role: "owner", via: "oidc" });
    const [mine] = (await look(A.session)).items;
    expect((await c.req("GET", "/v1/finder", { key: via })).status).toBe(200);
    expect((await say(via, { id: mine!.id, answer: "right" })).status).toBe(403);
    expect((await look(A.session)).answered).toEqual([]);
  });

  it("forgets no answer, however many there are", async () => {
    const t = await c.tenant("echo");
    await upload(t, RISE);
    const [mine] = (await look(t.session)).items, row = "INSERT INTO finder_answers (tenant_id, id, scope, kind, answer, currency, basis, cents, claims_json, by_user, at) VALUES (?, ?, ?, 'twice', ?, 'EUR', 'once', 100, ?, 'u', ?)";
    expect((await say(t.session, { id: mine!.id, answer: "wrong" })).status).toBe(200);
    // 2,100 later ones, each confirmed for one euro of its own.
    for (let i = 0; i < 2100; i += 300) await c.env.sql.batch(Array.from({ length: 300 }, (_, j) => ({ sql: row, params: [t.id, (i + j).toString(16).padStart(64, "0"), "s", "right", JSON.stringify([{ id: `o|${i + j}`, cents: 100 }]), "2026-12-30T00:00:00Z"] })));
    const now = await look(t.session);
    expect(now.items).toEqual([]);
    expect(now.answered.map((x) => x.answer)).toEqual(["wrong"]);
    expect(now.money.confirmed).toEqual([{ currency: "EUR", year: 0, once: 210_000 }]);
  }, 60_000);

  it("takes no answer past the most a company keeps, says so, and still takes back or changes one it has", async () => {
    const t = await c.tenant("foxtrot");
    await upload(t, RISE);
    const [mine] = (await look(t.session)).items;
    await c.env.sql.run("WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < 20000) INSERT INTO finder_answers (tenant_id, id, scope, kind, answer, currency, basis, cents, claims_json, by_user, at) SELECT ?, printf('%064d', i), 's', 'twice', 'wrong', 'EUR', 'once', 100, '[]', 'u', '2026-12-01T00:00:00Z' FROM k", [t.id]);
    expect(await say(t.session, { id: mine!.id, answer: "right" })).toMatchObject({ status: 409, json: { code: "answers_full" } });
    await c.env.sql.run("DELETE FROM finder_answers WHERE tenant_id = ? AND id = ?", [t.id, "1".padStart(64, "0")]);
    expect((await say(t.session, { id: mine!.id, answer: "right" })).status).toBe(200);
    expect((await say(t.session, { id: mine!.id, answer: "wrong" })).status).toBe(200);
  }, 60_000);

  it("a request never says what a finding is worth, and never answers one that is not there", async () => {
    const [mine] = (await look(A.session)).items;
    expect((await say(A.session, { id: mine!.id, answer: "right", cents: 99999999 })).status).toBe(400);
    expect((await say(A.session, { id: "0".repeat(64), answer: "right" })).status).toBe(404);
    expect((await say(A.session, { id: "0".repeat(64), answer: "open" })).status).toBe(404);
    expect((await say(A.session, { id: mine!.id, answer: "paid" })).status).toBe(400);
  });

  it("counts only what a person confirmed; it can be taken back", async () => {
    const [mine] = (await look(A.session)).items;
    expect((await look(A.session)).money).toEqual({ confirmed: [], open: [{ currency: "EUR", year: 14400, once: 0 }] });
    const invoices = JSON.stringify((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json);
    expect((await say(A.session, { id: mine!.id, answer: "right" })).status).toBe(200);
    const after = await look(A.session);
    expect(after.money).toEqual({ confirmed: [{ currency: "EUR", year: 14400, once: 0 }], open: [] });
    expect(after.items).toEqual([]);
    expect(after.answered.map((x) => x.answer)).toEqual(["right"]);
    expect(JSON.stringify((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json)).toBe(invoices);
    expect((await say(A.session, { id: mine!.id, answer: "open" })).status).toBe(200);
    expect((await look(A.session)).items).toHaveLength(1);
    expect((await look(A.session)).money.confirmed).toEqual([]);
  });

  it("what a person turned down does not come back, and after two it stops asking for that supplier", async () => {
    const t = await c.tenant("charlie");
    // Three different months billed twice by one supplier.
    const twice = months(3, 11).flatMap((m, i) => { const b = (no: string, day: string) => bill({ no, day: `2026-${m}-${day}`, vendor: "Testschoon B.V.", what: `Schoonmaak abonnement ${NAMES[Number(m)]} 2026`, cents: 20000 }); return i % 3 === 1 ? [b(`S-${m}`, "02"), b(`S-${m}-9`, "19")] : [b(`S-${m}`, "02")]; });
    await upload(t, twice);
    await c.env.engine!(t.id)!.sync();
    const list = (await c.req("GET", "/v1/engine/invoices", { key: t.session })).json as unknown as { items: { id: string }[] };
    for (const i of list.items) expect((await c.req("POST", "/v1/shadow/marks", { key: t.session, body: { invoice_id: i.id, did: "paid" } })).status).toBe(200);
    const first = (await look(t.session)).items.filter((x) => x.kind === "twice");
    if (first.length < 3) throw new Error(`expected three, got ${JSON.stringify((await look(t.session)))}`.slice(0, 1500));
    await say(t.session, { id: first[0]!.id, answer: "wrong" });
    let now = await look(t.session);
    expect(now.items.some((x) => x.id === first[0]!.id)).toBe(false);
    expect(now.items.filter((x) => x.kind === "twice")).toHaveLength(2);
    await say(t.session, { id: first[1]!.id, answer: "wrong" });
    now = await look(t.session);
    expect(now.items.filter((x) => x.kind === "twice")).toEqual([]);
    expect(now.quiet).toBe(1);
    expect(now.money.confirmed).toEqual([]);
  }, 60_000);

  it("a company without an engine gets told so, not an empty page", async () => {
    const bare = testCloud();
    const t = await bare.tenant("delta");
    expect((await bare.req("GET", "/v1/finder", { key: t.session })).json).toEqual({ on: false });
    bare.close();
  });
});

// The month's end after the first press (docs/month-end.md, src/accounting/monthEndPosts.ts): a bill that is taken back, credited, corrected,
// recoded, paid, bounced, accepted or turned down later, in any order. First the lives a reader found wrong on 1 January 2027, each by name.
// Then made-up lives against a plain recount from the bills alone, which knows nothing of entries, keys or reversals: box 5b of each
// quarter and the cost of each month.
import { describe, expect, it } from "vitest";
import { monthEnd, pressMonthEnd } from "../src/accounting/monthEnd.js";
import { changeBooking } from "../src/ap/changeBooking.js";
import { setStatus } from "../src/ap/store.js";
import { monthEndPress } from "../src/engine/monthEnd.js";
import { closeMonth } from "../src/ledger/close.js";
import { controllerProposals, decideProposal, ledgerInvoices, reviewMonth } from "../src/agents/controllerAgent.js";
import { postEntry, reverseEntry, verifyLedger } from "../src/ledger/core.js";
import { syncLedger } from "../src/ledger/feed.js";
import { monthPack } from "../src/ledger/pack.js";
import { balanceSheet, vatOverview } from "../src/ledger/reports.js";
import { emptyWorld, MONTH, plantedMonth, type MadeBill, type MonthEndWorld } from "./support/monthEndWorld.js";

const D = new Date("2027-01-06T08:30:00Z"), NL = "NL123456782B01", at = (day: string) => new Date(`${day}T09:00:00Z`);
type World = MonthEndWorld;
const q = (w: World, x: string) => vatOverview(w.db, x).input_5b_cents, quarters = (w: World) => ({ Q4: q(w, "2026Q4"), Q1: q(w, "2027Q1") });
const on = (w: World, a: string, from: string, to: string) => (w.db.prepare("SELECT COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS n FROM ledger_lines l JOIN ledger_entries e ON e.entry_id = l.entry_id WHERE l.account = ? AND e.posting_date BETWEEN ? AND ?").get(a, from, to) as { n: number }).n;
const dec = (w: World, a = "6900") => on(w, a, "2026-12-01", "2026-12-31"), jan = (w: World, a = "6900") => on(w, a, "2027-01-01", "2027-12-31");
const line = (w: World, kind: string) => monthEnd(w.db, MONTH, []).lines.find((l) => l.kind === kind);
const press = (w: World, kind: string, answer: "book" | "leave" | "open", invoices?: string[], now = D) => { const l = line(w, kind)!; pressMonthEnd(w.db, { month: MONTH, id: l.id, about: l.about, answer, by: "u", actor: "human", ...(invoices ? { invoices } : {}) }, [], now); w.sync(now); };
/** EUR 1,000 and 210 VAT, due on 15 December 2025 and not paid. */
const old = async (more: Partial<MadeBill> = {}) => { const w = await emptyWorld(D), id = await w.file({ no: "OLD-1", vendor: "Kwartier Bouw B.V.", net: 100_000, vat: 21_000, issued: "2025-11-15", due: "2025-12-15", vat_id: NL, ...more }); w.sync(); return { w, id }; };
const credit = async (w: World, net: number, issued: string, o: Partial<MadeBill> = {}) => { const id = await w.file({ no: `CN-${net}-${issued}`, vendor: "Kwartier Bouw B.V.", net, vat: net * 0.21, issued, kind: "credit_note", credits: "OLD-1", vat_id: NL, status: "needs_review", ...o }); w.db.prepare("UPDATE ap_invoices SET credit_accepted_at = ? WHERE id = ?").run(`${issued}T12:00:00Z`, id); w.sync(at(issued > "2027-01-06" ? issued : "2027-01-06")); return id; };
const waits = async (w: World, no = "NB-1", net = 50_000) => { const id = await w.file({ no, vendor: `Nieuwe ${no}`, net, vat: net * 0.21, issued: "2026-12-09", due: "2027-01-08", vat_id: NL, status: "needs_vendor" }); w.sync(); return id; };
const amounts = (w: World, id: string, net: number) => void w.db.prepare("UPDATE ap_invoices SET subtotal = ?, tax = ?, total = ? WHERE id = ?").run((net / 100).toFixed(2), (net * 0.21 / 100).toFixed(2), (net * 1.21 / 100).toFixed(2), id);
const recode = (w: World, id: string, vat_code: string | null, now: Date) => changeBooking(w.db, id, { by: "u", actor: "human", reason: "otherwise", lines: [{ line_no: 1, account: "6900", own_account: null, cost_centre: "CC100", vat_code }] }, now);

describe("VAT to pay back, after the press", () => {
  it("taken back it is as before, and booked again it is booked once", async () => {
    const { w } = await old(); press(w, "vat_back", "book"); expect(quarters(w)).toEqual({ Q4: -21_000, Q1: 0 });
    press(w, "vat_back", "open"); expect(quarters(w)).toEqual({ Q4: 0, Q1: 0 });
    press(w, "vat_back", "book"); expect(quarters(w)).toEqual({ Q4: -21_000, Q1: 0 }); press(w, "vat_back", "leave"); expect(quarters(w)).toEqual({ Q4: 0, Q1: 0 });
  });
  it("paid in February it is claimed again in February; the payment bounces, and it is owed back once", async () => {
    const { w, id } = await old(); press(w, "vat_back", "book");
    setStatus(w.db, id, "paid", "human", { paid_at: "2027-02-10T10:00:00Z" }, at("2027-02-10")); w.sync(at("2027-02-10")); expect(quarters(w)).toEqual({ Q4: -21_000, Q1: 21_000 });
    expect(line(w, "vat_back")).toMatchObject({ state: "done", facts: { again: [{ why: "paid", date: "2027-02-10", cents: 21_000 }] } });
    setStatus(w.db, id, "ready", "human", {}, at("2027-02-20")); w.sync(at("2027-02-20")); expect(quarters(w)).toEqual({ Q4: -21_000, Q1: 0 });
  });
  it("it turns out to be paid on 1 December: nothing was owed back, in any quarter", async () => {
    const { w, id } = await old(); press(w, "vat_back", "book");
    expect(await w.host.outside({ act: "close", invoice_id: id, how: "own_bank", paid_on: "2026-12-01", person: "Ann", user: "u", note: "found it" } as never)).toMatchObject({ ok: true });
    w.sync(D); expect(quarters(w)).toEqual({ Q4: 0, Q1: 0 }); expect(line(w, "vat_back")).toBeUndefined();
  });
  it("paid in January before anybody pressed, it is still owed back over the last quarter: the line stands there", async () => {
    const { w, id } = await old(); setStatus(w.db, id, "paid", "human", { paid_at: "2027-01-04T10:00:00Z" }, at("2027-01-04")); w.sync(D);
    press(w, "vat_back", "book"); expect(quarters(w)).toEqual({ Q4: -21_000, Q1: 21_000 });
  });
  it("credited in full or in part afterwards: last quarter's return stays, and nothing is paid back twice", async () => {
    for (const net of [100_000, 40_000]) {
      const { w } = await old(); press(w, "vat_back", "book"); await credit(w, net, "2027-01-10");
      expect(quarters(w)).toEqual({ Q4: -21_000, Q1: 0 }); expect(line(w, "vat_back")).toMatchObject({ state: "done", sums: { EUR: 21_000 } });
      expect(q(w, "2025Q4") + q(w, "2026Q4") + q(w, "2027Q1")).toBe(0);
      expect(on(w, "1520", "2000-01-01", "2030-01-01")).toBe(21_000 - net * 0.21);
    }
  });
  it("a credit note of before the year was over takes its own VAT off, per rate, also when its number is written otherwise", async () => {
    const { w } = await old(); press(w, "vat_back", "book"); await credit(w, 40_000, "2026-03-01"); expect(q(w, "2026Q4")).toBe(-12_600);
    for (const credits of ["old 1", "OLD1", "OLD-01"]) { const x = await old(); await credit(x.w, 100_000, "2026-03-01", { credits }); expect(line(x.w, "vat_back"), credits).toBeUndefined(); }
    // 1,000 at 21% and 1,000 at 9%, and the 9% part credited: 210.00 is left, not a share of 300.00.
    const m = await old({ no: "OLD-1", net: 200_000, vat: 30_000 });
    changeBooking(m.w.db, m.id, { by: "u", actor: "human", reason: "two rates", lines: [{ line_no: 1, account: "6900", own_account: null, cost_centre: "CC100", vat_code: "P9+P21" }] }, D); m.w.sync();
    await credit(m.w, 100_000, "2026-03-01", { vat: 9_000 }); expect(line(m.w, "vat_back")!.sums).toEqual({ EUR: 21_000 });
    press(m.w, "vat_back", "book"); expect(q(m.w, "2026Q4")).toBe(-21_000); expect(monthEnd(m.w.db, MONTH, []).lines.find((l) => l.kind === "vat_back")!.booking!.lines).toHaveLength(2);
  });
  it("booked without a VAT code afterwards, or due on another day: the booking follows", async () => {
    const a = await old(); press(a.w, "vat_back", "book"); recode(a.w, a.id, null, D); a.w.sync(D); expect([q(a.w, "2025Q4"), quarters(a.w)]).toEqual([0, { Q4: 0, Q1: 0 }]);
    recode(a.w, a.id, "P21", at("2027-01-07")); a.w.sync(at("2027-01-07")); expect([q(a.w, "2025Q4"), quarters(a.w)]).toEqual([21_000, { Q4: -21_000, Q1: 0 }]);
    const b = await old(); press(b.w, "vat_back", "book"); b.w.db.prepare("UPDATE ap_invoices SET due_date = '2026-01-20' WHERE id = ?").run(b.id); b.w.sync(D); expect(quarters(b.w)).toEqual({ Q4: 0, Q1: -21_000 });
  });
});

describe("31 December, after the press", () => {
  it("a bill corrected from 500 to 400 costs 400 in December and nothing in January, pressed again or not", async () => {
    const w = await emptyWorld(D), id = await waits(w); press(w, "supplier", "book", [id]); amounts(w, id, 40_000); w.sync(at("2027-01-08"));
    expect([dec(w), jan(w), dec(w, "2110")]).toEqual([40_000, 0, -48_400]); press(w, "supplier", "book", [id], at("2027-01-09")); expect([dec(w), jan(w), dec(w, "2110")]).toEqual([40_000, 0, -48_400]);
  });
  it("what is ticked now is the whole answer, and to leave it takes all of them back", async () => {
    const w = await emptyWorld(D), a = await waits(w), b = await waits(w, "NB-2", 10_000); press(w, "supplier", "book", [a, b]); expect(dec(w)).toBe(60_000);
    expect(line(w, "supplier")).toMatchObject({ booked: [a, b], booked_sums: { EUR: 72_600 }, sums: {}, state: "done" });
    press(w, "supplier", "book", [b]); expect([dec(w), line(w, "supplier")!.booked, line(w, "supplier")!.sums]).toEqual([10_000, [b], { EUR: 60_500 }]);
    press(w, "supplier", "leave"); expect([dec(w), jan(w), line(w, "supplier")!.booked, line(w, "supplier")!.state]).toEqual([0, 0, [], "left"]);
    press(w, "supplier", "book", [a]); await waits(w, "NB-3", 5_000); expect(line(w, "supplier")).toMatchObject({ state: "open", booked: [a] }); expect(dec(w)).toBe(50_000);
  });
  it("booked as owed it is in the books: the pack, the close and the page do not say otherwise, and November's do", async () => {
    const w = await emptyWorld(D), a = await waits(w), b = await waits(w, "NB-2", 10_000); press(w, "supplier", "book", [a]);
    expect(monthPack(w.db, MONTH).waiting).toEqual({ n: 1, sums: { EUR: 12_100 } }); expect(monthEnd(w.db, MONTH, []).waiting).toEqual({ n: 1, sums: { EUR: 12_100 } });
    w.db.prepare("UPDATE ap_invoices SET issue_date = '2026-11-20' WHERE id = ?").run(a); w.sync(); expect(monthPack(w.db, "2026-11").waiting).toEqual({ n: 1, sums: { EUR: 60_500 } });
    expect(closeMonth(w.db, MONTH, "o", D).waiting.map((x) => x.id)).toEqual([b]);
  });
});

describe("a bill that was in the books", () => {
  it("stays there when its supplier has to be accepted again, also in the month it came in", async () => {
    const w = await emptyWorld(D), id = await waits(w); setStatus(w.db, id, "ready", "human", { findings: [] }, D); w.sync(D);
    setStatus(w.db, id, "needs_vendor", "system", { findings: [{ level: "wait", code: "new_supplier", detail: "" } as never] }, D); w.sync(at("2027-01-20")); expect([dec(w), jan(w), q(w, "2026Q4")]).toEqual([50_000, 0, 10_500]);
  });
  it("held in January and let go again, it costs December once; turned down, it leaves on the day it was turned down", async () => {
    const w = await emptyWorld(D), id = await waits(w); setStatus(w.db, id, "ready", "human", { findings: [] }, D); w.sync(D);
    setStatus(w.db, id, "needs_review", "system", { findings: [{ level: "review", code: "unusual_amount", detail: "" } as never] }, D); w.sync(at("2027-01-10")); expect([dec(w), jan(w)]).toEqual([0, 0]);
    amounts(w, id, 40_000); setStatus(w.db, id, "ready", "human", { findings: [] }, D); w.sync(at("2027-01-11")); expect([dec(w), jan(w)]).toEqual([40_000, 0]);
    setStatus(w.db, id, "rejected", "human", {}, D); w.sync(at("2027-01-12")); expect([dec(w), jan(w)]).toEqual([40_000, -40_000]);
  });
});

describe("a usual bill that did not come, after the press", () => {
  const phone = (w: World, day = "2026-12-31") => on(w, "6100", "2026-12-01", day);
  const wt = { vendor: "Waterlijn Telecom B.V.", net: 6_000, vat: 1_260, issued: "2026-12-29", vat_id: NL, gl: "6100" };
  const booked = async (w: World) => { const l = (await w.host.monthEnd(MONTH))!.lines.find((x) => x.kind === "no_bill")!; expect(await w.host.monthEndPress({ month: MONTH, id: l.id, about: l.about, answer: "book", person: "u" })).toMatchObject({ ok: true }); return l; };
  it("it lay there all along, held or waiting, and is accepted after the press: December costs it once", async () => {
    for (const status of ["needs_review", "needs_vendor"] as const) {
      const w = await plantedMonth(), before = phone(w), l = await booked(w), id = await w.file({ ...wt, no: "WT-12", status, received: "2026-12-30" });
      w.sync(); expect(phone(w) - before, status).toBe(6_000); setStatus(w.db, id, "ready", "human", { findings: [] }, D); w.sync(); expect([phone(w) - before, on(w, "2110", "2026-12-01", "2027-12-31")], status).toEqual([6_000, 0]);
      expect(monthEnd(w.db, MONTH, []).lines.find((x) => x.id === l.id), status).toBeUndefined();
    }
  });
  it("it stays on the list while the documents are read again, and can be taken back", async () => {
    const w = await plantedMonth(), before = phone(w), l = await booked(w), again = monthEnd(w.db, MONTH, null).lines.find((x) => x.id === l.id)!; expect(again).toMatchObject({ state: "done", vendor: "Waterlijn Telecom B.V.", sums: { EUR: 6_000 } });
    pressMonthEnd(w.db, { month: MONTH, id: l.id, about: again.about, answer: "open", by: "u", actor: "human" }, null, D); w.sync(); expect([phone(w) - before, on(w, "6100", "2027-01-01", "2027-12-31")]).toEqual([0, 0]);
  });
});

describe("a press that the books do not take", () => {
  it("is no press: the line is open as it was, and nothing was posted", async () => {
    const { w } = await old(), l = line(w, "vat_back")!, desk = { db: w.db, now: () => D, company: "x", finder: () => w.host.finder([]) };
    w.db.exec("CREATE TRIGGER no_books BEFORE INSERT ON ledger_entries BEGIN SELECT RAISE(ABORT, 'no room'); END");
    await expect(monthEndPress(desk, { month: MONTH, id: l.id, about: l.about, answer: "book", by: "u" }, async (f) => { f(); })).rejects.toThrow(/no room/);
    w.db.exec("DROP TRIGGER no_books"); expect(line(w, "vat_back")!.state).toBe("open"); w.sync(); expect(quarters(w)).toEqual({ Q4: 0, Q1: 0 });
  });
});

describe("the Controller's look", () => {
  it("asked twice for one month it looks once; another month asked for meanwhile gets a look of its own, after it", async () => {
    const w = await emptyWorld(D), seen: string[] = []; let go = (): void => undefined; const gate = new Promise<void>((r) => { go = r; });
    (w.host as unknown as { withClaude: (of: string) => Promise<void> }).withClaude = async (of) => { seen.push(of); if (of.endsWith("2026-12")) { await gate; throw new Error("out of time"); } };
    const a = w.host.monthEndLook("2026-12"), b = w.host.monthEndLook("2026-12"), c = w.host.monthEndLook("2026-11"); await new Promise((r) => { setTimeout(r, 20); }); expect(seen).toEqual(["engine.month_end:2026-12"]);
    go(); await expect(a).rejects.toThrow(/out of time/); await expect(b).rejects.toThrow(/out of time/); expect((await c)!.month).toBe("2026-11"); expect(seen).toEqual(["engine.month_end:2026-12", "engine.month_end:2026-11"]);
  });
});

/** What main did until now: the reversal on the day of the approval, and the next sync posted the bill again. */
const asMain = (w: World, id: string, no: string, day: Date, again = true) => {
  const p = controllerProposals(w.db, MONTH).find((x) => x.correction.action === "reverse_entry")!, back = reverseEntry(w.db, p.entry_id, "duplicate, approved by Ann", "Ann", day).entry_id;
  w.db.prepare("UPDATE controller_proposals SET status = 'approved', decided_by = 'Ann', decided_at = ?, posted_entry = ? WHERE id = ?").run(day.toISOString(), back, p.id); if (again) again2(w, id, no, 10_000, day);
};
const again2 = (w: World, id: string, no: string, net: number, day: Date, v = 2) => postEntry(w.db, { date: "2026-12-11", description: "posted again", created_by: "purser-feed", source_key: `ap-accrual|${id}@v${v}`, doc_ref: `${no} · Papier`, lines: [{ account: "6900", debit: net, currency: "EUR", party: "Papier", vat_code: "P21", vat_cents: net * 0.21 }, { account: "1510", debit: net * 0.21, currency: "EUR", party: "Papier" }, { account: "2100", credit: net * 1.21, currency: "EUR", party: "Papier", doc_ref: `${no} · Papier` }] }, day);
const ON = { client: null, now: () => D, env: { KIT11_CONTROLLER_AGENT: "on" } };
const twice = async () => { const w = await emptyWorld(D), one = { vendor: "Papier", net: 10_000, vat: 2_100, vat_id: NL }; const a = await w.file({ no: "P1", issued: "2026-12-08", ...one }), b = await w.file({ no: "P2", issued: "2026-12-11", ...one }); w.sync(); await reviewMonth(w.db, MONTH, ON); return { w, a, b, p: controllerProposals(w.db, MONTH).find((x) => x.correction.action === "reverse_entry")!.id }; };
const moved = (w: World, month = MONTH) => monthEnd(w.db, month, []).lines.filter((l) => (l.kind as string) === "moved");

describe("a bill turned down after its VAT was paid back", () => {
  it.each([[false], [true]])("last quarter's return stays, and this one is nothing in all; December closed: %s", async (shut) => {
    const { w, id } = await old(); press(w, "vat_back", "book"); if (shut) closeMonth(w.db, MONTH, "o", D);
    setStatus(w.db, id, "rejected", "human", {}, at("2027-01-20")); w.sync(at("2027-01-20")); w.sync(at("2027-01-25"));
    expect([q(w, "2025Q4"), quarters(w)]).toEqual([21_000, { Q4: -21_000, Q1: 0 }]); expect(on(w, "1520", "2000-01-01", "2030-01-01")).toBe(0);
    expect(line(w, "vat_back")).toMatchObject({ state: "done", facts: { again: [{ why: "down", date: "2027-01-20", cents: 21_000 }] } });
  });
  it("after a credit note: only what was left comes back on that day", async () => {
    const { w, id } = await old(); press(w, "vat_back", "book"); await credit(w, 40_000, "2027-01-10"); setStatus(w.db, id, "rejected", "human", {}, at("2027-04-20")); w.sync(at("2027-04-20"));
    expect([quarters(w), q(w, "2027Q2")]).toEqual([{ Q4: -21_000, Q1: 0 }, -21_000 + 12_600]);
  });
  it("a usual bill that came and was turned down stood in December: what was booked for it is not posted beside it again", async () => {
    const w = await plantedMonth(), phone = () => on(w, "6100", "2026-12-01", "2026-12-31"), before = phone(), l = (await w.host.monthEnd(MONTH))!.lines.find((x) => x.kind === "no_bill")!; await w.host.monthEndPress({ month: MONTH, id: l.id, about: l.about, answer: "book", person: "u" });
    const id = await w.file({ no: "WT-12", vendor: "Waterlijn Telecom B.V.", net: 6_000, vat: 1_260, issued: "2026-12-29", vat_id: NL, gl: "6100" }); w.sync(); setStatus(w.db, id, "rejected", "human", {}, D); w.sync(D); expect([phone() - before, on(w, "2110", "2026-12-01", "2026-12-31")]).toEqual([6_000, 0]);
  });
});

describe("a duplicate taken out through the Controller", () => {
  it("goes back on the bill's own day, and put back by a person it stands once", async () => {
    const { w, b, p } = await twice(); decideProposal(w.db, p, "approve", "Ann", at("2027-01-10")); w.sync(at("2027-01-10")); expect([quarters(w), dec(w), jan(w)]).toEqual([{ Q4: 2_100, Q1: 0 }, 10_000, 0]);
    recode(w, b, "P21", at("2027-01-15")); w.sync(at("2027-01-15")); expect([quarters(w), dec(w), jan(w)]).toEqual([{ Q4: 4_200, Q1: 0 }, 20_000, 0]);
    // Taken out once more, and put back just as it was: to book it is to say that it is no copy. One that stands is still refused.
    expect(() => recode(w, b, "P21", at("2027-01-16"))).toThrow(/already booked this way/);
    await reviewMonth(w.db, MONTH, ON); const again = controllerProposals(w.db, MONTH).find((x) => x.status === "pending" && x.correction.action === "reverse_entry")!; decideProposal(w.db, again.id, "approve", "Ann", at("2027-01-17")); w.sync(at("2027-01-17")); expect(dec(w)).toBe(10_000);
    recode(w, b, "P21", at("2027-01-18")); w.sync(at("2027-01-18")); expect([quarters(w), dec(w), jan(w)]).toEqual([{ Q4: 4_200, Q1: 0 }, 20_000, 0]);
  });
  it("with December closed it comes off in January, and the page says so", async () => {
    const { w, p } = await twice(); closeMonth(w.db, MONTH, "o", D); decideProposal(w.db, p, "approve", "Ann", at("2027-01-10")); w.sync(at("2027-01-10")); expect([quarters(w), dec(w), jan(w)]).toEqual([{ Q4: 4_200, Q1: -2_100 }, 20_000, -10_000]);
    expect(moved(w)).toMatchObject([{ state: "open", booking: null, sums: { EUR: 10_000 }, facts: { how: "closed", month: "2026-12", into: "2027-01", vat: 2_100 } }]);
  });
  it("posted again by an earlier Purser: both quarters are right at the first sync, and the page says what changed", async () => {
    const { w, b } = await twice(); asMain(w, b, "P2", at("2027-01-10")); expect(quarters(w)).toEqual({ Q4: 6_300, Q1: -2_100 });
    w.sync(at("2027-01-11")); expect([quarters(w), dec(w), jan(w)]).toEqual([{ Q4: 2_100, Q1: 0 }, 10_000, 0]); expect(syncLedger(w.db, at("2027-01-12"))).toMatchObject({ posted: 0, reversed: 0 });
    expect(moved(w)).toMatchObject([{ state: "open", booking: null, facts: { how: "again", month: "2026-12", into: "2027-01", vat: 4_200 } }]);
    closeMonth(w.db, MONTH, "o", at("2027-01-12")); expect(syncLedger(w.db, at("2027-01-13"))).toMatchObject({ posted: 0, reversed: 0 }); expect(quarters(w)).toEqual({ Q4: 2_100, Q1: 0 });
  });
  it("posted again and then booked by hand, still by an earlier Purser: the page says what this update changed, and not what that hand did", async () => {
    const { w, b } = await twice(), day = at("2027-01-12"); asMain(w, b, "P2", at("2027-01-10")); const again = (w.db.prepare("SELECT MAX(entry_id) AS n FROM ledger_entries").get() as { n: number }).n;
    recode(w, b, "P21", day); reverseEntry(w.db, again, "a person changed its booking", "purser-feed", day, "2026-12-11"); again2(w, b, "P2", 10_000, day, 3); expect([dec(w), jan(w), quarters(w)]).toEqual([30_000, -10_000, { Q4: 6_300, Q1: -2_100 }]);
    w.sync(at("2027-01-21")); expect([dec(w), jan(w), quarters(w)]).toEqual([20_000, 0, { Q4: 4_200, Q1: 0 }]); expect(moved(w)).toMatchObject([{ sums: { EUR: 10_000 }, facts: { how: "again", month: "2026-12", into: "2027-01", vat: 2_100 } }]);
  });
  it("posted again and December closed since: December stays, the rest comes off in January, and the page says how much December has too much", async () => {
    const { w, b } = await twice(); asMain(w, b, "P2", at("2027-01-10")); closeMonth(w.db, MONTH, "o", at("2027-01-10")); w.sync(at("2027-01-11"));
    expect([quarters(w), dec(w), jan(w)]).toEqual([{ Q4: 6_300, Q1: -4_200 }, 30_000, -20_000]); expect(moved(w)).toMatchObject([{ facts: { how: "closed", month: "2026-12", into: "2027-01", vat: 4_200 }, sums: { EUR: 20_000 } }]);
    press(w, "moved", "leave"); expect(moved(w)[0]!.state).toBe("left");
  });
});

describe("an approved VAT correction", () => {
  const off = async () => { const w = await emptyWorld(D), id = await w.file({ no: "V", vendor: "Btw Fout", net: 100_000, vat: 20_990, issued: "2026-12-08", vat_id: NL });
    w.db.prepare("INSERT INTO ap_codings (invoice_id, coding_json, source, status, model, coded_at) VALUES (?, ?, 'fallback', 'coded', NULL, '2026-12-08T00:00:00Z')").run(id, JSON.stringify({ source: "fallback", status: "coded", model: null, total_cents: 120_990, lines: [{ line_no: 1, description: "a", net_cents: 100_000, vat_cents: 20_990, account: "6900", cost_centre: "CC100", vat_code: "P21" }] })); w.sync();
    await reviewMonth(w.db, MONTH, ON); decideProposal(w.db, controllerProposals(w.db, MONTH).find((x) => x.correction.action === "adjust_vat")!.id, "approve", "Ann", at("2027-01-10")); w.sync(at("2027-01-10")); expect(quarters(w)).toEqual({ Q4: 20_990, Q1: 10 }); return { w, id }; };
  it("goes once the bill itself is corrected, and the page says so", async () => {
    const { w, id } = await off(); amounts(w, id, 100_000); w.sync(at("2027-01-12")); expect([quarters(w), dec(w), jan(w)]).toEqual([{ Q4: 21_000, Q1: 0 }, 100_000, 0]); expect(syncLedger(w.db, at("2027-01-13"))).toMatchObject({ posted: 0, reversed: 0 });
    expect(moved(w)).toMatchObject([{ state: "open", booking: null, facts: { how: "correction", vat: 10 } }]);
  });
  it("goes with the bill while it is held, is back when it is let go as it was, and is not proposed a second time", async () => {
    const { w, id } = await off(); setStatus(w.db, id, "needs_review", "system", { findings: LOOK }, at("2027-01-11")); w.sync(at("2027-01-11")); expect(quarters(w)).toEqual({ Q4: 0, Q1: 0 });
    setStatus(w.db, id, "ready", "human", { findings: [] }, at("2027-01-12")); w.sync(at("2027-01-12")); expect([quarters(w), dec(w), jan(w)]).toEqual([{ Q4: 20_990, Q1: 10 }, 100_000, -10]); expect(monthEnd(w.db, MONTH, []).lines.filter((l) => l.facts.what === "vat")).toEqual([]);
    await reviewMonth(w.db, MONTH, ON); const p = controllerProposals(w.db, MONTH).find((x) => x.status === "pending" && x.correction.action === "adjust_vat"); if (p) expect(() => decideProposal(w.db, p.id, "approve", "Ann", at("2027-01-13"))).toThrow(/already corrected/);
  });
  it("turned down after it, all of it leaves on that day", async () => { const { w, id } = await off(); setStatus(w.db, id, "rejected", "human", {}, at("2027-04-05")); w.sync(at("2027-04-05")); expect([quarters(w), q(w, "2027Q2")]).toEqual([{ Q4: 20_990, Q1: 10 }, -21_000]); });
});

describe("a credit note and the bill it names", () => {
  const two = async (credits: string) => { const { w, id } = await old({ no: "2025-1-11" }), b = await w.file({ no: "2025-11-1", vendor: "Kwartier Bouw B.V.", net: 100_000, vat: 21_000, issued: "2025-11-15", due: "2025-12-15", vat_id: NL }); await credit(w, 100_000, "2026-03-01", { credits }); return { w, id, b }; };
  const offered = (w: World) => monthEnd(w.db, MONTH, []).lines.filter((l) => l.kind === "vat_back").map((l) => l.papers[0]!.no);
  it("is the one with the number as it is written, though another looks the same without its dashes", async () => { expect(offered((await two("2025-1-11")).w)).toEqual(["2025-11-1"]); expect(offered((await two(" 2025-11-1 ")).w)).toEqual(["2025-1-11"]); });
  it("that could be either is neither's: a person is asked which, and nothing is taken off until then", async () => {
    const { w, id, b } = await two("2025111"); expect(offered(w).sort()).toEqual(["2025-1-11", "2025-11-1"]); const l = monthEnd(w.db, MONTH, []).lines.find((x) => (x.kind as string) === "credit_unclear")!; expect(l.papers.map((p) => p.id).slice(1).sort()).toEqual([id, b].sort()); expect(l.booking).toBeNull();
    w.db.prepare("UPDATE ap_invoices SET credits_no = '2025-11-1' WHERE credits_no = '2025111'").run(); expect(offered(w)).toEqual(["2025-1-11"]); expect(monthEnd(w.db, MONTH, []).lines.some((x) => (x.kind as string) === "credit_unclear")).toBe(false);
  });
});

describe("what an earlier Purser counted twice in a month", () => {
  // Main took a corrected bill back on the day of the sync, and posted it again on the bill's own: December had both.
  const double = async () => { const w = await emptyWorld(D), id = await w.file({ no: "P2", vendor: "Papier", net: 50_000, vat: 10_500, issued: "2026-12-11", vat_id: NL }); w.sync(); amounts(w, id, 40_000); reverseEntry(w.db, 1, "its source changed", "purser-feed", at("2027-01-10")); again2(w, id, "P2", 40_000, at("2027-01-10")); return { w, id }; };
  it("is named with what it is, and one press puts both months right; taken back it is as it was", async () => {
    const { w } = await double(); expect(syncLedger(w.db, at("2027-01-11"))).toMatchObject({ posted: 0, reversed: 0 }); expect([dec(w), jan(w), quarters(w)]).toEqual([90_000, -50_000, { Q4: 18_900, Q1: -10_500 }]);
    expect(moved(w)).toMatchObject([{ state: "open", sums: { EUR: 50_000 }, facts: { how: "double", month: "2026-12", into: "2027-01", vat: 10_500 }, booking: { date: "2026-12-11", back_on: "2027-01-10" } }]);
    const l = moved(w)[0]!; await monthEndPress({ db: w.db, now: () => at("2027-01-12"), company: "x", finder: () => w.host.finder([]) }, { month: MONTH, id: l.id, about: l.about, answer: "book", by: "u" }, async (f) => { f(); }); expect([dec(w), jan(w), quarters(w), moved(w)[0]!.state]).toEqual([40_000, 0, { Q4: 8_400, Q1: 0 }, "done"]);
    closeMonth(w.db, MONTH, "o", at("2027-01-13")); w.sync(at("2027-01-14")); expect([dec(w), jan(w)]).toEqual([40_000, 0]);
  });
  it("in a month that is closed is named too, with nothing to press", async () => { const { w } = await double(); closeMonth(w.db, MONTH, "o", at("2027-01-11")); w.sync(at("2027-01-11")); expect(moved(w)).toMatchObject([{ booking: null, facts: { how: "closed", vat: 10_500 } }]); });
});

describe("what an earlier Purser left in a month, in the rarer orders", () => {
  const one = async () => { const w = await emptyWorld(D), id = await w.file({ no: "P2", vendor: "Papier", net: 50_000, vat: 10_500, issued: "2026-12-11", vat_id: NL }); w.sync(); return { w, id }; };
  const entry = (w: World, answer: "book" | "open" | "leave", day = at("2027-01-22")) => { const l = moved(w)[0]!; pressMonthEnd(w.db, { month: MONTH, id: l.id, about: l.about, answer, by: "u", actor: "human" }, [], day); w.sync(day); };
  const held = async () => { const x = await one(); setStatus(x.w.db, x.id, "needs_review", "system", { findings: LOOK }, at("2027-01-05")); reverseEntry(x.w.db, 1, "its source no longer shows this movement", "purser-feed", at("2027-01-05")); x.w.sync(at("2027-01-21")); return x; };
  it("a bill that was on hold at the update: December still has it, so it is named, and one press takes it out; let go again it stands once", async () => {
    const { w, id } = await held(); expect([dec(w), jan(w)]).toEqual([50_000, -50_000]); expect(moved(w)).toMatchObject([{ state: "open", sums: { EUR: 50_000 }, facts: { how: "held", month: "2026-12", into: "2027-01", vat: 10_500 }, booking: { date: "2026-12-11", back_on: "2027-01-05" } }]);
    entry(w, "book"); expect([dec(w), jan(w), quarters(w)]).toEqual([0, 0, { Q4: 0, Q1: 0 }]);
    setStatus(w.db, id, "ready", "human", { findings: [] }, at("2027-01-26")); w.sync(at("2027-01-26")); expect([dec(w), jan(w), quarters(w)]).toEqual([50_000, 0, { Q4: 10_500, Q1: 0 }]);
  });
  it("one that was turned down is not: it left on the day it was turned down; nor one that is held now", async () => {
    const a = await one(); setStatus(a.w.db, a.id, "rejected", "human", {}, at("2027-01-05")); a.w.sync(at("2027-01-05")); expect(moved(a.w)).toEqual([]);
    const b = await one(); setStatus(b.w.db, b.id, "needs_review", "system", { findings: LOOK }, at("2027-01-05")); b.w.sync(at("2027-01-05")); expect(moved(b.w)).toEqual([]);
  });
  it("a repair stays once its month is closed: taking it back is refused with why, and nothing moves", async () => {
    const { w } = await held(); entry(w, "book"); entry(w, "open"); expect([dec(w), jan(w)]).toEqual([50_000, -50_000]); entry(w, "book"); closeMonth(w.db, MONTH, "o", at("2027-01-23")); w.sync(at("2027-01-23"));
    for (const answer of ["open", "leave"] as const) expect(() => entry(w, answer, at("2027-01-24")), answer).toThrow(/closed since/);
    w.sync(at("2027-01-25")); expect([dec(w), jan(w), moved(w)[0]!.state]).toEqual([0, 0, "done"]);
  });
  it("a wrong date corrected, and the bill then booked otherwise by hand: main took it back in the new month, so the old one is named and put right", async () => {
    const { w, id } = await one(); w.db.prepare("UPDATE ap_invoices SET issue_date = '2026-10-11' WHERE id = ?").run(id);
    reverseEntry(w.db, 1, "a person changed its booking", "purser-feed", at("2026-12-22"), "2026-10-11"); w.sync(at("2027-01-21")); const oct = () => on(w, "6900", "2026-10-01", "2026-10-31");
    expect([oct(), dec(w)]).toEqual([0, 50_000]); expect(moved(w)).toMatchObject([{ facts: { how: "double", month: "2026-12", into: "2026-10" } }]); entry(w, "book"); expect([oct(), dec(w)]).toEqual([50_000, 0]);
  });
});

describe("a bill whose own date was read wrong", () => {
  it("moves to its own month, and the page says which months changed; within one month it says nothing", async () => {
    const w = await emptyWorld(D), id = await w.file({ no: "DT", vendor: "Datum", net: 10_000, vat: 2_100, issued: "2026-12-11", vat_id: NL }), date = (d: string) => { w.db.prepare("UPDATE ap_invoices SET issue_date = ? WHERE id = ?").run(d, id); w.sync(D); }; w.sync();
    date("2026-12-21"); expect([q(w, "2026Q4"), moved(w)]).toEqual([2_100, []]); date("2026-09-11"); expect([q(w, "2026Q3"), q(w, "2026Q4"), dec(w)]).toEqual([2_100, 0, 0]); expect(moved(w)).toMatchObject([{ booking: null, facts: { how: "date", month: "2026-12", into: "2026-09", vat: 2_100 } }]);
  });
});

describe("a row that cannot be read", () => {
  it.each([["no JSON", "{"], ["an account that is none", JSON.stringify({ date: "2026-12-31", back_on: "2027-01-01", description: "x", vendor: "x", doc_ref: "x", besides: [], lines: [{ account: "0000", debit: 1, currency: "EUR" }, { account: "2110", credit: 1, currency: "EUR" }] })], ["sides that differ", JSON.stringify({ date: "2026-12-31", back_on: "2027-01-01", description: "x", vendor: "x", doc_ref: "x", besides: [], lines: [{ account: "6100", debit: 2, currency: "EUR" }, { account: "2110", credit: 1, currency: "EUR" }] })]])("%s: the rest of the books goes on, what it booked stands, and the page names it until it is taken back", async (_what, json) => {
    const w = await plantedMonth(), l = (await w.host.monthEnd(MONTH))!.lines.find((x) => x.kind === "no_bill")!, before = on(w, "6100", "2026-12-01", "2026-12-31"); await w.host.monthEndPress({ month: MONTH, id: l.id, about: l.about, answer: "book", person: "u" });
    w.db.prepare("UPDATE month_end_answers SET booking_json = ? WHERE id = ?").run(json, l.id); await w.file({ no: "NEW", vendor: "Nieuw", net: 1_000, issued: "2026-12-30", vat_id: NL }); const cost = dec(w); w.sync();
    expect([dec(w) - cost, on(w, "6100", "2026-12-01", "2026-12-31") - before]).toEqual([1_000, 6_000]);
    const x = monthEnd(w.db, MONTH, []).lines.find((y) => (y.kind as string) === "unread")!; expect(x).toMatchObject({ id: l.id, state: "open", booking: null }); pressMonthEnd(w.db, { month: MONTH, id: x.id, about: x.about, answer: "open", by: "u", actor: "human" }, [], D); w.sync(); expect(on(w, "6100", "2026-12-01", "2026-12-31")).toBe(before);
  });
});

/** A small generator, so that a life that fails is the same one the next time. */
const dice = (seed: number) => { let s = Math.imul((seed ^ 0x9e37_79b9) >>> 0, 2_654_435_761) >>> 0; s ^= s >>> 15; return (n: number) => { s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0; return Math.floor((s / 2 ** 32) * n); }; };
const DAYS = ["2027-01-06", "2027-01-08", "2027-01-11", "2027-01-19", "2027-02-03", "2027-02-10", "2027-02-17", "2027-03-09", "2027-03-22", "2027-04-02", "2027-04-20", "2027-05-04", "2027-05-25", "2027-06-08", "2027-06-29"];
const quarterOf = (day: string) => `${day.slice(0, 4)}Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`;
/** What is counted, each month on its own: box 5b, the cost, VAT to claim later and bills to come. */
const WHAT = ["vat", "cost", "1520", "2110"] as const;
type Month = Record<string, number>; type Books = Record<(typeof WHAT)[number], Month>;
const empty = (): Books => ({ vat: {}, cost: {}, "1520": {}, "2110": {} });
const nothing = (o: Month): Month => Object.fromEntries(Object.entries(o).filter(([, n]) => n !== 0).sort());

/** A bill as a person would write it down. `down`: turned down on that day; "before": while it was held, so it was never in the books. */
interface Note { id: string; no: string; vendor: string; net: number; vat: number; issued: string; due: string | null; coded: boolean; booked: boolean; paid: string | null; held: boolean; down: string | null; out: boolean; fixed: string | null }
interface Credit { day: string; net: number; of: string | null }
interface Company { bills: Note[]; credits: Credit[]; wait: { net: number; ticked: boolean; accepted: boolean; down: string | null }; phone: { booked: boolean; came: string | null; down: string | null } }

/** What the books ought to say, from that: no entry, no key, no order of events. */
function recount(c: Company): Books {
  const o = empty(), put = (k: keyof Books, day: string, n: number) => { o[k][day.slice(0, 7)] = (o[k][day.slice(0, 7)] ?? 0) + n; };
  for (const c2 of c.credits) { put("vat", c2.day, -c2.net * 0.21); put("cost", c2.day, -c2.net); }
  for (const b of c.bills) {
    if (b.held || b.out || b.down === "before") continue;
    // An approved VAT correction stands on the day it was approved, for as long as the bill has the VAT it was made for.
    const vat = b.coded ? b.vat : 0, more = b.fixed ? b.net * 0.21 - b.vat : 0;
    put("vat", b.issued, vat); put("cost", b.issued, b.net);
    if (b.fixed) { put("vat", b.fixed, more); put("cost", b.fixed, -more); }
    if (b.down) { put("vat", b.down, -vat - more); put("cost", b.down, -b.net + more); }
    const end = b.down ?? b.paid; if (!b.due || !b.booked) continue;
    const since = `${Number(b.due.slice(0, 4)) + 1}${b.due.slice(4)}`; if (end !== null && end <= since) continue;
    let left = vat + more; const mine = c.credits.filter((x) => x.of === b.id).sort((x, y) => x.day.localeCompare(y.day));
    for (const x of mine) if (x.day <= since) left = Math.max(0, left - x.net * 0.21);
    put("vat", since, -left); put("1520", since, left);
    const again = (day: string, n: number) => { put("vat", day, n); put("1520", day, -n); left -= n; };
    for (const x of mine) if (x.day > since && (end === null || x.day <= end)) again(x.day, Math.min(left, x.net * 0.21));
    if (end !== null) again(end, left);
  }
  const w = c.wait, p = c.phone, on = "2026-12-15";
  if (w.accepted) { put("vat", on, w.net * 0.21); put("cost", on, w.net); if (w.down) { put("vat", w.down, -w.net * 0.21); put("cost", w.down, -w.net); } } else if (w.ticked && !w.down) { put("cost", on, w.net); put("1520", on, w.net * 0.21); put("2110", on, -w.net * 1.21); }
  if (p.came) { put("vat", on, 1_260); put("cost", on, 6_000); if (p.down) { put("vat", p.down, -1_260); put("cost", p.down, -6_000); } } else if (p.booked) { put("cost", on, 6_000); put("2110", on, -6_000); put("cost", "2027-01-01", -6_000); put("2110", "2027-01-01", 6_000); }
  return o;
}
/** What the ledger says, each month on its own. */
function books(w: World): Books {
  const o = empty();
  for (const r of w.db.prepare("SELECT substr(e.posting_date, 1, 7) AS m, l.account, l.vat_code AS code, l.vat_cents AS vat, l.debit_cents - l.credit_cents AS n FROM ledger_lines l JOIN ledger_entries e ON e.entry_id = l.entry_id").all() as { m: string; account: string; code: string | null; vat: number | null; n: number }[]) {
    if (r.code === "P21") o.vat[r.m] = (o.vat[r.m] ?? 0) + r.vat!;
    const k = r.account === "6900" || r.account === "6100" ? "cost" : r.account === "1520" || r.account === "2110" ? r.account : null; if (k) o[k][r.m] = (o[k][r.m] ?? 0) + r.n;
  }
  return o;
}
/** A closed month says what it said when it was closed. What changed in it since stands in the first month that is open, and nowhere else. */
function closed(want: Books, shut: { to: string; was: Books } | null): Books {
  if (!shut) return want;
  const o = empty(), first = new Date(Date.UTC(Number(shut.to.slice(0, 4)), Number(shut.to.slice(5, 7)), 1)).toISOString().slice(0, 7);
  for (const k of WHAT) {
    let late = 0; for (const [m, n] of Object.entries(want[k])) if (m <= shut.to) late += n; else o[k][m] = n;
    for (const [m, n] of Object.entries(shut.was[k])) if (m <= shut.to) { o[k][m] = n; late -= n; }
    if (late) o[k][first] = (o[k][first] ?? 0) + late;
  }
  return o;
}

const KW = "Kwartier Bouw B.V.", LOOK = [{ level: "review", code: "unusual_amount", detail: "" } as never];
/** One made-up company: fifteen days, an event a day. `closes`: months are closed on the way. */
async function live(seed: number, closes: boolean): Promise<void> {
  const roll = dice(seed), w = await emptyWorld(D), said: string[] = [];
  const bill = async (no: string, vendor: string, net: number, issued: string, due: string | null, vat = net * 0.21): Promise<Note> => ({ id: await w.file({ no, vendor, net, vat, issued, ...(due ? { due } : {}), vat_id: NL }), no, vendor, net, vat, issued, due, coded: true, booked: false, paid: null, held: false, down: null, out: false, fixed: null });
  // Two bills of one supplier whose numbers are the same once the dashes are gone, one of another supplier, a bill that came twice, one with VAT that is off, one to date again.
  const a = await bill("2025-1-11", KW, 100_000, "2025-11-15", "2025-12-15"), b = await bill("2025-11-1", KW, 60_000, "2025-11-20", "2025-12-20"), f = await bill("F2025-10", "Gevel B.V.", 40_000, "2025-12-02", "2026-01-31");
  const p1 = await bill("P-1", "Papier B.V.", 10_000, "2026-12-08", null), p2 = await bill("P-2", "Papier B.V.", 10_000, "2026-12-11", null), v = await bill("V-1", "Btw Fout B.V.", 100_000, "2026-12-08", null, 20_990), d = await bill("DT-1", "Datum B.V.", 30_000, "2026-12-11", null);
  w.db.prepare("INSERT INTO ap_codings (invoice_id, coding_json, source, status, model, coded_at) VALUES (?, ?, 'fallback', 'coded', NULL, '2026-12-08T00:00:00Z')").run(v.id, JSON.stringify({ source: "fallback", status: "coded", model: null, total_cents: 120_990, lines: [{ line_no: 1, description: "a", net_cents: 100_000, vat_cents: 20_990, account: "6900", cost_centre: "CC100", vat_code: "P21" }] }));
  const phones = [] as string[]; for (const m of ["09", "10", "11"]) phones.push((await bill(`WT-${m}`, "Waterlijn B.V.", 6_000, `2026-${m}-03`, null)).id);
  w.db.prepare("UPDATE ap_invoices SET gl_account = '6100' WHERE vendor = 'Waterlijn B.V.'").run();
  const waiting = await waits(w), noPhone = [{ kind: "missing", key: "phone", vendor: "Waterlijn B.V.", currency: "EUR", unsure: [], detail: { month: MONTH }, invoices: phones.map((id) => ({ id, no: "", date: null, cents: 7_260 })) }] as unknown as Parameters<typeof monthEnd>[2];
  const c: Company = { bills: [a, b, f, p1, p2, v, d], credits: [], wait: { net: 50_000, ticked: false, accepted: false, down: null }, phone: { booked: false, came: null, down: null } };
  const missing = () => (c.phone.came ? [] : noPhone), lineOf = (kind: string, id?: string) => monthEnd(w.db, MONTH, missing()).lines.find((l) => l.kind === kind && (!id || l.papers[0]?.id === id));
  const press = (now: Date, kind: string, answer: "book" | "leave" | "open", id?: string, invoices?: string[]): boolean => { const l = lineOf(kind, id); if (!l || (answer === "book" && !l.pick && !l.booking)) return false; pressMonthEnd(w.db, { month: MONTH, id: l.id, about: l.about, answer, by: "u", actor: "human", ...(invoices ? { invoices } : {}) }, missing(), now); return true; };
  const review = async (now: Date, action: string, note: Note): Promise<boolean> => {
    await reviewMonth(w.db, MONTH, { client: null, now: () => now, env: { KIT11_CONTROLLER_AGENT: "on" } });
    const of = (entry: number) => (w.db.prepare("SELECT source_key AS k FROM ledger_entries WHERE entry_id = ?").get(entry) as { k: string }).k.split("@")[0], standing = new Set(ledgerInvoices(w.db).map((i) => i.entry_id));
    const p = controllerProposals(w.db, MONTH).find((x) => x.status === "pending" && x.correction.action === action && standing.has(x.entry_id) && of(x.entry_id) === `ap-accrual|${note.id}`); if (!p) return false;
    decideProposal(w.db, p.id, "approve", "Ann", now); return true;
  };
  const old = [a, b, f], any = [a, b, f, p1, v, d], one = (from: Note[]): Note => from[roll(from.length)]!, ready = (n: Note) => !n.paid && !n.held && !n.down && !n.out;
  let shut: { to: string; was: Books } | null = null;
  const acts: [string, (day: string, now: Date) => boolean | Promise<boolean>][] = [
    ...[0, 1, 2].map((): [string, (day: string, now: Date) => boolean] => ["book VAT back", (_d, now) => { const n = one(old); return press(now, "vat_back", "book", n.id) && (n.booked = true); }]),
    ["take that back", (_d, now) => { const n = old.find((x) => x.booked); if (!n) return false; pressMonthEnd(w.db, { month: MONTH, id: `vat_back||${n.id}`, about: "", answer: "open", by: "u", actor: "human" }, missing(), now); n.booked = false; return true; }],
    ...[0, 1].map((): [string, (day: string, now: Date) => Promise<boolean>] => ["credit", async (today) => {
      // The number as the bill has it; written otherwise where it can only be the one; or a number that is two of them, which is nobody's until a person says so.
      const [credits, n] = ([["2025-1-11", a], ["2025-11-1", b], ["F 2025/10", f], ["2025 111", null]] as const)[roll(4)]!, net = [10_000, 20_000][roll(2)]!, day = roll(3) ? today : ["2026-02-10", "2026-12-15", "2026-12-28"][roll(3)]!;
      if (n && (!ready(n) || c.credits.filter((x) => x.of === n.id).reduce((s, x) => s + x.net, 0) + net > n.net)) return false;
      const id = await w.file({ no: `CN-${c.credits.length}`, vendor: n?.vendor ?? KW, net, vat: net * 0.21, issued: day, kind: "credit_note", credits, vat_id: NL, status: "needs_review" }); w.db.prepare("UPDATE ap_invoices SET credit_accepted_at = ? WHERE id = ?").run(`${today}T08:00:00Z`, id);
      c.credits.push({ day, net, of: n?.id ?? null }); return true; }]),
    ["correct", (_d, now) => { const n = one([a, b, d]), net = [80_000, 90_000, 120_000][roll(3)]!; if (!ready(n) || !n.coded || net === n.net || rebooked.has(n) || c.credits.some((x) => x.of === n.id)) return false; void now; amounts(w, n.id, net); n.net = net; n.vat = net * 0.21; return true; }],
    ["recode", (_d, now) => { const n = one([a, b]); if (!ready(n)) return false; recode(w, n.id, n.coded ? null : "P21", now); rebooked.add(n); n.coded = !n.coded; return true; }],
    ["pay", (day, now) => { const n = one(any); if (!ready(n)) return false; setStatus(w.db, n.id, "paid", "human", { paid_at: `${day}T10:00:00Z` }, now); n.paid = day; return true; }],
    ["bounce", (_d, now) => { const n = any.find((x) => x.paid); if (!n) return false; setStatus(w.db, n.id, "ready", "human", {}, now); n.paid = null; return true; }],
    ["hold", (_d, now) => { const n = one(any); if (!ready(n)) return false; setStatus(w.db, n.id, "needs_review", "system", { findings: LOOK }, now); return (n.held = true); }],
    ["let go", (_d, now) => { const n = any.find((x) => x.held); if (!n) return false; setStatus(w.db, n.id, "ready", "human", { findings: [] }, now); n.held = false; return true; }],
    ...[0, 1].map((): [string, (day: string, now: Date) => boolean] => ["turn down", (day, now) => { const n = one(any); if (n.paid || n.down || n.out) return false; setStatus(w.db, n.id, "rejected", "human", {}, now); n.down = n.held ? "before" : day; n.held = false; return true; }]),
    ["take the second one out", async (_d, now) => ready(p1) && ready(p2) && p1.net === p2.net && await review(now, "reverse_entry", p2) && (p2.out = true)],
    ["put it back", (_d, now) => { if (!p2.out) return false; recode(w, p2.id, "P21", now); p2.out = false; return true; }],
    ["correct the VAT", async (day, now) => { if (!ready(v) || v.fixed || v.vat === 21_000 || !await review(now, "adjust_vat", v)) return false; v.fixed = day; return true; }],
    ["the bill itself is corrected", () => { if (!ready(v) || v.vat === 21_000) return false; amounts(w, v.id, 100_000); v.vat = 21_000; v.fixed = null; return true; }],
    ["another date", () => { if (!ready(d)) return false; const day = ["2026-09-11", "2026-11-11", "2026-12-11", "2027-01-04"][roll(4)]!; if (day === d.issued) return false; w.db.prepare("UPDATE ap_invoices SET issue_date = ? WHERE id = ?").run(day, d.id); d.issued = day; return true; }],
    ["tick", (_d, now) => !c.wait.accepted && !c.wait.down && press(now, "supplier", "book", undefined, [waiting]) && (c.wait.ticked = true)],
    ["untick", (_d, now) => { if (!c.wait.ticked || c.wait.accepted || c.wait.down || !press(now, "supplier", roll(2) ? "leave" : "open")) return false; c.wait.ticked = false; return true; }],
    ["correct the one that waits", () => { if (c.wait.accepted || c.wait.down) return false; c.wait.net = [40_000, 50_000, 70_000][roll(3)]!; amounts(w, waiting, c.wait.net); return true; }],
    ["accept", (_d, now) => { if (c.wait.accepted || c.wait.down || roll(2)) return false; setStatus(w.db, waiting, "ready", "human", { findings: [] }, now); return (c.wait.accepted = true); }],
    ["turn down the one that waited", (day, now) => { if (c.wait.down || roll(2)) return false; setStatus(w.db, waiting, "rejected", "human", {}, now); c.wait.down = day; return true; }],
    ["book the phone bill", (_d, now) => press(now, "no_bill", "book") && (c.phone.booked = true)],
    ["it comes", async () => { if (c.phone.came || roll(2)) return false; const n = await bill("WT-12", "Waterlijn B.V.", 6_000, "2026-12-29", null); w.db.prepare("UPDATE ap_invoices SET gl_account = '6100' WHERE id = ?").run(n.id); c.phone.came = n.id; return true; }],
    ["it is turned down", (day, now) => { if (!c.phone.came || c.phone.down) return false; setStatus(w.db, c.phone.came, "rejected", "human", {}, now); c.phone.down = day; return true; }],
  ];
  const rebooked = new Set<Note>();
  if (closes) for (let i = 0; i < 2; i++) acts.push(["close", (day, now) => { const m = ["2025-12", "2026-11", "2026-12", "2027-01", "2027-02"][roll(5)]!; if (m >= day.slice(0, 7) || (shut && m <= shut.to)) return false; const was = books(w); closeMonth(w.db, m, "o", now); shut = { to: m, was }; return true; }]);
  w.sync(D);
  for (const day of DAYS) {
    const now = at(day), [what, act] = acts[roll(acts.length)]!; w.at(now);
    if (!await act(day, now)) continue;
    w.sync(now); expect(syncLedger(w.db, now), `seed ${seed}: a second sync has nothing to do`).toMatchObject({ posted: 0, reversed: 0 }); said.push(`${day} ${what}`);
    const have = books(w), plain = recount(c), why = `seed ${seed}: ${said.join(", ")}`;
    for (const m of ["2026-09", "2026-10", "2026-11"]) { plain.vat[m] = (plain.vat[m] ?? 0) + 1_260; plain.cost[m] = (plain.cost[m] ?? 0) + 6_000; }
    const want = closed(plain, shut);
    for (const k of WHAT) expect(nothing(have[k]), `${why}: ${k}`).toEqual(nothing(want[k]));
    // And box 5b as the page says it, each quarter on its own.
    for (const x of ["2025Q4", "2026Q3", "2026Q4", "2027Q1", "2027Q2"]) expect(q(w, x), `${why}: ${x}`).toBe(Object.entries(want.vat).filter(([m]) => quarterOf(`${m}-01`) === x).reduce((s, [, n]) => s + n, 0));
    for (const n of old) { const stands = (w.db.prepare("SELECT COUNT(*) AS n FROM ledger_entries e WHERE e.source_key LIKE ? AND NOT EXISTS (SELECT 1 FROM ledger_entries x WHERE x.reverses = e.entry_id)").get(`month-end|vat_back|vat_back||${n.id}%`) as { n: number }).n > 0; expect(lineOf("vat_back", n.id)?.state === "done", `${why}: a booking that stands is seen (${n.no})`).toBe(stands); }
  }
  expect(balanceSheet(w.db, "2027-12-31")["EUR"]!.balanced).toBe(true); expect(verifyLedger(w.db).ok).toBe(true); w.db.close();
}
describe("made-up companies, in any order, against a plain recount from the bills", () => {
  const LIVES = Number(process.env.MONTH_END_LIVES ?? 60), TEN = Array.from({ length: Math.ceil(LIVES / 10) }, (_x, i) => i), from = Number(process.env.MONTH_END_FROM ?? 0);
  it.each(TEN)("ten from %i0: each quarter's 5b, each month's cost, 1520 and 2110, after every event", async (n) => { for (let i = 0; i < 10; i++) await live(from + n * 10 + i + 1, false); }, 60_000);
  it.each(TEN)("ten more from %i0 with months closed on the way: each closed month stays, and the rest stands in the first open one", async (n) => { for (let i = 0; i < 10; i++) await live(from + 10_000 + n * 10 + i, true); }, 60_000);
});

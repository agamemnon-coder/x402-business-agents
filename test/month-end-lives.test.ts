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
import { verifyLedger } from "../src/ledger/core.js";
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

/** A small generator, so that a life that fails is the same one the next time. */
const dice = (seed: number) => { let s = seed >>> 0; return (n: number) => { s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0; return Math.floor((s / 2 ** 32) * n); }; };
const DAYS = ["2027-01-06", "2027-01-11", "2027-01-19", "2027-02-03", "2027-02-17", "2027-03-09", "2027-04-02", "2027-04-20", "2027-05-04", "2027-05-25", "2027-06-08", "2027-06-29"];
const quarterOf = (day: string) => `${day.slice(0, 4)}Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`;
interface Life { net: number; coded: boolean; booked: boolean; paid: string | null; credits: { day: string; vat: number; net: number }[]; wait: { net: number; ticked: boolean; accepted: boolean } }

/** What the quarters' box 5b and the months' cost ought to be, from the bills as they are: no entry, no order of events. */
function recount(l: Life): { vat: Record<string, number>; cost: Record<string, number> } {
  const vat: Record<string, number> = {}, cost: Record<string, number> = {}, put = (o: Record<string, number>, k: string, n: number) => { o[k] = (o[k] ?? 0) + n; };
  const claim = l.coded ? l.net * 0.21 : 0, year = "2026-12-15"; let left = claim;
  put(vat, "2025Q4", claim); put(cost, "2025-11", l.coded ? l.net : l.net);
  for (const c of l.credits) { put(vat, quarterOf(c.day), -c.vat); put(cost, c.day.slice(0, 7), -c.net); if (c.day <= year) left = Math.max(0, left - c.vat); }
  if (l.booked && left > 0 && !(l.paid !== null && l.paid <= year)) {
    put(vat, quarterOf(year), -left);
    for (const c of [...l.credits].sort((a, b) => a.day.localeCompare(b.day))) if (c.day > year && (l.paid === null || c.day <= l.paid)) { const x = Math.min(left, c.vat); put(vat, quarterOf(c.day), x); left -= x; }
    if (l.paid !== null) put(vat, quarterOf(l.paid), left);
  }
  if (l.wait.accepted) { put(vat, "2026Q4", l.wait.net * 0.21); put(cost, "2026-12", l.wait.net); } else if (l.wait.ticked) put(cost, "2026-12", l.wait.net);
  return { vat, cost };
}
const nothing = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).filter(([, n]) => n !== 0));
function books(w: World): { vat: Record<string, number>; cost: Record<string, number> } {
  const vat = Object.fromEntries(["2025Q4", "2026Q1", "2026Q2", "2026Q3", "2026Q4", "2027Q1", "2027Q2"].map((x) => [x, q(w, x)]));
  const cost = Object.fromEntries((w.db.prepare("SELECT substr(e.posting_date, 1, 7) AS m, SUM(l.debit_cents - l.credit_cents) AS n FROM ledger_lines l JOIN ledger_entries e ON e.entry_id = l.entry_id WHERE l.account = '6900' GROUP BY m").all() as { m: string; n: number }[]).map((r) => [r.m, r.n]));
  return { vat: nothing(vat), cost: nothing(cost) };
}
const total = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

/** One made-up life: twelve days, one event a day. `closes`: some months are closed on the way. */
async function live(seed: number, closes: boolean): Promise<void> {
  const roll = dice(seed), { w, id } = await old(), wait = await waits(w), said: string[] = [];
  const l: Life = { net: 100_000, coded: true, booked: false, paid: null, credits: [], wait: { net: 50_000, ticked: false, accepted: false } };
  const pressed = (kind: string, answer: "book" | "leave" | "open", now: Date, invoices?: string[]): boolean => { const x = line(w, kind); if (!x || (answer === "book" && !x.pick && !x.booking)) return false; press(w, kind, answer, invoices, now); return true; };
  const acts: [string, (day: string, now: Date) => boolean | Promise<boolean>][] = [
    ["book", (_d, now) => pressed("vat_back", "book", now) && (l.booked = true)], ["book", (_d, now) => pressed("vat_back", "book", now) && (l.booked = true)],
    ["take back", (_d, now) => { if (!l.booked) return false; pressMonthEnd(w.db, { month: MONTH, id: `vat_back||${id}`, about: "", answer: "open", by: "u", actor: "human" }, [], now); l.booked = false; return true; }],
    ["credit", async (d) => { const net = [10_000, 30_000, 60_000][roll(3)]!, day = roll(3) ? d : ["2026-02-10", "2026-12-15", "2026-12-28"][roll(3)]!; if (l.paid || l.credits.some((c) => c.day === day && c.net === net) || total(Object.fromEntries(l.credits.map((c, i) => [i, c.net]))) + net > l.net) return false;
      await credit(w, net, day); l.credits.push({ day, net, vat: net * 0.21 }); return true; }],
    ["correct", (_d, now) => { const net = [80_000, 100_000, 120_000][roll(3)]!; if (!l.coded || l.paid || net === l.net || l.credits.length) return false;
      setStatus(w.db, id, "needs_review", "human", { findings: [{ level: "review", code: "corrected", detail: "" } as never] }, now); w.sync(now); amounts(w, id, net); setStatus(w.db, id, "ready", "human", { findings: [] }, now); l.net = net; return true; }],
    ["recode", (_d, now) => { if (l.net !== 100_000 || l.paid) return false; recode(w, id, l.coded ? null : "P21", now); l.coded = !l.coded; return true; }],
    ["pay", (d, now) => { if (l.paid) return false; setStatus(w.db, id, "paid", "human", { paid_at: `${d}T10:00:00Z` }, now); l.paid = d; return true; }],
    ["bounce", (_d, now) => { if (!l.paid) return false; setStatus(w.db, id, "ready", "human", {}, now); l.paid = null; return true; }],
    ["tick", (_d, now) => !l.wait.accepted && pressed("supplier", "book", now, [wait]) && (l.wait.ticked = true)],
    ["untick", (_d, now) => { if (l.wait.accepted || !l.wait.ticked || !pressed("supplier", roll(2) ? "leave" : "open", now)) return false; l.wait.ticked = false; return true; }],
    ["correct the other", () => { if (l.wait.accepted) return false; l.wait.net = [40_000, 50_000, 70_000][roll(3)]!; amounts(w, wait, l.wait.net); return true; }],
    ["accept", (_d, now) => { if (l.wait.accepted || roll(3)) return false; setStatus(w.db, wait, "ready", "human", { findings: [] }, now); return (l.wait.accepted = true); }],
  ];
  if (closes) acts.push(["close", (d, now) => { const m = ["2026-11", "2026-12", "2027-01"][roll(3)]!; if (m >= d.slice(0, 7)) return false; const was = books(w), to = m; closeMonth(w.db, m, "o", now); shut.push({ to, was }); return true; }]);
  const shut: { to: string; was: ReturnType<typeof books> }[] = [];
  for (const day of DAYS) {
    const now = at(day), [what, act] = acts[roll(acts.length)]!; w.at(now);
    if (!await act(day, now)) continue;
    w.sync(now); w.sync(now); said.push(`${day} ${what}`);
    const have = books(w), want = recount(l), why = `seed ${seed}: ${said.join(", ")}`;
    if (!shut.length) expect({ vat: have.vat, cost: have.cost }, why).toEqual({ vat: nothing(want.vat), cost: nothing(want.cost) });
    // A closed month says what it said; what came after stands in the first open one, so the whole is right all the same.
    else { expect([total(have.vat), total(have.cost)], why).toEqual([total(want.vat), total(want.cost)]); for (const s of shut) for (const [m, n] of Object.entries(s.was.cost)) if (m <= s.to) expect(have.cost[m] ?? 0, `${why}; ${m} was closed`).toBe(n); }
    expect(line(w, "vat_back")?.state === "done", `${why}: a booking that stands is seen`).toBe(l.booked && !!have && (w.db.prepare("SELECT COUNT(*) AS n FROM ledger_entries e WHERE e.source_key LIKE 'month-end|vat_back|%' AND NOT EXISTS (SELECT 1 FROM ledger_entries x WHERE x.reverses = e.entry_id)").get() as { n: number }).n > 0);
  }
  expect(balanceSheet(w.db, "2027-12-31")["EUR"]!.balanced).toBe(true); expect(verifyLedger(w.db).ok).toBe(true); w.db.close();
}
describe("made-up lives, in any order, against a plain recount from the bills", () => {
  const LIVES = Number(process.env.MONTH_END_LIVES ?? 60), TEN = Array.from({ length: Math.ceil(LIVES / 10) }, (_x, i) => i);
  it.each(TEN)("ten lives from %i0: each quarter's 5b and each month's cost, after every event", async (n) => { for (let i = 0; i < 10; i++) await live(n * 10 + i + 1, false); }, 60_000);
  it.each(TEN)("ten more from %i0 with months closed on the way: a closed month stays, and the whole is right", async (n) => { for (let i = 0; i < 10; i++) await live(10_000 + n * 10 + i, true); }, 60_000);
});

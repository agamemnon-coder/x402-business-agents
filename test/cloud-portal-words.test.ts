// What the portal says about a payment, about Home's count and about the company's security (21 Dec 2026): the pages'
// own pure functions, run on made-up answers. A sent payment is never called paid, a refused one never looks signed, a
// stored key or hash never stands in a sentence, and only what a check says now is "on".
import { continuityOf } from "../cloud/src/continuity.js";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { drawNothingEarly } from "./support/pdfFrame.js";
import { consolePage } from "../cloud/src/console.js";
import { OUTSIDE_JS } from "../cloud/src/consolePaidElsewhere.js";
import { OWN_BANK_JS } from "../cloud/src/consoleOwnBank.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { HELD_JS } from "../cloud/src/consoleHeld.js";
import { PAYMENT_JS } from "../cloud/src/consolePayment.js";
import { FIX_JS } from "../cloud/src/consoleFix.js";
import { SECURITY_TOP_JS } from "../cloud/src/consoleSecurity.js";
import { UI_JS } from "../cloud/src/consoleUi.js";
import { NL_EXACT, NL_JS, NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { STOP_WORDS } from "../src/lib/stopWords.js";
import { TRACE_JS } from "../cloud/src/consoleTrace.js";
import { I18N_JS, MESSAGES } from "../src/ui/i18n.js";

type Row = { at: string; b: string; s: string; bad: boolean };
type Top = { open: { k: string; h?: string; p?: string; href?: string; at?: string }[]; sign: { h: string; p: string; on: boolean | null }[]; watch: { h: string; p: string; on: boolean | null; said?: string | null }[]; h: string; p: string };
interface Page {
  payState(i: object, p: object | null, twin?: boolean, bank?: string | null, eng?: object, th?: object): string; threadOf(i: object, x: object | null, o?: object): { steps: string[] }; happenedOf(i: object, evs: object[] | null, x: object | null): Row[]; whyOf(r: object): [string, string][]; moneyIn(s: string): string;
  homeCount(m: object, items: object[], stands?: Record<string, string>): { k: string | null; n: number; out: { id: string }[] }; wayRows(out: object[], at: object): { id: string }[]; fileRows(items: object[], at: object): { id: string }[]; securityTopOf(m: object, o: object): Top;
}
const CONSOLE = consolePage("n", { origin: "https://app.example", rpId: "app.example", engine: true } as never);
const page = (nl = false): Page => runInNewContext(
  `${I18N_JS};const toCents=(v)=>Math.round(Number(v)*100);
   const snWords=()=>({signed:'a passkey'});const ENG_ON=true,AWX_ON=false,ME=null,S=null;const today='2026-12-21';
   ${OWN_BANK_JS};${TODAY_JS};${HELD_JS};const nx=(s)=>s;${OUTSIDE_JS};${PAYMENT_JS};${FIX_JS};${UI_JS};${TRACE_JS};${SECURITY_TOP_JS};${/const whoSaid=.*/.exec(CONSOLE)![0]};${/const stWord=.*/.exec(CONSOLE)![0]};({payState,threadOf,happenedOf,whyOf,moneyIn,homeCount,wayRows,fileRows,securityTopOf})`,
  { L: { lang: nl ? "nl" : "en", m: MESSAGES[nl ? "nl" : "en"], data: {} }, Intl, Date, setTimeout, document: { addEventListener: () => undefined }, addEventListener: () => undefined, el: () => ({}), ic: () => ({}) }) as Page;
const P = page(), H = "a".repeat(64);
const inv = (o: object = {}) => ({ id: "AP-0001", vendor: "Bergtex Textil GmbH", invoice_no: "BER-1", currency: "EUR", total: "491.81", status: "ready", findings: [], unsettled: [], ...o });

describe("where the money is, in one sentence", () => {
  it("a sent payment is not a paid one, and an approved one waits", () => {
    expect(P.payState(inv({ status: "paid", paid_at: "2026-12-21T21:53:00Z" }), null, false, "simulated")).toMatch(/^Paid on .*stand-in bank inside Purser\.$/);
    const i = inv({ status: "waiting_cfo", proposal_id: "P-1" }), p = { id: "P-1", status: "EXECUTED" }, row = { direction: "out", moved: false, status: "SENT", invoice: { ap_id: i.id }, approval: { proposal_id: "P-1" } };
    const sent = P.payState(i, p, false, null, {}, P.threadOf(i, row, { pr: p }));
    expect(P.payState(i, p), "without its row nobody knows").toMatch(/^Unknown\. Look at the bank/);
    expect(sent).toMatch(/Sent, waiting for the bank/);
    expect(sent).not.toMatch(/\bPaid\b/);
    expect(P.payState(inv({ status: "waiting_cfo" }), { status: "PENDING_APPROVAL" })).not.toMatch(/Sent|Paid/);
  });
  it("signed and standing still: the head says why and never that it only waits before it is sent", () => {
    const i = inv({ status: "waiting_cfo", proposal_id: "P-1" }), p = { id: "P-1", status: "APPROVED", terms_sha256: H, signed_note: {} }, wait = { waiting: [{ proposal_id: "P-1", not_before: "2026-12-21T10:10:00Z" }], held: [] };
    for (const [Q, say, held, stop, over, paid] of [[P, "Signed. It waits before it is sent.", /once more/, /All payments are stopped/, /pilot ends before/, /was paid before\. Nothing was sent this time\.$/],
      [page(true), page(true).payState(i, p), /nog een keer/, /Alle betalingen staan nu stil/, /pilot stopt voordat/, /al eerder betaald\. Er is nu niets verstuurd\.$/]] as const) {
      expect(Q.payState(i, p, false, null, { cancel_window: wait })).toBe(say);
      expect(Q.payState(i, p, false, null, { cancel_window: { waiting: [], held: [{ proposal_id: "P-1", state: "held" }] } })).toMatch(held);
      expect(Q.payState(i, { ...p, blocked: { check: "already_paid" } }, false, null, { cancel_window: { waiting: [], held: [] } })).toMatch(paid);
      expect(Q.payState(i, { ...p, blocked: { check: "payout_underway" } }, false, null, {})).toMatch(/already under way\. Nothing was sent|loopt al een betaling voor deze factuur\. Er is nu niets/);
      // Found in a batch at Airwallex that the ledger does not hold: which one, and what to do; never that it is under way, or that nothing was paid.
      const at = Q.payState(i, { ...p, blocked: { check: "paid_before_restore", in_batch: "btr_7" } }, false, null, {}); expect(at).toMatch(/batch btr_7 (at|bij) Airwallex.*(Cancel this payment first|Annuleer eerst deze betaling)/); expect(at).not.toMatch(/under way|loopt al|[Nn]othing was|niets (betaald|verstuurd)/);
      // The CFO's stop, a person's, and an alarm's pause: none of them lets it out, so none of them names a time.
      for (const on of [{ emergency_stop: { on: true } }, { person_stop: { id: "PS-1", at: "2026-12-21T10:00:00Z" } }, { alarm_pause: { until: "2026-12-21T11:00:00Z" } }]) expect(Q.payState(i, p, false, null, { ...on, cancel_window: wait })).toMatch(stop);
      // A pause that ends by itself before the waiting time does, or as it does: it goes out at that time. One minute longer: not.
      for (const until of ["2026-12-21T10:00:00Z", "2026-12-21T10:10:00Z"]) expect(Q.payState(i, p, false, null, { alarm_pause: { until }, cancel_window: wait })).toBe(say);
      expect(Q.payState(i, p, false, null, { alarm_pause: { until: "2026-12-21T10:11:00Z" }, cancel_window: wait })).toMatch(stop);
      // Never over a stop a person made, and never where no time is known.
      expect(Q.payState(i, p, false, null, { alarm_pause: { until: "2026-12-21T10:00:00Z" }, person_stop: { id: "PS-1" }, cancel_window: wait })).toMatch(stop);
      expect(Q.payState(i, p, false, null, { alarm_pause: { until: "2026-12-21T10:00:00Z" } })).toMatch(stop);
      expect(Q.payState(i, p, false, null, { pilot_ends_at: "2026-12-21T10:05:00Z", cancel_window: wait })).toMatch(over);
      // A batch's line stands with its batch.
      expect(Q.payState(i, { ...p, id: "P-1", batch: "P-9" }, false, null, { cancel_window: { waiting: [], held: [{ proposal_id: "P-9", state: "held" }] } })).toMatch(held);
    }
    // One nobody signed says none of this, whatever is stopped.
    expect(P.payState(i, { ...p, status: "PENDING_APPROVAL" }, false, null, { emergency_stop: { on: true } })).toBe(P.payState(i, { ...p, status: "PENDING_APPROVAL" }));
  });
  it("the thread: signed is signed, and what it waits for next is never done; the head says what that is", () => {
    const i = inv({ status: "waiting_cfo", updated_at: "2026-12-21", proposal_id: "P-1" }), sig = { id: "P-1", status: "APPROVED", terms_sha256: H, signed_note: {} };
    const at = (pr: object) => P.threadOf(i, null, { pr }).steps.slice(2, 4), says = (Q: Page, pr: object, eng: object = {}) => Q.payState(i, pr, false, null, eng);
    expect(at({ id: "P-1", status: "PENDING_APPROVAL" })).toEqual(["wait", "next"]);
    expect(at(sig)).toEqual(["done", "next"]);
    expect(at({ ...sig, blocked: { check: "eur_floor" } })).toEqual(["done", "next"]);
    expect(at({ ...sig, status: "EXECUTED" }), "its row was not read").toEqual(["done", "unknown"]);
    const sent = { direction: "out", moved: false, status: "SENT", invoice: { ap_id: i.id }, approval: { proposal_id: "P-1" } };
    expect(P.threadOf(i, sent, { pr: { ...sig, status: "EXECUTED" } }).steps.slice(2, 4)).toEqual(["done", "bank"]);
    expect([says(P, sig), says(P, { ...sig, status: "EXECUTED" }), P.payState(i, { ...sig, status: "EXECUTED" }, false, null, {}, P.threadOf(i, sent, { pr: { ...sig, status: "EXECUTED" } })), says(P, { ...sig, kind: "bank_file_payment" })]).toEqual(["Signed. It waits before it is sent.", expect.stringMatching(/^Unknown\. Look at the bank/), expect.stringMatching(/Sent, waiting for the bank/), "Signed. Its file is made when the cancel window ends."]);
  });
  it("a refusal on a Dutch page is in Dutch, or says that its reason stands in English", () => {
    const r = (refused: string) => ({ currency: "EUR", funding: { balance: "1.00", floor: "0" }, rail: { method: "SWIFT" }, rule: {}, refused });
    const last = (Q: Page, s: string) => Q.whyOf(r(s)).at(-1);
    expect(last(P, STOP_WORDS)![1]).toMatch(/^The CFO pulled the emergency stop/);
    expect(new Function("L", "NL", `${NL_JS};return nx`)({ x: NL_EXACT, p: NL_PATTERNS }, true)(STOP_WORDS)).toMatch(/^de CFO trok de noodstop/);
    expect(last(page(true), "some words nobody translated")![1]).toMatch(/^Een controle hield hem tegen .* in het Engels/);
  });
  it("a held one says why", () => {
    expect(P.payState(inv({ status: "blocked", findings: [{ code: "possible_fraud", level: "block", signals: [{ code: "bank_details_changed" }] }] }), null)).toMatch(/[Bb]ank account differs/);
  });
});

describe("what happened, from the engine's own events", () => {
  const ev = (event: string, subject: string, fields: object = {}, ts = "2026-12-21T10:00:00Z") => ({ event, subject, fields, ts });
  it("a signed payment: taken in, checked, asked, signed, paid once", () => {
    const rows = P.happenedOf(inv({ status: "paid", proposal_id: "P-1" }), [
      ev("ap.received", "AP-0001", { source: "email", status: "ready" }), ev("proposal.created", "P-1"), ev("proposal.approved", "P-1", { method: "passkey" }),
      ev("proposal.executed", "P-1", { status: "PAID" }), ev("ap.status", "AP-0001", { status: "paid", from: "waiting_cfo" }), ev("proposal.approved", "P-9", { method: "passkey" }),
    ], { proposal: { id: "P-1", status: "EXECUTED" }, alone_limit: null });
    expect(rows).toHaveLength(5);
    expect(rows.some((r) => r.bad)).toBe(false);
    expect(rows.filter((r) => /^Paid/.test(r.b))).toHaveLength(1);
  });
  // Review of 22 Dec 2026, finding 7: the approval within the limit was told as the payment, one step early.
  it("approved within the limit is not paid: only the bank's own answer says paid", () => {
    for (const nl of [false, true]) {
      const paid = nl ? /betaal/i : /\bpaid\b/i, run = (end: object[]) => page(nl).happenedOf(inv({ status: "ready", proposal_id: "P-1" }), [ev("ap.received", "AP-0001", { status: "ready" }), ev("proposal.within_limit", "P-1"), ...end], null);
      const waits = run([]), failed = run([ev("proposal.executed", "P-1", { status: "FAILED" })]), done = run([ev("proposal.executed", "P-1", { status: "PAID" })]);
      expect(waits.at(-1)!.b).toMatch(nl ? /goed binnen de limiet, zonder handtekening/ : /approved it within the limit, without a signature/);
      expect(waits.some((r) => paid.test(r.b))).toBe(false);
      expect(failed.at(-1)).toMatchObject({ bad: true });
      expect(failed.slice(0, -1).some((r) => paid.test(r.b))).toBe(false);
      expect(done.filter((r) => paid.test(r.b))).toHaveLength(1);
    }
  });
  it("a rejected one never says it was signed or paid", () => {
    const rows = P.happenedOf(inv({ status: "rejected", proposal_id: "P-1" }), [ev("ap.received", "AP-0001", { status: "ready" }), ev("proposal.created", "P-1"), ev("proposal.rejected", "P-1")], null);
    expect(rows.at(-1)).toMatchObject({ bad: true });
    expect(rows.map((r) => r.b).join(" ")).not.toMatch(/[Ss]igned (with|by)|^Paid/);
  });
  it("one an owner rejected as a copy ends with that, not with the hold before it", () => {
    const got = ev("ap.received", "AP-0001", { status: "blocked" }), no = ev("ap.status", "AP-0001", { status: "rejected", from: "blocked" });
    const rows = P.happenedOf(inv({ status: "rejected" }), [got, ev("ap.status", "AP-0001", { status: "blocked" }), no], null);
    expect(rows.at(-1)).toMatchObject({ bad: true, b: expect.stringMatching(/[Rr]ejected/) });
    // A rejected payment says it once.
    expect(P.happenedOf(inv({ status: "rejected", proposal_id: "P-1" }), [got, ev("proposal.rejected", "P-1"), no], null).filter((r) => /[Rr]ejected|said no|No\b/.test(r.b))).toHaveLength(1);
  });
  it("a company's own bill held for its real account says that, never \"Blocked\"; one with something wrong keeps its reason", () => {
    const evs = [ev("ap.received", "AP-0001", { status: "blocked" }), ev("ap.status", "AP-0001", { status: "blocked", from: "needs_vendor" })];
    const f = (...codes: string[]) => codes.map((code) => ({ code, level: "block" }));
    const own = P.happenedOf(inv({ status: "blocked", findings: f("new_supplier", "sandbox_real_iban") }), evs, null);
    expect(own.at(-1)).toMatchObject({ b: "Purser stopped it", s: "A pilot never pays a real bank account." });
    expect(own.map((r) => r.b + r.s).join(" ")).not.toMatch(/Blocked/);
    // Checked, and the company's to pay at its own bank: not held, and not in red.
    for (const [nl, said] of [[false, "Purser does not pay this one"], [true, "Deze betaalt Purser niet"]] as const) for (const at of [evs, null]) {
      const row = page(nl).happenedOf(inv({ status: "blocked", received_at: "2026-11-01T09:00:00.000Z", findings: f("new_supplier", "sandbox_real_iban"), own: { say: "pay" } }), at, null).at(-1)!;
      expect([row.b, row.bad]).toEqual([said, false]);
    }
    expect(P.happenedOf(inv({ status: "blocked", findings: f("new_supplier", "sandbox_real_iban"), own: { say: "check" } }), evs, null).at(-1)).toMatchObject({ b: "Purser stopped it", bad: true });
    const bad = P.happenedOf(inv({ status: "blocked", findings: f("bank_details_changed", "sandbox_real_iban") }), evs, null).map((r) => r.s).join(" ");
    expect(bad).toMatch(/differs/); expect(bad).not.toMatch(/real bank account/);
    // Any other company's stopped invoice says so.
    expect(P.happenedOf(inv({ status: "blocked", findings: f("bank_details_changed") }), evs, null).map((r) => r.b).join(" ")).toMatch(/Now: Stopped/);
  });
  it("a person's correction is a line of its own, with the fields and never a value", () => {
    const rows = P.happenedOf(inv({ status: "needs_review", findings: [] }), [ev("ap.received", "AP-0001", { status: "ready" }), ev("ap.corrected", "AP-0001", { fields: "total,iban" })], null);
    expect(rows.at(-1)).toMatchObject({ b: "Corrected what was read", s: "Changed: total, bank account (IBAN).", bad: false });
  });
  it("another invoice's events are left out", () => {
    expect(P.happenedOf(inv(), [ev("ap.received", "AP-0002", { status: "ready" }), ev("proposal.executed", "P-7", { status: "PAID" })], null)).toEqual([]);
  });
});

describe("why it was paid this way, in sentences", () => {
  const record = (o: object = {}) => ({
    outcome: "executed", currency: "EUR", funding: { account: "acct_1", balance: "35000.00", floor: "25000.00", conversion: null }, rail: { method: "SWIFT", clearing: null, to: "", fee_held: "EUR 20.00", fee_charged: "EUR 13.40" },
    rule: { key: "ap.alone_eur", value: "", policy_version: 1, policy_sha256: H, by_code: false, note: null }, approval: { decision: "APPROVED", by: "Nora Veld (owner)", method: "passkey", at: "2026-12-21T21:53:00Z", terms_sha256: H }, transfer: null, replacement: null, refused: null, ...o });
  it("writes amounts as the page does, and no key, hash or account", () => {
    const text = P.whyOf(record()).map((x) => x.join(" ")).join("\n");
    expect(text).toContain("€35,000.00");
    expect(text).toContain("Nora Veld approved the exact terms with a passkey (Face ID)");
    expect(text).not.toMatch(/EUR \d|ap\.alone_eur|acct_|[0-9a-f]{8}/);
    expect(P.moneyIn("EUR 35000.00 of USD 12")).toBe("€35,000.00 of $12.00");
  });
  it("a payment Purser's code paid within the limit names nobody, and drops the rule's key", () => {
    const w = P.whyOf(record({ rule: { key: "ap.alone_eur", value: "500.00", policy_version: 1, policy_sha256: H, by_code: true, note: "within EUR 500.00 (ap.alone_eur)" } }));
    expect(w.map((x) => x[1]).join(" ")).not.toMatch(/Nora|ap\./);
    expect(w[2]![1]).toContain("€500.00");
  });
  it("one that was refused says nobody approved it", () => {
    const w = P.whyOf(record({ outcome: "refused", approval: null, refused: "the terms changed after the signature" }));
    expect(w.at(-1)).toEqual([expect.any(String), "The terms changed after the signature."]);
    expect(w.map((x) => x[1]).join(" ")).not.toContain("approved the exact terms");
  });
  it("is in Dutch on a Dutch page", () => {
    expect(page(true).whyOf(record()).map((x) => x[1]).join(" ")).toMatch(/€\u00a035\.000,00/);
  });
});

describe("Home's one number", () => {
  const items = [inv({ status: "waiting_cfo" }), inv({ status: "waiting_cfo" }), inv({ status: "blocked" }), inv(), inv({ status: "paid" })];
  it("is what this person can act on: signing first, then the held ones, then the ready ones", () => {
    expect(P.homeCount({ scopes: ["admin", "ap"], approves: true }, items)).toMatchObject({ k: "sign", n: 2 });
    expect(P.homeCount({ scopes: ["admin", "ap"], approves: true }, [inv({ id: "AP-1", status: "waiting_cfo" }), inv({ id: "AP-2", status: "waiting_cfo" })], { "AP-1": "signed" }), "one already signed is not asked again").toMatchObject({ k: "sign", n: 1 });
    expect(P.homeCount({ scopes: ["ap"] }, items), "who may not approve is not asked to sign").toMatchObject({ k: "held", n: 1 });
    expect(P.homeCount({ scopes: ["read"] }, items), "who only reads has nothing to do").toMatchObject({ k: null, n: 0 });
    expect(P.homeCount({ scopes: ["admin"], approves: true }, [])).toMatchObject({ k: null, n: 0 });
  });
  it("counts a decided payment only for who can do something about it", () => {
    const one = [inv({ id: "AP-1", status: "waiting_cfo" })];
    const cfo = { scopes: ["read", "approve"], approves: "cfo" }, owner = { scopes: ["read", "admin"], approves: null }, sole = { scopes: ["read", "admin", "approve"], approves: "owner_without_cfo" }, clerk = { scopes: ["read", "ap"], approves: null }, viewer = { scopes: ["read"], approves: null };
    const n = (stand: string) => [cfo, owner, sole, clerk, viewer].map((m) => P.homeCount(m, one, { "AP-1": stand }).n);
    for (const s of ["signed", "alone", "running", "file"]) expect(n(s), s).toEqual([0, 0, 0, 0, 0]);
    expect(n("no_channel"), "who approves lets it go").toEqual([1, 0, 1, 0, 0]);
    expect(n("guard"), "an owner decides, not the CFO").toEqual([0, 1, 1, 0, 0]);
    expect(n("blocked"), "who approves, and an owner who may try it again").toEqual([1, 1, 1, 0, 0]);
    expect(n("unfinished"), "whoever approves or does the invoices looks at the bank").toEqual([1, 1, 1, 1, 0]);
    expect(n("refused_there"), "and at Airwallex").toEqual([1, 1, 1, 1, 0]);
  });
});

describe("a payment signed for a file of the company's own bank, on Home", () => {
  it("stands under its own heading, in its waiting time and once the file is made, and never under On its way", () => {
    const items = [inv({ id: "AP-1", status: "waiting_cfo" }), inv({ id: "AP-2", status: "waiting_cfo" }), inv({ id: "AP-3", status: "bank_file", own_bank: { state: "filed" } }), inv({ id: "AP-4", status: "bank_file", own_bank: { state: "booked" } })];
    const at = { "AP-1": "file", "AP-2": "signed" }, Q = P.homeCount({ scopes: ["admin"], approves: true }, items, at);
    expect(P.wayRows(Q.out, at).map((i) => i.id)).toEqual(["AP-2"]);
    expect(P.fileRows(items, at).map((i) => i.id)).toEqual(["AP-1", "AP-3"]);
    expect(Q.n, "nobody is asked to do anything about it").toBe(0);
  });
});

describe("the Security centre's first part", () => {
  const me = { user: { id: "u1" }, scopes: ["admin", "approve"], approves: true };
  const fine = { engine: { my_passkey: true, passkeys: [{}], emergency_stop: { on: false } }, alerts: { targets: [{}], channels: {} }, health: { sanctions: { ok: true, age_days: 0, status: "ok" } }, posture: { findings: [], integrity: [] } };
  it("a company with everything set has nothing open", () => {
    expect(P.securityTopOf(me, fine).open).toEqual([]);
  });
  it("a new company is asked for a passkey and a channel: things to set up, not alarms", () => {
    const T = P.securityTopOf(me, { ...fine, engine: { ...fine.engine, my_passkey: false, passkeys: [] }, alerts: { targets: [], channels: {} } });
    expect(T.open.map((o) => o.k)).toEqual(["p_none", "p_tell"]);
    expect(T.sign[0]!.on).toBe(false);
  });
  it("a key of a kind reported unsafe is named, with the way to what to do", () => {
    const off = continuityOf([{ id: "u1", display_name: "Carla", role: "owner" }], [{ credential_id: "k", label: "Carla", person: "u1", cooling_until: null, model_stopped: { model: "Bad Key 5", status: "REVOKED" } }], { hasCfo: false });
    const T = P.securityTopOf(me, { ...fine, engine: { ...fine.engine, continuity: off } });
    expect(T.open).toEqual([{ k: "p_one", h: "The key “Carla” is no longer safe", p: "Its kind is on the FIDO Alliance's list of unsafe keys. It signs nothing any more. Settings says what to do.", href: "#/settings?at=continuity" }]);
  });
  it("a finding is named in words, the platform's own record is not counted, and an old list is off", () => {
    const f = (id: string, layer = "runtime") => ({ id, layer, severity: "critical", title: "raw title" });
    // A health page that could not read the list says nothing about it: no "out of date", and no line that it is on.
    const unread = P.securityTopOf(me, { ...fine, health: { sanctions: { ok: false, age_days: null, status: "unknown" } } });
    expect(JSON.stringify(unread)).not.toMatch(/sanctions list/i);
    const T = P.securityTopOf(me, { ...fine, health: { sanctions: { ok: false, age_days: 9, status: "stale" } }, posture: { findings: [f("runtime:integrity_alarms"), f("repo:x", "repository")], integrity: ["audit_checkpoint_reset"] } });
    expect(T.open.map((o) => o.k)).toEqual(["p_list", "p_find"]);
    expect(T.open[1]!.h).toBeTruthy();
    expect(`${T.open[1]!.h} ${T.open[1]!.p}`).not.toMatch(/raw title|audit_checkpoint_reset|integrity_alarms/);
    expect(T.watch.find((w) => w.on === false)).toBeTruthy();
  });
  it("an answer that did not come claims nothing", () => {
    expect(P.securityTopOf(me, {})).toMatchObject({ sign: [], watch: [] });
  });
  it("a payment pause after an alarm is said, with its end", () => {
    const [first] = P.securityTopOf(me, { ...fine, engine: { ...fine.engine, alarm_pause: { id: "x", until: "2026-12-21T22:00:00Z" } } }).open;
    expect(first).toMatchObject({ k: "p_pause", p: expect.stringMatching(/\d\d:00\. An owner/) });
    // No supplier's account can be read at Airwallex: one sentence, whatever the number of bills (24 Dec 2026).
    const unread = P.securityTopOf(me, { ...fine, engine: { ...fine.engine, payees_unreadable: { since: "2026-12-24T09:30:00Z", payees: 3 } } }).open;
    expect(unread).toHaveLength(1);
    expect(unread[0]).toMatchObject({ k: "p_read", p: expect.stringContaining("Most likely something changed or broke at Airwallex"), href: "#/invoices" });
  });
  it("a stopped company says so first", () => {
    expect(P.securityTopOf(me, { ...fine, engine: { ...fine.engine, emergency_stop: { on: true } } }).open[0]!.k).toBe("p_stop");
  });
});

describe("the invoice as received", () => {
  it("goes to its frame only once it is on screen, and a file that can't be drawn leaves one line, no empty box", async () => {
    expect(await drawNothingEarly()).toEqual({ beforeSeen: 0, afterSeen: 1, twice: 1, failed: ["cs.not_drawn"] });
  });
});

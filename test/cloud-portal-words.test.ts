// What the portal says about a payment, about Home's count and about the company's security (21 Dec 2026): the pages'
// own pure functions, run on made-up answers. A sent payment is never called paid, a refused one never looks signed, a
// stored key or hash never stands in a sentence, and only what a check says now is "on".
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { drawNothingEarly } from "./support/pdfFrame.js";
import { OWN_BANK_JS } from "../cloud/src/consoleOwnBank.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { PAYMENT_JS } from "../cloud/src/consolePayment.js";
import { SECURITY_TOP_JS } from "../cloud/src/consoleSecurity.js";
import { I18N_JS, MESSAGES } from "../src/ui/i18n.js";

type Row = { at: string; b: string; s: string; bad: boolean };
type Top = { open: { k: string; h?: string; p?: string; href?: string; at?: string }[]; sign: { h: string; p: string; on: boolean | null }[]; watch: { h: string; p: string; on: boolean | null; said?: string | null }[]; h: string; p: string };
interface Page {
  payState(i: object, p: object | null, twin?: boolean, bank?: string | null): string; happenedOf(i: object, evs: object[] | null, x: object | null): Row[]; whyOf(r: object): [string, string][]; moneyIn(s: string): string;
  homeCount(m: object, items: object[], stands?: Record<string, string>): { k: string | null; n: number }; securityTopOf(m: object, o: object): Top;
}
const page = (nl = false): Page => runInNewContext(
  `${I18N_JS};const readIsAi=(r)=>/^claude/.test(String(r||''));const toCents=(v)=>Math.round(Number(v)*100);
   const snWords=()=>({signed:'a passkey'});const ENG_ON=true,AWX_ON=false,ME=null,S=null;const today='2026-12-21';
   ${OWN_BANK_JS};${TODAY_JS};${PAYMENT_JS};${SECURITY_TOP_JS};({payState,happenedOf,whyOf,moneyIn,homeCount,securityTopOf})`,
  { L: { lang: nl ? "nl" : "en", m: MESSAGES[nl ? "nl" : "en"], data: {} }, Intl, Date, setTimeout, el: () => ({}), ic: () => ({}) }) as Page;
const P = page(), H = "a".repeat(64);
const inv = (o: object = {}) => ({ id: "AP-0001", vendor: "Bergtex Textil GmbH", invoice_no: "BER-1", currency: "EUR", total: "491.81", status: "ready", findings: [], ...o });

describe("where the money is, in one sentence", () => {
  it("a sent payment is not a paid one, and an approved one waits", () => {
    expect(P.payState(inv({ status: "paid", paid_at: "2026-12-21T21:53:00Z" }), null, false, "simulated")).toMatch(/^Paid on .*stand-in bank inside Purser\.$/);
    const sent = P.payState(inv({ status: "waiting_cfo" }), { status: "EXECUTED" });
    expect(sent).toMatch(/Sent, waiting for the bank/);
    expect(sent).not.toMatch(/\bPaid\b/);
    expect(P.payState(inv({ status: "waiting_cfo" }), { status: "PENDING_APPROVAL" })).not.toMatch(/Sent|Paid/);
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
    for (const s of ["signed", "alone", "running"]) expect(n(s), s).toEqual([0, 0, 0, 0, 0]);
    expect(n("no_channel"), "who approves lets it go").toEqual([1, 0, 1, 0, 0]);
    expect(n("guard"), "an owner decides, not the CFO").toEqual([0, 1, 1, 0, 0]);
    expect(n("blocked"), "who approves, and an owner who may try it again").toEqual([1, 1, 1, 0, 0]);
    expect(n("unfinished"), "whoever approves or does the invoices looks at the bank").toEqual([1, 1, 1, 1, 0]);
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
  it("a finding is named in words, the platform's own record is not counted, and an old list is off", () => {
    const f = (id: string, layer = "runtime") => ({ id, layer, severity: "critical", title: "raw title" });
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
    expect(first).toMatchObject({ k: "p_pause", p: expect.stringContaining("22:00 UTC") });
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

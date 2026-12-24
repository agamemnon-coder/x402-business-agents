// The page "Who decided this" and the worst-case screen, as the console draws them (24 Dec 2026, cloud/src/consoleDecision.ts,
// cloud/src/worstCaseView.ts). The refusals first: a missing fact is said to be missing, never filled in; nobody is named as
// having signed a payment code let go; the screens hold no way to approve, pay or send.
import { describe, expect, it } from "vitest";
import { CASES_JS } from "../cloud/src/consoleCases.js";
import { DECISION_JS } from "../cloud/src/consoleDecision.js";
import { RESPONSIBLE_JS } from "../cloud/src/consoleResponsible.js";
import { WORST_JS } from "../cloud/src/worstCaseView.js";
import type { PaymentDecision } from "../src/decision/record.js";
import type { WorstCase } from "../src/policy/worstCase.js";

const load = (nl: boolean) => new Function("NL", `const vxw=(W,k,v)=>{let s=(W[NL?'nl':'en']||{})[k]??W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};${DECISION_JS};${WORST_JS};return {lines:(d)=>decisionLines(d,dcw,(c,v)=>c+' '+v,(x)=>x.slice(0,10)),worstLines,worstMore,worstQuery,worstPractice,sealState}`)(nl) as {
  lines(d: PaymentDecision): [string, string[]][]; worstLines(w: WorstCase | null, nl: boolean): string[]; worstMore(a: WorstCase | null, b: WorstCase | null): boolean; worstQuery(c: { key: string; to: string }[]): string; worstPractice(nl: boolean): string; sealState(f: unknown): string;
};
const none: PaymentDecision = {
  format: "purser.payment-decision/v1", payment: { proposal_id: "P-1", payee: null, amount: null, currency: null, reference: null, terms_sha256: "a" }, read: [], proposed: null, checked: [], people: [],
  limit: { state: "not_recorded", amount: null, currency: null, how: null, set_by: null, set_at: null, change: null, rows: [] },
  decided: { by: "code", who: null, method: null, rule: null, policy_version: null, release: null, at: "2026-12-24T10:00:00Z", rows: [3] }, bank: [], not_recorded: ["reader", "limit", "bank"],
};
const said = (d: PaymentDecision, nl = false) => load(nl).lines(d).map(([k, v]) => `${k}: ${v.join(" ")}`).join("\n");

describe("who decided this, on the page", () => {
  it("says what is missing and names nobody", () => {
    const s = said(none);
    expect(s).toContain("Read: not recorded");
    expect(s).toContain("Nobody signed this payment. Purser's code let it go within a limit; who set that limit is not recorded.");
    expect(s).toContain("Not recorded: what read the invoice who set the limit the bank's answer");
    expect(s).not.toMatch(/null|undefined|\{/);
    expect(said(none, true)).toContain("Niemand tekende voor deze betaling.");
  });
  it("a payment within a limit names who set it and when; a default limit names nobody", () => {
    const limit = { state: "set" as const, amount: "500.00", currency: "EUR", how: "signed" as const, set_by: "The CFO", set_at: "2026-12-01T09:00:00Z", change: "P-0", rows: [1, 2] };
    expect(said({ ...none, limit })).toContain("Nobody signed this payment. It was within the limit that The CFO set on 2026-12-01.");
    expect(said({ ...none, limit: { ...limit, how: "test_default", set_by: null } })).toContain("which nobody signed either");
  });
  it("a correction and a cleared hold name the person, with what was read before and after", () => {
    const people = [
      { what: "ap.corrected", of: "AP-1", by: "Nora Veld", note: null, fields: [{ field: "total", from: "100.00", to: "1000.00" }], at: "2026-12-24T10:00:00Z", row: 2 },
      { what: "ap.hold_cleared", of: "AP-1", by: null, note: "Called them", fields: [], at: "2026-12-24T11:00:00Z", row: 3 },
    ];
    expect(said({ ...none, people })).toContain("Nora Veld corrected what was read on 2026-12-24. total: from 100.00 to 1000.00.");
    expect(said({ ...none, people })).toContain("not recorded ended a hold on 2026-12-24. Their note: Called them");
    expect(said({ ...none, people }, true)).toContain("Nora Veld verbeterde wat was gelezen");
  });
  it("a file made for the bank is never called the bank's answer; a statement line is", () => {
    const b = { from: "own_bank" as const, transfer: "r-1", why: null, at: "2026-12-24T10:00:00Z", row: 4 };
    expect(said({ ...none, bank: [{ ...b, status: "file_made" }] })).toContain("That is not an answer of the bank.");
    expect(said({ ...none, bank: [{ ...b, status: "booked" }] })).toContain("Your bank statement, read on 2026-12-24: booked.");
  });
  it("a check without its release says so", () => {
    const c = { who: "code" as const, name: "invoice_checks", of: "AP-1", result: "ready", findings: [{ code: "near_total", level: "review" }], reason: null, release: null, at: "2026-12-24T10:00:00Z", row: 1 };
    expect(said({ ...none, checked: [c] })).toContain("Found: near total. Version of the checks: not recorded.");
  });
  it("newer rows than the last seal are not called sealed", () => {
    const f = (entries: number, over = {}) => ({ audit: { rows: [{ seq: 4 }, { seq: 9 }], checkpoint: { entries, signature_valid: true, matches_ledger: true, ...over } } });
    expect(load(false).sealState(f(8))).toBe("later");
    expect(load(false).sealState(f(9, { signature_valid: false }))).toBe("later");
    expect(load(false).sealState(f(9))).toBe("ok");
    expect(load(false).sealState({ audit: { rows: [], checkpoint: null } })).toBe("none");
  });
});

describe("the worst case, in words", () => {
  const w: WorstCase = { currency: "EUR", one: "500.00", day: "1500.00", month: "46500.00", month_rule: "none", supplier: { amount: "500.00", days: 27 }, mandates: [] };
  it("says the engine's figures, that no rule caps a month, and what is not in the sum", () => {
    const l = load(false).worstLines({ ...w, mandates: [{ id: "nov", currency: "USD", left: "80.00" }] }, false);
    expect(l[0]).toBe("Purser will pay up to €500.00 by itself, and decide on at most €1,500.00 a day and €46,500.00 a month. If it is wrong, that is the most Purser can decide before a person sees it.");
    expect(l.join(" ")).toMatch(/No rule caps a month.*nov \(US\$80\.00\).*Bank fees/);
  });
  it("never says that every payment needs a signature: the practice limit, cards, passports and tasks are named", () => {
    const f = (load(false) as unknown as { worstLines(w: null, nl: boolean, p: unknown): string[] }).worstLines, l = f(null, false, { currency: "EUR", one: "500.00", payments: 60 }).join(" ");
    expect(l).toBe("Under this limit Purser pays no supplier by itself. Purser does pay practice invoices by itself: up to €500.00 each, at most 60 in all, with test money. Payment cards, agent passports and tasks you gave an agent separately keep their own limits.");
    expect(f(null, false, null).join(" ")).not.toMatch(/practice|every payment/i);
    expect(load(false).worstLines(w, false).join(" ")).toContain("A payment that was held up can go out later, on top of what Purser decides that day.");
  });
  it("is asked when more can go out, never when less can", () => {
    const f = load(false).worstMore, less = { ...w, one: "100.00", day: "300.00" };
    expect(f(null, w)).toBe(true);
    expect(f(less, w)).toBe(true);
    expect(f({ ...w, day: "900.00" }, w)).toBe(true);
    expect(f(w, less)).toBe(false);
    expect(f(w, null)).toBe(false);
  });
  it("asks the engine about the four limits only, and the practice limit says its own two numbers", () => {
    expect(load(false).worstQuery([{ key: "freeze", to: "off" }, { key: "ap.alone_eur", to: "900&x=1" }])).toBe("ap.alone_eur=900%26x%3D1");
    expect(load(false).worstPractice(false)).toContain("at most 60 in all: never more than €30,000.00 of test money");
  });
});

it("the new screens hold no way to approve, pay, send or lift a stop, and put no text in as markup", () => {
  const all = DECISION_JS + CASES_JS + RESPONSIBLE_JS + WORST_JS;
  expect(all).not.toMatch(/\/approve|\/pay['"/]|\/release|\/undo|on:false|innerHTML|insertAdjacentHTML|\.style\b/);
  expect([...all.matchAll(/method:'POST'/g)].length).toBe(5);
});

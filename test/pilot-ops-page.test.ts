// The words and the pure parts of cloud/src/consolePilotOps.ts: what the operator's limits form sends, and what it asks first.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { OPS_JS, OPS_WORDS } from "../cloud/src/consolePilotOps.js";
import { PAYMENT_JS } from "../cloud/src/consolePayment.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { I18N_JS, MESSAGES } from "../src/ui/i18n.js";
import { CANNOT_RUN_AS_SIGNED } from "../src/policy/blocked.js";

const load = (NL = false) => runInNewContext(`${OPS_JS};({opsLimits,opw})`, { NL }) as { opsLimits(now: object, f: object): { error?: string; field?: string; body?: Record<string, unknown> }; opw(k: string, v?: object): string };
const now = { invoice_max_eur: 5_000, day_eur: 20_000, month_eur: 100_000, budget_eur: 250_000, invoice_quota: 100 };
const typed = (o: object = {}) => ({ ...Object.fromEntries(Object.entries(now).map(([k, v]) => [k, String(v)])), reason: "", ...o });

describe("the limits form on the operator's page", () => {
  const { opsLimits } = load();
  it("asks why before it sends a limit that goes up", () => {
    expect(opsLimits(now, typed({ day_eur: "30000" }))).toEqual({ error: OPS_WORDS.en.e_reason, field: "reason" });
    expect(opsLimits(now, typed({ day_eur: "30000", reason: " x " })).field).toBe("reason");
    expect(opsLimits(now, typed({ day_eur: "30000", reason: " A busy week " })).body).toEqual({ day_eur: 30_000, reason: "A busy week" });
  });
  it("a limit that goes down is sent alone, without a reason", () => {
    expect(opsLimits(now, typed({ day_eur: "10000" })).body).toEqual({ day_eur: 10_000 });
  });
  it("sends nothing when nothing changed, or when a field is not a whole number of 1 or more", () => {
    expect(opsLimits(now, typed()).error).toBe(OPS_WORDS.en.e_same);
    for (const v of ["", "0", "-5", "1.5", "1e9", "20.000", "ten"]) expect(opsLimits(now, typed({ month_eur: v })), v).toMatchObject({ field: "month_eur" });
  });
  it("a company with no quota keeps none while the field is empty, and a quota typed there is no raise", () => {
    expect(opsLimits({ ...now, invoice_quota: null }, typed({ invoice_quota: "" })).error).toBe(OPS_WORDS.en.e_same);
    expect(opsLimits({ ...now, invoice_quota: null }, typed({ invoice_quota: "50" })).body).toEqual({ invoice_quota: 50 });
  });
});

describe("the words", () => {
  it("are there in both languages, with the same fields to fill in, and Dutch says je", () => {
    expect(Object.keys(OPS_WORDS.nl)).toEqual(Object.keys(OPS_WORDS.en));
    for (const k of Object.keys(OPS_WORDS.en) as (keyof typeof OPS_WORDS.en)[]) expect((OPS_WORDS.nl[k].match(/\{\w+\}/g) ?? []).sort(), k).toEqual((OPS_WORDS.en[k].match(/\{\w+\}/g) ?? []).sort());
    expect(JSON.stringify(OPS_WORDS.nl)).not.toMatch(/\bu\b|\buw\b/i);
    expect(load(true).opw("save")).toBe(OPS_WORDS.nl.save);
  });
});

type Again = { state: string; by?: string; check?: string; why?: string };
interface Said { h: string; b: string; by: string | null; why: string | null; go: string | null; who: string | null }
/** The block (opsAgain) and the page's top line (payState) for one state, in one language. */
const say = (NL: boolean) => {
  const { opsAgain } = runInNewContext(`${OPS_JS};({opsAgain})`, { NL }) as { opsAgain(a: object | undefined, write: boolean, bank?: string | null): Said | null };
  const lang = NL ? "nl" : "en";
  const { payState } = runInNewContext(`${I18N_JS};const readIsAi=()=>false;const toCents=(v)=>Math.round(Number(v)*100);const snWords=()=>({});const ENG_ON=true,AWX_ON=false,ME=null,S=null;const today='2026-12-22';${TODAY_JS};${PAYMENT_JS};({payState})`,
    { L: { lang, m: MESSAGES[lang], data: {} }, Intl, Date, setTimeout, el: () => ({}), ic: () => ({}) }) as { payState(i: object, p: object | null): string };
  const top = (again: Again) => payState({ id: "AP-1", status: "waiting_cfo", currency: "EUR", total: "1.00", findings: [] }, { status: "APPROVED", again });
  return { opsAgain, top, all: (a: Again, bank: string | null = "simulated") => { const v = opsAgain(a, true, bank)!; return [top(a), v.h, v.by, v.b, v.why, v.who].filter(Boolean).join(" "); } };
};
const EN = say(false), NL = say(true);
const SIGNED = /\b[Ss]igned\b(?! it\.)|[Gg]etekend/, PAY_AGAIN = /pay the invoice again|be paid again|betaal de factuur opnieuw|opnieuw betaald worden/i;
const OWNER = "The CFO";

describe("what the payment's page says of an approved payment that did not go through, one test per status", () => {
  it("not started, signed by a person: a person signed it, nothing was sent, Try again", () => {
    const a = { state: "not_started", by: "person" };
    expect(EN.top(a)).toBe("Signed, but it did not leave.");
    expect(EN.opsAgain(a, true)).toMatchObject({ by: "It was signed with a passkey.", go: "retry", who: null });
    expect(NL.opsAgain(a, true)).toMatchObject({ by: "Er is getekend met een passkey.", go: "retry" });
    expect(EN.opsAgain(a, false)).toMatchObject({ go: null, who: OPS_WORDS.en.again_who });
  });
  it("not started, approved by code within the limit: never says that anybody signed it", () => {
    const a = { state: "not_started", by: "code" };
    expect(EN.top(a)).toBe("Approved within the limit, but it did not leave.");
    expect(EN.opsAgain(a, true)!.by).toMatch(/Purser's code approved it, within the limit to pay alone\. Nobody signed it\./);
    expect(NL.opsAgain(a, true)!.by).toMatch(/De code van Purser .*Niemand heeft getekend\./);
    for (const L of [EN, NL]) expect(L.all(a)).not.toMatch(new RegExp(`${OWNER}|It was signed|Er is getekend|Getekend, maar|new signature|nieuwe handtekening`));
  });
  it("stopped by a check: why, who approved, and no new signature promised where the code approves alone", () => {
    for (const by of ["person", "code"]) {
      const v = EN.opsAgain({ state: "stopped", by, check: "policy_hold", why: "the emergency stop is on" }, true)!;
      expect(v).toMatchObject({ go: "retry", why: "Why it stopped: the emergency stop is on", who: OPS_WORDS.en.again_else, by: by === "code" ? OPS_WORDS.en.by_code : OPS_WORDS.en.by_person });
      expect(v.who).not.toMatch(/signature/);
    }
    // An approval whose method this page does not know: nobody is named.
    expect(EN.opsAgain({ state: "stopped" }, true)!.by).toBeNull();
    expect(EN.top({ state: "stopped" })).toBe("It did not leave.");
  });
  it("dead, the invoice paid already: never says to pay it again", () => {
    const a = { state: "dead", by: "person", check: "already_paid", why: "the invoice was already paid" };
    for (const L of [EN, NL]) { expect(L.all(a)).not.toMatch(PAY_AGAIN); expect(L.opsAgain(a, true)!.go).toBeNull(); }
    expect(EN.opsAgain(a, true)!.b).toMatch(/do not pay the invoice a second time/);
    expect(NL.opsAgain(a, true)!.b).toMatch(/betaal de factuur niet nog een keer/);
    expect(EN.top(a)).toBe("Not sent. Another payment for this invoice exists.");
  });
  it.each(["ledger_tampered", "notary_tampered", "terms_changed", "unsigned", "a check this page does not know", undefined])("dead, %s: stop and contact Purser, sign and pay nothing", (check) => {
    const a = { state: "dead", by: "person", ...(check ? { check } : {}) };
    expect(EN.opsAgain(a, true)).toMatchObject({ go: null, b: expect.stringMatching(/Pay and sign nothing for this invoice\. Contact Purser first\./) });
    expect(NL.opsAgain(a, true)!.b).toMatch(/Betaal en teken niets .*contact op met Purser/);
    expect(EN.top(a)).toBe("Stopped. This payment's record is not right.");
    for (const L of [EN, NL]) expect(L.all(a)).not.toMatch(PAY_AGAIN);
  });
  it("dead, another payee account or a quote that is over: cancel it and pay the invoice again", () => {
    for (const check of ["payee_changed", "payee_no_match", "quote"]) expect(EN.opsAgain({ state: "dead", by: "code", check }, true)).toMatchObject({ go: null, b: OPS_WORDS.en.dead_b });
    // Every check the engine calls dead has its own answer above: a new one says stop until somebody decides otherwise.
    expect([...CANNOT_RUN_AS_SIGNED].sort()).toEqual(["already_paid", "ledger_tampered", "notary_tampered", "payee_changed", "payee_no_match", "quote", "terms_changed", "unsigned"]);
  });
  it("expired: not paid, and the invoice can be made payable again", () => {
    expect(EN.opsAgain({ state: "expired" }, true)!.go).toBe("free");
    expect(EN.opsAgain({ state: "expired" }, false)!.go).toBeNull();
    for (const L of [EN, NL]) expect(L.all({ state: "expired" })).not.toMatch(SIGNED);
    expect(EN.top({ state: "expired" })).toBe("Not paid. The time to pay it has passed.");
  });
  it("no answer: the test bank is named only when it was the test bank, Airwallex is looked up, and an unknown bank is called unknown", () => {
    const b = (bank: string | null | undefined) => EN.opsAgain({ state: "unknown" }, true, bank)!;
    expect(b("simulated").b).toBe(OPS_WORDS.en.unk_test);
    expect(b("airwallex").b).toMatch(/Do not pay it another way.*Nothing is sent again/);
    for (const bank of [null, undefined, "another bank"]) {
      expect(b(bank).b, String(bank)).toBe(OPS_WORDS.en.unk_which);
      expect(b(bank).b).toMatch(/cannot see which bank/);
      expect(b(bank).b).not.toMatch(/test bank|looks at the bank/);
      expect(NL.opsAgain({ state: "unknown" }, true, bank)!.b).toMatch(/ziet niet bij welke bank/);
    }
    for (const bank of ["simulated", "airwallex", null]) expect(b(bank).go).toBeNull();
    expect(EN.top({ state: "unknown" })).toBe("The bank has not answered yet.");
  });
  it("mismatch: the bank did answer, and it is not this payment; a person looks", () => {
    const a = { state: "mismatch" };
    expect(EN.top(a)).toBe("The bank answered, and it does not match this payment.");
    expect(NL.top(a)).toBe("De bank antwoordde, en het klopt niet met deze betaling.");
    for (const L of [EN, NL]) expect(L.all(a)).not.toMatch(/not answered|no answer|nog niet geantwoord|geen antwoord/);
    expect(EN.opsAgain(a, true)).toMatchObject({ go: null, h: OPS_WORDS.en.mis_h, b: expect.stringMatching(/Nothing more is sent.*contact Purser/) });
  });
  it("anything else says nothing", () => {
    for (const a of [undefined, {}, { state: "something new" }]) expect(EN.opsAgain(a, true)).toBeNull();
  });
  it("the page asks the engine's own route, with never_left, and no other way to pay is in the module", () => {
    expect([...OPS_JS.matchAll(/engineCall\('([^']+)'/g)].map((m) => m[1])).toEqual(["/v1/engine/sync", "/v1/engine/proposals/", "/v1/engine/proposals/"]);
    expect(OPS_JS).toMatch(/\+'\/retry',\{method:'POST',body:\{never_left:true\}\}/);
    expect(OPS_JS).not.toMatch(/\/pay'|\/approve'|\/release'/);
  });
});

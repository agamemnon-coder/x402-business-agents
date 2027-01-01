// The words and the pure parts of cloud/src/consolePilotOps.ts: what the operator's limits form sends, and what it asks first.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { OPS_JS, OPS_WORDS } from "../cloud/src/consolePilotOps.js";
import { TRACE_JS } from "../cloud/src/consoleTrace.js";
import { PAYMENT_JS } from "../cloud/src/consolePayment.js";
import { OWN_BANK_JS } from "../cloud/src/consoleOwnBank.js";
import { HELD_JS } from "../cloud/src/consoleHeld.js";
import { KEY_STEP_JS } from "../cloud/src/keyStep.js";
import { NL_EXACT } from "../cloud/src/consoleNl.js";
import { OUTSIDE_JS } from "../cloud/src/consolePaidElsewhere.js";
import { STOPPED_BY, TODAY_JS } from "../cloud/src/consoleToday.js";
import { I18N_JS, MESSAGES } from "../src/ui/i18n.js";
import { ANOTHER_PAYMENT, CANNOT_RUN_AS_SIGNED, NEVER_ANEW } from "../src/policy/blocked.js";
import { AWX_UNREAD, FILED_UNREAD } from "../src/payouts/outside.js";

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
  const { opsAgain } = runInNewContext(`${OPS_JS};({opsAgain})`, { NL }) as { opsAgain(a: object | undefined, write: boolean, bank?: string | null, over?: boolean): Said | null };
  const lang = NL ? "nl" : "en";
  const { payState } = runInNewContext(`${I18N_JS};const readIsAi=()=>false;const toCents=(v)=>Math.round(Number(v)*100);const snWords=()=>({});const ENG_ON=true,AWX_ON=false,ME=null,S=null;const today='2026-12-22';${OWN_BANK_JS};${TODAY_JS};${OPS_JS};${PAYMENT_JS};${HELD_JS};${OUTSIDE_JS};${TRACE_JS};({payState})`,
    { L: { lang, m: MESSAGES[lang], data: {} }, Intl, Date, setTimeout, el: () => ({}), ic: () => ({}) }) as { payState(i: object, p: object | null): string };
  const top = (again: Again) => payState({ id: "AP-1", status: "waiting_cfo", currency: "EUR", total: "1.00", findings: [], unsettled: [] }, { status: "APPROVED", again });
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
    // A look-up without an answer: no reason beside it, but the batch at the bank that could not be read, which a person can open.
    const u = { state: "stopped", check: "payment_unchecked" } as const; expect(EN.opsAgain({ ...u, why: "no answer" }, true)).toMatchObject({ b: OPS_WORDS.en.unchecked_b, why: null, go: "retry" });
    expect(EN.opsAgain({ ...u, why: "batch B1 at Airwallex could not be read in full (it shows no lines), so" }, true)).toMatchObject({ why: expect.stringContaining("batch B1 at Airwallex") as string, go: "retry" });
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
  it.each(["already_paid", "payout_underway", "filed_at_own_bank", "paid_before_restore"])("dead, %s: another payment of the invoice exists: no second try, and never says to pay it again", (check) => {
    const a = { state: "dead", by: "person", check, why: "the engine's own words" };
    for (const L of [EN, NL]) { expect(L.all(a)).not.toMatch(PAY_AGAIN); expect(L.opsAgain(a, true)!.go).toBeNull(); }
    expect(EN.opsAgain(a, true)!.b).toMatch(/do not pay the invoice a second time/);
    expect(NL.opsAgain(a, true)!.b).toMatch(/betaal de factuur niet nog een keer/);
    expect(EN.top(a)).toBe("Unknown. Look at the bank before you pay this another way.");
  });
  it("at the bank, however Purser's own run ended: do not pay it by hand, no second try, and never that nothing was paid", () => {
    for (const [L, hand] of [[EN, /Do not pay it by hand/], [NL, /Betaal het niet met de hand/]] as const) {
      const said = L.all({ state: "at_bank" });
      expect(said).toMatch(hand);
      expect(said).not.toMatch(/[Nn]othing was (paid|sent)|niets betaald|Waits for a signature|Wacht op een handtekening/);
      expect(said).not.toMatch(PAY_AGAIN);
      expect(L.opsAgain({ state: "at_bank" }, true)!.go).toBeNull();
    }
  });
  const UNCHECKED = { en: "Purser could not check whether this invoice was already paid. Nothing was sent. Try again in a few minutes.", nl: "Purser kon niet nagaan of deze factuur al betaald is. Er is niets verstuurd. Probeer het over een paar minuten opnieuw." };
  it("stopped because the look-up for another payment gave no answer: those words and Try again, and no other way to pay it", () => {
    const a = { state: "stopped", by: "person", check: "payment_unchecked", why: "the engine's own words" };
    for (const [L, lang] of [[EN, "en"], [NL, "nl"]] as const) {
      expect(L.opsAgain(a, true)).toMatchObject({ b: UNCHECKED[lang], go: "retry", why: null, who: null });
      expect(L.opsAgain(a, false)).toMatchObject({ go: null, who: OPS_WORDS[lang].again_who });
      expect(L.all(a)).not.toMatch(/usual route|gewone route|Another payment|andere betaling/);
      expect(L.all(a)).not.toMatch(PAY_AGAIN);
      expect(L.opsAgain(a, true, "simulated", true)).toMatchObject({ go: null, b: OPS_WORDS[lang].over_b });
    }
    for (const set of [ANOTHER_PAYMENT, [...NEVER_ANEW], [...CANNOT_RUN_AS_SIGNED]]) expect(set).not.toContain("payment_unchecked");
    expect(STOPPED_BY.payment_unchecked).toBe("b_unchecked");
    for (const words of [FILED_UNREAD, AWX_UNREAD]) { expect(NL_EXACT[words]).toMatch(/probeer het over een paar minuten opnieuw$/); expect(words).not.toMatch(/usual route/); }
  });
  const cardOf = (q: object, above: boolean, eng: object = {}, o: { NL?: boolean; admin?: boolean } = {}) => {
    let kids: unknown[] = [];
    const node = (x: object) => ({ classList: { add: () => undefined }, childNodes: [], ...x });
    const { decidedCard } = runInNewContext(`${KEY_STEP_JS};${OWN_BANK_JS};${TODAY_JS};${OPS_JS};${HELD_JS};({decidedCard})`, { NL: !!o.NL, Date, setTimeout, L: { lang: o.NL ? "nl" : "en" },
      el: (tag: string, _c: string, k: unknown) => node({ tag, k }), btn: (k: string) => node({ button: k }), note: (k: string) => node({ note: k }), dl: (rows: unknown) => node({ rows }), ic: () => ({}), t: (k: string) => k, cur: String, stamp: String }) as { decidedCard(q: object, eng: object, o: object): boolean };
    expect(decidedCard({ id: "P-1", status: "APPROVED", facts: [], ...q }, eng, { draw: (k: unknown[]) => { kids = k; }, said: {}, approve: true, admin: o.admin !== false, above, moved: async () => undefined })).toBe(true);
    return JSON.stringify(kids);
  };
  /** When the pilot ends, from now. */
  const ends = (ms: number) => ({ pilot_ends_at: new Date(Date.now() + ms).toISOString() });
  it("the card says that a look-up gave no answer in its own words, with Try again", () => {
    for (const lang of ["en", "nl"] as const) {
      const inBatch = JSON.stringify(cardOf({ blocked: { check: "paid_before_restore", in_batch: "btr_7" } }, false, {}, { NL: lang === "nl" })); expect(inBatch).toMatch(/batch btr_7 (at|bij) Airwallex/); expect(inBatch).not.toMatch(/cs\.eng\.blocked"|under way|loopt al/);
      const card = cardOf({ blocked: { check: "payment_unchecked" } }, false, {}, { NL: lang === "nl" });
      expect(card).toContain(UNCHECKED[lang]);
      expect(card).toContain("cs.eng.blocked_again");
    }
  });
  it("after a pilot's last day the card says so only where Try again would have been", () => {
    const over = ends(-1000), said = "Your pilot has ended";
    for (const check of ["policy_hold", "payment_unchecked"]) expect(cardOf({ blocked: { check } }, false, over), check).toContain(said);
    for (const check of [...CANNOT_RUN_AS_SIGNED]) expect(cardOf({ blocked: { check } }, false, over), check).not.toContain(said);
    expect(cardOf({ blocked: { check: "policy_hold" }, batch: "P-9" }, false, over)).not.toContain(said);
    const reader = cardOf({ blocked: { check: "policy_hold" } }, false, over, { admin: false });
    expect(reader).not.toContain(said);
    expect(reader).toContain("cs.eng.blocked_who");
  });
  it("a payment held for its confirmation is not let go after a pilot's last day, only cancelled", () => {
    const held = { cancel_window: { held: [{ proposal_id: "P-1", state: "held", reason: "x" }] } };
    expect(cardOf({}, false, { ...held, ...ends(86_400_000) })).toContain("cs.eng.held_look");
    const over = cardOf({}, false, { ...held, ...ends(-1000) });
    expect(over).not.toContain("cs.eng.held_look");
    expect(over).toContain("Your pilot has ended");
    expect(over).toContain("cs.eng.cancel_pay");
  });
  it("the terms on the card are in the reader's language, whichever the company's is", () => {
    const q = { blocked: { check: "policy_hold" }, facts: [["Bedrag", "EUR 1.850,00"]], warnings: ["Let op"], other_language: { lang: "en", facts: [["Amount", "EUR 1,850.00"]], warnings: ["Take care"] } };
    const en = cardOf(q, false), nl = cardOf(q, false, {}, { NL: true });
    expect(en).toMatch(/Amount.*1,850\.00/); expect(en).toContain("Take care"); expect(en).not.toMatch(/Bedrag|Let op/);
    expect(nl).toMatch(/Bedrag.*1\.850,00/); expect(nl).toContain("Let op"); expect(nl).not.toMatch(/Amount|Take care/);
  });
  it("the payment's card, wherever it stands, offers no second try for any check that one cannot pass", () => {
    const shown = cardOf;
    expect(shown({ blocked: { check: "policy_hold" } }, false)).toContain("cs.eng.blocked_again");
    for (const check of CANNOT_RUN_AS_SIGNED) expect(shown({ blocked: { check } }, false), check).not.toContain("cs.eng.blocked_again");
    // Nor after a pilot's last day, when nothing is paid; a day before it, the button is there.
    expect(shown({ blocked: { check: "policy_hold" } }, false, ends(-1000))).not.toContain("cs.eng.blocked_again");
    expect(shown({ blocked: { check: "policy_hold" } }, false, ends(-1000))).toContain("Your pilot has ended");
    expect(shown({ blocked: { check: "policy_hold" } }, false, ends(86_400_000))).toContain("cs.eng.blocked_again");
    // On the payment's own page the block above says it, once: the card keeps the terms and the cancel button.
    const under = shown({ blocked: { check: "policy_hold" }, again: { state: "stopped" } }, true);
    expect(under).not.toMatch(/cs\.eng\.blocked/);
    expect(under).toContain("cs.eng.cancel_pay");
  });
  it.each(["ledger_tampered", "notary_tampered", "terms_changed", "unsigned", "a check this page does not know", undefined])("dead, %s: stop and contact Purser, sign and pay nothing", (check) => {
    const a = { state: "dead", by: "person", ...(check ? { check } : {}) };
    expect(EN.opsAgain(a, true)).toMatchObject({ go: null, b: expect.stringMatching(/Pay and sign nothing for this invoice\. Contact Purser first\./) });
    expect(NL.opsAgain(a, true)!.b).toMatch(/Betaal en teken niets .*contact op met Purser/);
    expect(EN.top(a)).toBe("Stopped. This payment's record is not right.");
    for (const L of [EN, NL]) expect(L.all(a)).not.toMatch(PAY_AGAIN);
  });
  it("dead, another payee account or a quote that is over: cancel it and pay the invoice again", () => {
    for (const check of ["payee_changed", "payee_no_match", "quote", "paused_since"]) expect(EN.opsAgain({ state: "dead", by: "code", check }, true)).toMatchObject({ go: null, b: OPS_WORDS.en.dead_b });
    // Every check the engine calls dead has its own answer above: a new one says stop until somebody decides otherwise.
    expect([...CANNOT_RUN_AS_SIGNED].sort()).toEqual(["already_paid", "filed_at_own_bank", "ledger_tampered", "notary_tampered", "paid_before_restore", "paused_since", "payee_changed", "payee_no_match", "payout_underway", "quote", "terms_changed", "unsigned"]);
    expect([...NEVER_ANEW].sort()).toEqual([...CANNOT_RUN_AS_SIGNED].filter((c) => !["payee_changed", "payee_no_match", "quote", "paused_since"].includes(c)).sort());
    const { OP_OTHER, OP_ANEW } = runInNewContext(`${OPS_JS};({OP_OTHER,OP_ANEW})`, { NL: false }) as { OP_OTHER: string[]; OP_ANEW: string[] };
    expect([...OP_OTHER].sort()).toEqual([...ANOTHER_PAYMENT].sort());
    expect([...OP_ANEW]).toEqual(["payee_changed", "payee_no_match", "quote", "paused_since"]);
  });
  it("expired: not paid, and the invoice can be made payable again", () => {
    expect(EN.opsAgain({ state: "expired" }, true)!.go).toBe("free");
    expect(EN.opsAgain({ state: "expired" }, false)!.go).toBeNull();
    for (const L of [EN, NL]) expect(L.all({ state: "expired" })).not.toMatch(SIGNED);
    expect(EN.top({ state: "expired" })).toBe("Not paid. The time to pay it has passed.");
  });
  it("after a pilot's last day: no Try again and nothing to make payable; another payment or a tamper still says so", () => {
    for (const state of ["not_started", "stopped", "expired"]) for (const L of [EN, NL]) {
      expect(L.opsAgain({ state, by: "person" }, true, "simulated", true), state).toMatchObject({ go: null, who: null, b: expect.stringMatching(/Your pilot has ended|Je pilot is afgelopen/) });
      expect(L.opsAgain({ state, by: "person" }, true, "simulated", true)!.b).not.toMatch(PAY_AGAIN);
      expect(L.opsAgain({ state, by: "person" }, true, "simulated", false)!.go, state).not.toBeNull();
    }
    for (const a of [{ state: "dead", check: "already_paid" }, { state: "dead", check: "unsigned" }, { state: "unknown" }, { state: "mismatch" }]) expect(EN.opsAgain(a, true, "simulated", true)).toEqual(EN.opsAgain(a, true, "simulated", false));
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
    expect(EN.top({ state: "unknown" })).toBe("Unknown. Look at the bank before you pay this another way.");
  });
  it("mismatch: the bank did answer, and it is not this payment; a person looks", () => {
    const a = { state: "mismatch" };
    expect(EN.top(a)).toBe("Unknown. Look at the bank before you pay this another way.");
    expect(NL.top(a)).toBe("Onbekend. Kijk bij de bank voor je dit op een andere manier betaalt.");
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

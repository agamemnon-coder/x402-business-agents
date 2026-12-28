// The first steps of a sandbox company (cloud/src/consoleWelcome.ts), the payment's trail (consoleTrace.ts) and what the
// pages say about them: the rules that need no browser. The whole walk is test/browser/pilot-welcome.check.ts.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { TRACE_WORDS } from "../cloud/src/consoleTrace.js";
import { NEXT, TODAY_WORDS, WHY } from "../cloud/src/consoleToday.js";
import { CHECKER_ENDED, CLEARED_FINDING } from "../src/lib/holdClear.js";
import { STEPS_DONE_JS, WELCOME_WORDS } from "../cloud/src/consoleWelcome.js";
import { no, openConsole } from "./support/consoleRun.js";
import type { FakeElement } from "./support/fakeDom.js";
import { STARTER_WRITES } from "../cloud/src/auth.js";
import { OPENING_CSS, OPENING_JS, OPENING_WORDS } from "../cloud/src/consoleOpening.js";
import { OPENING_STAGE_JS } from "../cloud/src/openingStage.js";

type Steps = Record<"time" | "get" | "small" | "held" | "sign" | "saved", boolean>;
const stepsDone = runInNewContext(STEPS_DONE_JS) as (x: { told: boolean; items: object[]; alone: number; signed: number; marks: object }) => Steps;
/** The findings with which code sends a payable invoice to the CFO whatever the limit, read from the rule itself. */
const asks = [...readFileSync("src/ap/checkerCore.ts", "utf8").split("const cfo = findings.find(")[1]!.split(" ?? ")[0]!.matchAll(/f\.code === (?:"([a-z_]+)"|CLEARED_FINDING)/g)].map((m) => m[1] ?? CLEARED_FINDING);
const page = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });

describe("the first steps of a sandbox company", () => {
  it("has the same words in both languages, and none is empty", () => {
    for (const w of [WELCOME_WORDS, TRACE_WORDS]) {
      expect(Object.keys(w.nl)).toEqual(Object.keys(w.en));
      for (const v of [...Object.values(w.en), ...Object.values(w.nl)]) expect(String(v).length).toBeGreaterThan(0);
      // The Dutch menu calls the first page Start (cs.nav.overview): no Dutch word names another.
      for (const [k, v] of Object.entries(w.nl)) expect(String(v), k).not.toMatch(/\bHome\b/);
    }
  });

  it("counts a step from what happened, never from having opened the page", () => {
    const none = { told: false, items: [], alone: 0, signed: 0, marks: { held: true, saved: true, own: true } };
    expect(Object.values(stepsDone(none))).toEqual([false, false, false, false, false, false, false]);
    const items = [{ status: "ready", small: true }, { status: "ready", big: true }, { status: "needs_review", held: true }];
    const got = { told: true, items, alone: 0, signed: 0, marks: {} };
    expect(stepsDone(got)).toMatchObject({ time: true, get: true, small: false, held: false, sign: false, saved: false });
    expect(stepsDone({ ...got, alone: 2 })).toMatchObject({ small: true, sign: false });
    expect(stepsDone({ ...got, alone: 2, signed: 1, marks: { held: true } })).toMatchObject({ small: true, held: true, sign: true, saved: false });
    // Skipping the two questions counts only after the invoices came in: before that there is nothing to skip.
    expect(stepsDone({ ...got, told: false }).time).toBe(false);
    expect(stepsDone({ ...got, told: false, marks: { skip: true } }).time).toBe(true);
    expect(stepsDone({ ...none, marks: { skip: true } }).time).toBe(false);
    // One of their own: only once there is one, and a person looked at what Purser says of it.
    expect(stepsDone({ ...got, marks: { own: true } })).toMatchObject({ own: false });
    expect(stepsDone({ ...got, items: [...items, { status: "blocked", own: true }] })).toMatchObject({ own: false });
    expect(stepsDone({ ...got, items: [...items, { status: "blocked", own: true }], marks: { own: true } })).toMatchObject({ own: true });
    // The page holds this very text, whatever built it.
    expect(page).toContain(`const stepsDone=${STEPS_DONE_JS};`);
  });

  it("shows Purser at work first, and asks its two questions just before the report", () => {
    const order = JSON.parse(/WL_STEPS=(\[[^\]]*\])/.exec(page)![1]!.replace(/'/g, '"')) as string[];
    expect(order).toEqual(["get", "small", "held", "sign", "time", "saved", "own"]);
  });

  it("says what Purser did not pay itself once it is switched on, and why when it is the currency; before that the card does not say that Purser pays", () => {
    for (const lang of ["en", "nl"] as const) {
      const W = WELCOME_WORDS[lang], { f } = openConsole<{ f: (rs: object[]) => FakeElement[] }>("{f:wlLeft}", () => no(404, "none"), { lang });
      const said = (rs: object[]) => f(rs).map((n) => n.textContent);
      expect(said([])).toEqual([]);
      expect(said([{ alone_declined: { by: "cash" } }, { alone_declined: { by: "cash" } }, { alone_declined: { by: "payer" } }])).toEqual([W.s_left_fx.replace("{n}", "2"), W.s_left.replace("{n}", "1")]);
      expect(said([{ proposal: {} }])).toEqual([W.s_left.replace("{n}", "1")]);
      expect(W.pl_pays).toMatch(lang === "en" ? /^Not switched on/ : /^Nog niet aangezet/);
      // The practice bank holds enough for every one of them (test/practice-first-morning.test.ts), so the button says what follows: they are paid.
      expect([W.s_small_b, W.s_small_b1]).toEqual(lang === "en" ? ["Switch on and pay {n}", "Switch on and pay it"] : ["Aanzetten en {n} betalen", "Aanzetten en betalen"]);
    }
  });

  it("says who pays as it is now: nobody but you before the switch, Purser up to the limit after it", () => {
    for (const w of [WELCOME_WORDS.en, WELCOME_WORDS.nl]) {
      const rule = runInNewContext(`const wlw=(k,v)=>W[k].split('{max}').join(v.max),wlMax=()=>'500';${/const rule=\(w,on\)=>.*/.exec(page)![0]};rule`, { W: w }) as (l: string, on: boolean) => string;
      expect(rule("l_pays", false)).toMatch(/^(Nothing yet|Nog niets)\..*500/);
      expect(rule("l_pays", true)).toMatch(/^(Practice invoices up to|Oefenfacturen tot) 500\./);
      expect(rule("l_sign", false)).toMatch(/Every payment|elke betaling/);
      expect(rule("l_sign", true)).toMatch(/^(Everything else|Al het andere)/);
      expect(rule("l_stop", false)).toBe(rule("l_stop", true));
      // A button says what happens, never only "go on".
      for (const v of Object.values(w)) expect(v).not.toMatch(/^(Go on|Verder|Next|Volgende|Continue)$/);
    }
  });

  it("hides Request a pilot for a company that is in one, and keeps no reset on the Sandbox page", () => {
    expect(page).toContain("inSandbox(ME)");
    expect(page).not.toMatch(/sandbox\/reset|cs\.sbx\.reset/);
    expect(page).toContain("'/welcome'");
  });

  it("follows a payment only from the company's own register, by the request it stands on", () => {
    expect(page).toMatch(/function threadRow\(i,rows,cur\)\{const id=cur\|\|i\.proposal_id\|\|null,out=.*x\.direction==='out'&&x\.invoice\);[^}]*x\.approval\.proposal_id===id/);
  });

  // The page's own functions, by their text in it.
  const cut = (from: RegExp, to: string) => { const m = from.exec(page)!; return page.slice(m.index, page.indexOf(to, m.index)); };

  it("puts an invoice in the lane of whoever acts on it, and never one Purser may not pay in its own", () => {
    const lane = runInNewContext(`const WL_MAX=50000,toCents=(v)=>Math.round(Number(v)*100),isCn=(i)=>i.doc_kind==='credit_note';${cut(/const ownSays=/, "const OWN_IC")};${cut(/const ASK_CODES=/, "function askWhy(")};${cut(/const wlSize=/, "const wlDone")};${cut(/function wlLane\(/, "const wlFraud")};wlLane`) as (i: object, by: object) => string | null;
    const inv = (x: object) => ({ id: "AP-1", status: "ready", currency: "EUR", total: "500.00", practice: true, ...x });
    expect(lane(inv({}), {})).toBe("pays");
    // One cent above the limit, another currency, the company's own bill, or one a check asks a person about: the person signs.
    for (const x of [{ total: "500.01" }, { currency: "GBP", total: "10.00" }, { practice: false, total: "10.00" }, { status: "waiting_cfo", total: "900.00" }, { total: "10.00", findings: [{ code: "unusual_amount", level: "warn" }] }]) expect(lane(inv(x), {}), JSON.stringify(x)).toBe("sign");
    for (const status of ["blocked", "needs_review", "needs_vendor"]) expect(lane(inv({ status }), { "AP-1": "alone" }), status).toBe("stop");
    expect([lane(inv({ status: "rejected" }), {}), lane(inv({ doc_kind: "credit_note" }), {})]).toEqual([null, null]);
    // The company's own (./cloud/src/ownInvoice.ts): what passed is not among what is stopped; anything less still is.
    expect(lane(inv({ status: "blocked", practice: false, own: { say: "pay" } }), {})).toBeNull();
    for (const own of [{ say: "check" }, { say: "hold" }, { say: "yes" }, null]) expect(lane(inv({ status: "blocked", practice: false, own }), {}), JSON.stringify(own)).toBe("stop");
    expect(lane(inv({ status: "needs_review", own: { say: "pay" } }), {})).toBe("stop");
    // Paid: by what the record says, not by its size.
    expect([lane(inv({ status: "paid" }), { "AP-1": "signed" }), lane(inv({ status: "paid", total: "900.00" }), { "AP-1": "alone" })]).toEqual(["sign", "pays"]);
  });

  it("says why a ready invoice is not paid yet, and claims a limit only where there is one", () => {
    const why = runInNewContext(`const WL_MAX=50000,heldWhy=()=>'far more',pmw=(k,v)=>k+(v?' '+(v.amount??v.why):''),ma=(c,v)=>c+v,mc=(c,n)=>c+(n/100).toFixed(2);${cut(/const ASK_CODES=/, "function payState(")};askWhy`) as (x: object, pl?: object) => { alone: boolean; why: string };
    const lim = (within: boolean, x: object = {}) => ({ currency: "EUR", total: "750.00", alone_limit: { currency: "EUR", amount: "500.00", within }, ...x });
    expect(why(lim(true, { total: "20.00" }))).toEqual({ alone: true, why: "n_alone EUR500" });
    expect(why(lim(false))).toEqual({ alone: false, why: "n_over EUR500" });
    // Not within, but for another reason than its size: no word about being above it.
    for (const x of [{ currency: "GBP" }, { total: "20.00" }]) expect(why(lim(false, x))).toEqual({ alone: false, why: "n_rule" });
    expect(why({ currency: "EUR", total: "750.00", alone_limit: null })).toEqual({ alone: false, why: "n_none" });
    expect(why({ currency: "EUR", total: "750.00", alone_limit: null, practice: true })).toEqual({ alone: false, why: "n_prac EUR500" });
    // The practice limit is on: Purser's own practice invoice within it is paid without a signature, so nothing says one is needed.
    const pl = { currency: "EUR", amount: "500.00" }, small = { currency: "EUR", total: "500.00", alone_limit: null, practice: true };
    expect(why(small, pl)).toEqual({ alone: true, why: "n_alone EUR500" });
    expect(asks.length).toBe(10);
    // And the one rule beside that list: text that tries to steer its reader is never paid without a person (src/ap/pay.ts).
    expect(readFileSync("src/ap/pay.ts", "utf8")).toContain('if (inv.findings.some((f) => f.code === "instructions_in_document")) return { by: "code"');
    // Nor one the Checker held or refused before (24 Dec 2026).
    expect(readFileSync("src/ap/pay.ts", "utf8")).toContain("if (inv.findings.some((f) => f.code === CHECKER_ENDED)) return { by: \"checker\"");
    asks.push("instructions_in_document", CHECKER_ENDED);
    expect(JSON.parse(/const ASK_CODES=(\[[^\]]*\])/.exec(page)![1]!.replace(/'/g, '"')).sort()).toEqual([...asks].sort());
    // A check that always asks for a person says so before anything is pressed, within either limit; a note that asks for nobody does not.
    for (const code of asks) expect(why({ ...small, findings: [{ code, level: "warn" }] }, pl), code).toEqual({ alone: false, why: "n_check far more" });
    expect(why({ ...small, alone_limit: { within: true, currency: "EUR", amount: "2000.00" }, findings: [{ code: "unusual_amount" }] }).alone).toBe(false);
    expect(why({ ...small, findings: [{ code: "urgent_language", level: "warn" }] }, pl).alone).toBe(true);
    for (const [x, on] of [[small, undefined], [{ ...small, total: "500.01" }, pl], [{ ...small, practice: false }, pl], [{ ...small, currency: "GBP" }, pl]] as [object, object | undefined][]) expect(why(x, on).alone, JSON.stringify(x)).toBe(false);
  });

  it("has a word, in both languages, for what to do about a held invoice", () => {
    const reasons = new Set([...Object.values(WHY), "w_new", "w_person", "w_own_check", "w_not_checked"]);
    for (const [k, v] of Object.entries(NEXT)) { expect(reasons.has(k), k).toBe(true); for (const w of [TODAY_WORDS.en, TODAY_WORDS.nl]) expect(String((w as Record<string, unknown>)[v] ?? ""), v).not.toBe(""); }
  });
});

describe("the first minute of a pilot (cloud/src/consoleOpening.ts)", () => {
  const cut = (from: RegExp, to: string) => { const m = from.exec(page)!; return page.slice(m.index, page.indexOf(to, m.index)); };

  it("has the same words in both languages, and none is empty", () => {
    expect(Object.keys(OPENING_WORDS.nl)).toEqual(Object.keys(OPENING_WORDS.en));
    for (const w of [OPENING_WORDS.en, OPENING_WORDS.nl]) { expect(w.n.length).toBe(11); for (const v of Object.values(w).flat()) expect(v.length).toBeGreaterThan(0); }
  });

  it("asks for ten practice invoices and for nothing else that changes anything", () => {
    const calls = [...OPENING_JS.matchAll(/(?:api|wlSoft|engineCall)\('([^']+)'(,\{method:'([A-Z]+)')?/g)].map((m) => `${m[3] ?? "GET"} ${m[1]}`);
    expect(new Set(calls)).toEqual(new Set(["GET /v1/engine/invoices", "POST /v1/sandbox/generate", "GET /v1/home"]));
    expect(STARTER_WRITES.has("POST /v1/sandbox/generate")).toBe(true);
    expect(OPENING_JS).not.toMatch(/fetch\(|credentials|\/approve|\/pay\b|practice-limit/);
  });

  it("paints a supplier's words and never reads them as page, as the page's policies ask", () => {
    for (const js of [OPENING_JS, OPENING_STAGE_JS]) expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|setAttribute\('style'|\beval\(|new Function|\.toString\(\)/);
    expect(OPENING_CSS).not.toMatch(/url\(/);
    expect(page).toContain(OPENING_JS);
  });

  it("names the two accounts only where the check compared two, and says paid only of what is paid", () => {
    const bank = runInNewContext(`${cut(/const poBank=/, "const poWhy=")};poBank`) as (i: object) => { a: string; b: string } | null;
    const inv = (asked: unknown, on_file: unknown) => ({ findings: [{ code: "possible_fraud", signals: [{ code: "bank_details_changed", asked, on_file }] }] });
    expect(bank(inv("IBAN ...4931 (DE)", "IBAN ...2051"))).toEqual({ a: "4931", b: "2051" });
    for (const x of [inv(undefined, "IBAN ...2051"), inv("IBAN ...2051", "IBAN ...2051"), inv("", ""), { findings: [{ code: "possible_duplicate" }] }, {}]) expect(bank(x), JSON.stringify(x)).toBeNull();
    // The two headings in the past tense hang on the status of every invoice in the pile, and on nothing else.
    expect(OPENING_JS).toContain("paid=(k)=>L[k].length&&L[k].every((i)=>i.status==='paid')");
for (const w of ["pwT(paid('pays')?'paid_p':alone?'pays_p':'can_p')", "h(paid('pays')?'paid':alone?'pays':'can','pays')", "h(paid('sign')?'signed':'sign','sign')"]) expect(OPENING_JS).toContain(w);
  });

  it("is a file of its own where the portal comes in parts, and part of the page where it does not", async () => {
    const film = cut(/const pwFilm=/, "\n"), openingView = () => 0, late = () => 1;
    const bring = (world: object) => (runInNewContext(`${film};pwFilm`, { openingView, ...world }) as (name: string) => Promise<unknown>)("openingView");
    expect(await bring({})).toBe(openingView);
    const asked: string[] = [];
    expect(await bring({ PART_VIEW: { openingView: late }, partsOf: async (n: string) => { asked.push(n); } })).toBe(late);
    expect(asked).toEqual(["openingView"]);
    await expect(bring({ PART_VIEW: {}, partsOf: async () => { throw new Error("did not come"); } })).rejects.toThrow("did not come");
    // route() names it, which is what cuts it off; and what comes with the sign-in reaches nothing of the film.
    expect(cut(/async function route\(\)/, "\n}\n")).toContain("pwFilm('openingView')");
    const first = cut(/async function pwPlay\(o\)/, "async function openingView(");
    expect(first).not.toMatch(/\b(?:pwStage|pwCard|pwPaper|pwThing|pwT|PO_W)\b/);
    expect(first).not.toMatch(/openingView\(/);
  });

  it("a company of a batch is called what it is, Pilot 07, and can still put its own name on the card", () => {
    const [named, firm] = runInNewContext(`const wlp=()=>'Your company';${/const wlNamed=.*/.exec(page)![0]};[wlNamed,wlFirm]`) as [(n: unknown) => boolean, (n: unknown) => string];
    for (const n of ["Pilot 07", "Pilot 123"]) { expect(named(n)).toBe(false); expect(firm(n)).toBe(n); }
    for (const n of ["", null, undefined]) { expect(named(n)).toBe(false); expect(firm(n)).toBe("Your company"); }
    for (const n of ["Bakker Techniek", "Pilot", "Pilot 07 Catering", "Pilot Pen B.V."]) expect(firm(n)).toBe(n);
  });
  it("says a reason once, with a number and every invoice behind it", () => {
    const group = runInNewContext(`${/const poGroups=.*/.exec(page)![0]};poGroups`) as (xs: string[], why: (x: string) => string) => unknown;
    expect(JSON.stringify(group(["a1", "b1", "a2"], (x) => x[0]!))).toBe('[["a",["a1","a2"]],["b",["b1"]]]');
  });
});

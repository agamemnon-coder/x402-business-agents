// The first steps of a sandbox company (cloud/src/consoleWelcome.ts), the payment's trail (consoleTrace.ts) and what the
// pages say about them: the rules that need no browser. The whole walk is test/browser/pilot-welcome.check.ts.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { TRACE_WORDS } from "../cloud/src/consoleTrace.js";
import { NEXT, TODAY_WORDS, WHY } from "../cloud/src/consoleToday.js";
import { CLEARED_FINDING } from "../src/lib/holdClear.js";
import { STEPS_DONE_JS, WELCOME_WORDS } from "../cloud/src/consoleWelcome.js";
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
    }
  });

  it("counts a step from what happened, never from having opened the page", () => {
    const none = { told: false, items: [], alone: 0, signed: 0, marks: { held: true, saved: true } };
    expect(Object.values(stepsDone(none))).toEqual([false, false, false, false, false, false]);
    const items = [{ status: "ready", small: true }, { status: "ready", big: true }, { status: "needs_review", held: true }];
    const got = { told: true, items, alone: 0, signed: 0, marks: {} };
    expect(stepsDone(got)).toMatchObject({ time: true, get: true, small: false, held: false, sign: false, saved: false });
    expect(stepsDone({ ...got, alone: 2 })).toMatchObject({ small: true, sign: false });
    expect(stepsDone({ ...got, alone: 2, signed: 1, marks: { held: true } })).toMatchObject({ small: true, held: true, sign: true, saved: false });
    // The two questions can be skipped, and then there are no hours to take home; answered later, the statement counts again.
    expect(stepsDone({ ...got, told: false, marks: { notime: true } })).toMatchObject({ time: true, saved: true });
    expect(stepsDone({ ...got, told: true, marks: { notime: true } })).toMatchObject({ time: true, saved: false });
    expect(Object.values(stepsDone({ ...none, marks: { notime: true } }))).toEqual([true, false, false, false, false, false]);
    // The page holds this very text, whatever built it.
    expect(page).toContain(`const stepsDone=${STEPS_DONE_JS};`);
  });

  it("hides Request a pilot for a company that is in one, and keeps no reset on the Sandbox page", () => {
    expect(page).toContain("inSandbox(ME)");
    expect(page).not.toMatch(/sandbox\/reset|cs\.sbx\.reset/);
    expect(page).toContain("'/welcome'");
  });

  it("follows a payment only from the company's own register, by the invoice's own id", () => {
    expect(page).toMatch(/traceRow=\(id,rows\)=>\(rows\|\|\[\]\)\.find\(\(x\)=>x\.moved&&x\.direction==='out'&&x\.invoice&&x\.invoice\.ap_id===id\)/);
  });

  // The page's own functions, by their text in it.
  const cut = (from: RegExp, to: string) => { const m = from.exec(page)!; return page.slice(m.index, page.indexOf(to, m.index)); };

  it("puts an invoice in the lane of whoever acts on it, and never one Purser may not pay in its own", () => {
    const lane = runInNewContext(`const WL_MAX=50000,toCents=(v)=>Math.round(Number(v)*100),isCn=(i)=>i.doc_kind==='credit_note';${cut(/const ASK_CODES=/, "/** Why a ready invoice")};${cut(/const wlSize=/, "const wlDone")};${cut(/function wlLane\(/, "const wlFraud")};wlLane`) as (i: object, by: object) => string | null;
    const inv = (x: object) => ({ id: "AP-1", status: "ready", currency: "EUR", total: "500.00", practice: true, ...x });
    expect(lane(inv({}), {})).toBe("pays");
    // One cent above the limit, another currency, the company's own bill, or one a check asks a person about: the person signs.
    for (const x of [{ total: "500.01" }, { currency: "GBP", total: "10.00" }, { practice: false, total: "10.00" }, { status: "waiting_cfo", total: "900.00" }, { total: "10.00", findings: [{ code: "unusual_amount", level: "warn" }] }]) expect(lane(inv(x), {}), JSON.stringify(x)).toBe("sign");
    for (const status of ["blocked", "needs_review", "needs_vendor"]) expect(lane(inv({ status }), { "AP-1": "alone" }), status).toBe("stop");
    expect([lane(inv({ status: "rejected" }), {}), lane(inv({ doc_kind: "credit_note" }), {})]).toEqual([null, null]);
    // Paid: by what the record says, not by its size.
    expect([lane(inv({ status: "paid" }), { "AP-1": "signed" }), lane(inv({ status: "paid", total: "900.00" }), { "AP-1": "alone" })]).toEqual(["sign", "pays"]);
  });

  it("says why a ready invoice is not paid yet, and claims a limit only where there is one", () => {
    const why = runInNewContext(`const WL_MAX=50000,heldWhy=()=>'far more',pmw=(k,v)=>k+(v?' '+(v.amount??v.why):''),ma=(c,v)=>c+v,mc=(c,n)=>c+(n/100).toFixed(2);${cut(/const ASK_CODES=/, "/** Where the money is now")};askWhy`) as (x: object, pl?: object) => { alone: boolean; why: string };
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
    expect(asks.length).toBe(8);
    // And the one rule beside that list: text that tries to steer its reader is never paid without a person (src/ap/pay.ts).
    expect(readFileSync("src/ap/pay.ts", "utf8")).toContain('if (inv.findings.some((f) => f.code === "instructions_in_document")) return { by: "code"');
    asks.push("instructions_in_document");
    expect(JSON.parse(/const ASK_CODES=(\[[^\]]*\])/.exec(page)![1]!.replace(/'/g, '"')).sort()).toEqual([...asks].sort());
    // A check that always asks for a person says so before anything is pressed, within either limit; a note that asks for nobody does not.
    for (const code of asks) expect(why({ ...small, findings: [{ code, level: "warn" }] }, pl), code).toEqual({ alone: false, why: "n_check far more" });
    expect(why({ ...small, alone_limit: { within: true, currency: "EUR", amount: "2000.00" }, findings: [{ code: "unusual_amount" }] }).alone).toBe(false);
    expect(why({ ...small, findings: [{ code: "urgent_language", level: "warn" }] }, pl).alone).toBe(true);
    for (const [x, on] of [[small, undefined], [{ ...small, total: "500.01" }, pl], [{ ...small, practice: false }, pl], [{ ...small, currency: "GBP" }, pl]] as [object, object | undefined][]) expect(why(x, on).alone, JSON.stringify(x)).toBe(false);
  });

  it("has a word, in both languages, for what to do about a held invoice", () => {
    const reasons = new Set([...Object.values(WHY), "w_new", "w_person"]);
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
for (const w of ["po(paid('pays')?'paid_p':'pays_p')", "h(paid('pays')?'paid':'pays','pays')", "h(paid('sign')?'signed':'sign','sign')"]) expect(OPENING_JS).toContain(w);
  });
});

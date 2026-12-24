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
    // Skipping the two questions counts only after the invoices came in: before that there is nothing to skip.
    expect(stepsDone({ ...got, told: false }).time).toBe(false);
    expect(stepsDone({ ...got, told: false, marks: { skip: true } }).time).toBe(true);
    expect(stepsDone({ ...none, marks: { skip: true } }).time).toBe(false);
    // The page holds this very text, whatever built it.
    expect(page).toContain(`const stepsDone=${STEPS_DONE_JS};`);
  });

  it("shows Purser at work first, and asks its two questions just before the report", () => {
    const order = JSON.parse(/WL_STEPS=(\[[^\]]*\])/.exec(page)![1]!.replace(/'/g, '"')) as string[];
    expect(order).toEqual(["get", "small", "held", "sign", "time", "saved"]);
    expect(page).not.toContain("wl-name");
  });

  it("what is small follows the company's own limit when it has one, as the engine says it for each invoice", () => {
    const src = /const wlSize=.*/.exec(page)![0], own = /const wlOwn=.*/.exec(page)![0];
    const [small, limit] = runInNewContext(`const WL_MAX=50000,isCn=()=>false,checkAsks=()=>false,toCents=(x)=>Math.round(Number(x)*100);${src}${own}[wlSize,wlOwn]`) as [(i: object) => boolean, (xs: object[]) => { amount: string } | null];
    const of = (total: string, within?: boolean, practice = true) => ({ total, currency: "EUR", practice, alone_limit: within === undefined ? null : { currency: "EUR", amount: "1250.00", within } });
    expect([small(of("400.00")), small(of("900.00")), small(of("400.00", undefined, false))]).toEqual([true, false, false]);
    expect([small(of("900.00", true)), small(of("1300.00", false)), small(of("400.00", false))]).toEqual([true, false, false]);
    expect([limit([of("1.00")]), limit([of("1.00", true)])?.amount]).toEqual([null, "1250.00"]);
  });

  it("says who pays as it is now: nobody but you before the switch, Purser up to the limit after it", () => {
    for (const w of [WELCOME_WORDS.en, WELCOME_WORDS.nl]) {
      const rule = runInNewContext(`const wl=(k,v)=>W[k].split('{max}').join(v.max),wlMax=(o)=>o?o.amount:'500';${/const rule=\(w,on,own\)=>.*/.exec(page)![0]};rule`, { W: w }) as (l: string, on: boolean, own?: { amount: string } | null) => string;
      expect(rule("l_pays", false)).toMatch(/^(Nothing yet|Nog niets)\..*500/);
      expect(rule("l_pays", true)).toMatch(/^(Practice invoices up to|Oefenfacturen tot) 500\./);
      // A company with a limit of its own: that amount, never the practice limit's.
      expect(rule("l_pays", false, { amount: "1250" })).toMatch(/(own limit|eigen limiet)/);
      expect(rule("l_pays", false, { amount: "1250" })).toContain("1250");
      expect(rule("l_pays", false, { amount: "1250" })).not.toContain("500");
      expect(rule("l_sign", false, { amount: "1250" })).toMatch(/^(Everything else|Al het andere)/);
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

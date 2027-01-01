// The first steps of a sandbox company (cloud/src/consoleWelcome.ts), the payment's trail (consoleTrace.ts) and what the
// pages say about them: the rules that need no browser. The whole walk is test/browser/pilot-welcome.check.ts.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { TRACE_WORDS } from "../cloud/src/consoleTrace.js";
import { NEXT, TODAY_WORDS, WHY } from "../cloud/src/consoleToday.js";
import { CHECKER_ENDED, CLEARED_FINDING } from "../src/lib/holdClear.js";
import { STEPS_DONE_JS, WELCOME_JS, WELCOME_WORDS } from "../cloud/src/consoleWelcome.js";
import { HUB_JS, HUB_WORDS } from "../cloud/src/consolePilotHub.js";
import { STAGE_JS, STAGE_WORDS } from "../cloud/src/consoleStage.js";
import { no, openConsole } from "./support/consoleRun.js";
import type { FakeElement } from "./support/fakeDom.js";
import { FOOL_JS, FOOL_WORDS } from "../cloud/src/consoleFool.js";
import { TRAPS } from "../cloud/src/consoleSandboxMore.js";
import { OPENING_CSS, OPENING_JS, OPENING_WORDS } from "../cloud/src/consoleOpening.js";
import { OPENING_INVOICES } from "../cloud/src/openingInvoices.gen.js";

const stepsDone = runInNewContext(STEPS_DONE_JS) as (x: { face: boolean; items: object[] }) => Record<"face" | "own" | "trick", boolean>;
/** The findings with which code sends a payable invoice to the CFO whatever the limit, read from the rule itself. */
const asks = [...readFileSync("src/ap/checkerCore.ts", "utf8").split("const cfo = findings.find(")[1]!.split(" ?? ")[0]!.matchAll(/f\.code === (?:"([a-z_]+)"|CLEARED_FINDING)/g)].map((m) => m[1] ?? CLEARED_FINDING);
const page = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });

describe("the first steps of a sandbox company", () => {
  it("has the same words in both languages, and none is empty", () => {
    for (const w of [WELCOME_WORDS, FOOL_WORDS, TRACE_WORDS, HUB_WORDS, STAGE_WORDS]) {
      expect(Object.keys(w.nl)).toEqual(Object.keys(w.en));
      for (const v of [...Object.values(w.en), ...Object.values(w.nl)]) expect(String(v).length).toBeGreaterThan(0);
      // The Dutch menu calls the first page Start (cs.nav.overview): no Dutch word names another.
      for (const [k, v] of Object.entries(w.nl)) expect(String(v), k).not.toMatch(/\bHome\b/);
    }
  });

  it("ticks what happened, from the company's records: the passkey, an invoice of their own, a trap Purser found", () => {
    expect(stepsDone({ face: false, items: [] })).toEqual({ face: false, own: false, trick: false });
    expect(stepsDone({ face: true, items: [{}, {}] })).toEqual({ face: true, own: false, trick: false });
    expect(stepsDone({ face: true, items: [{}, { own: true }] })).toEqual({ face: true, own: true, trick: false });
    expect(stepsDone({ face: false, items: [{ trap: true }] })).toEqual({ face: false, own: false, trick: true });
    // The page holds this very text, whatever built it.
    expect(page).toContain(`const stepsDone=${STEPS_DONE_JS};`);
    expect(JSON.parse(/WL_STEPS=(\[[^\]]*\])/.exec(page)![1]!.replace(/'/g, '"'))).toEqual(["face", "own", "trick"]);
    // A trap is one Purser stopped for, as the engine answers it: with no "practice" on it, since that is said only of one it read back without a finding.
    const trap = runInNewContext(`const wlOwn=(i)=>i.mine===true;${/const wlTrap=.*?(?=,wlDone=)/.exec(page)![0]};wlTrap`) as (i: object) => boolean;
    for (const f of [{ code: "possible_fraud", level: "block" }, { code: "possible_duplicate", level: "review" }, { code: "pressure_language", level: "review" }]) expect(trap({ findings: [f] }), f.code).toBe(true);
    // A supplier that is only new, or a small remark, is none; a company's own bill neither, but for text that was hidden in its PDF.
    for (const i of [{ practice: true, findings: [] }, { findings: [{ code: "new_supplier", level: "wait" }] }, { practice: true, findings: [{ code: "overdue", level: "warn" }] }, { mine: true, findings: [{ code: "possible_fraud", level: "block" }] }, { findings: [{ code: "sandbox_real_iban", level: "block" }, { code: "possible_fraud", level: "block" }] }]) expect(trap(i), JSON.stringify(i)).toBe(false);
    expect(trap({ mine: true, findings: [{ code: "new_supplier", level: "wait" }, { code: "hidden_text", level: "review" }] })).toBe(true);
  });

  it("starts with nothing: no invoice is made, read or paid by this page, and Face ID waits for a press", () => {
    const at = page.indexOf("async function welcomeView("), view = page.slice(at, page.indexOf("\n\n", at));
    // What it asks the server for is the list of invoices, for its ticks. (29 Dec 2026, the owner: no invoices that use up Claude before somebody asks for one.)
    expect([...view.matchAll(/(?:wlSoft|api|engineCall)\(('[^']*')/g)].map((m) => m[1])).toEqual(["'/v1/engine/invoices'"]);
    expect(view).not.toMatch(/liveMake|liveRun|sandbox\/generate|\/pay\b|practice-limit/);
    expect(view).toMatch(/face=async\(b\)=>\{[^\n]*await wlKeyed\(\)/);
    // Later is an answer too, and the three things to do are links: an invoice of one's own, a trap, a look around.
    expect(view).toContain("wlMark('later')");
    expect([...view.matchAll(/card\('(\w+)','[\w-]+','(#[^']*)'\)/g)].map((m) => m.slice(1))).toEqual([["own", "#/own"], ["trick", "#/fool"], ["look", "#/overview"]]);
  });

  it("asks one question on Fool Purser, makes one invoice for one press, and says what the engine answered", () => {
    expect(Object.keys(FOOL_WORDS.nl)).toEqual(Object.keys(FOOL_WORDS.en));
    for (const k of TRAPS) for (const l of ["en", "nl"] as const) expect(FOOL_WORDS[l][k].length, k).toBeGreaterThan(5);
    const calls = [...FOOL_JS.matchAll(/liveMake\(\{[^}]*\}/g)].map((m) => m[0]); expect(calls).toEqual(["liveMake({pack:'fraud_week',n:1,trap:k,seed}"]);
    // An answer that was lost keeps its seed, so the same press again is the same invoice; an answer that came ends it.
    expect(FOOL_JS).toContain("seed=seeds[k]||(seeds[k]='fool-'+crypto.randomUUID())"); expect(FOOL_JS).toMatch(/throw last\.error[^;]*;delete seeds\[k\];/);
    // "Caught" is said of an invoice the record holds back, and of no other; what got through is said as plainly.
    expect(FOOL_JS).toContain("got=wlHeld(i)"); expect(FOOL_JS).toMatch(/h:got\?FO_W\.got:FO_W\.not/);
    expect(FOOL_JS).not.toMatch(/innerHTML|\/approve|\/pay\b/);
  });

  it("lets a person switch on that Purser pays its own small practice invoices, in the Sandbox, and off again", () => {
    for (const w of [WELCOME_WORDS.en, WELCOME_WORDS.nl]) { expect(w.pl_q).toContain("{max}"); expect(w.pl_p).toContain("{max}"); }
    const at = page.indexOf("async function practiceRow("), row = page.slice(at, page.indexOf("\n\n", at));
    expect(row).toContain("body:l?{on:false}:{}"); expect(row).toMatch(/if\(!l&&!may\)return null/);
  });

  it("puts an invoice on paper as text: a ring only round an account that is not the supplier's, and ticks only where every check passed", () => {
    for (const js of [STAGE_JS, HUB_JS, WELCOME_JS]) expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
    const { f } = openConsole<{ f: (i: object | null, o: object) => FakeElement }>("{f:sgSheet}", () => no(404, "none"), {});
    const inv = { id: "AP-1", vendor: "<b>Evil</b> B.V.", invoice_no: "1", total: "240.00", currency: "EUR", account_ending: "4931", findings: [] as object[] }, all = (e: FakeElement) => [e, ...e.descendants()], has = (e: FakeElement, c: string) => all(e).filter((x) => x.className.split(" ").includes(c)).length;
    const fraud = { ...inv, findings: [{ code: "possible_fraud", level: "hold", signals: [{ code: "bank_details_changed", asked: "IBAN ...4931", on_file: "IBAN ...2051" }] }] };
    const good = f(inv, { as: "ok", to: "x" }), bad = f(fraud, { as: "stop", to: "x" }), none = f(null, { to: "x" });
    expect(good.textContent).toContain("<b>Evil</b> B.V."); expect([has(good, "iv-ok"), has(good, "iv-w")]).toEqual([3, 0]);
    expect([has(bad, "iv-ok"), has(bad, "iv-w")]).toEqual([0, 1]); expect(bad.textContent).toMatch(/4931.*2051.*Stopped/);
    // A note of a check, or a state nobody gave: no tick. The empty form says nothing of anybody.
    expect(has(f(fraud, { as: "sign", to: "x" }), "iv-ok")).toBe(0); expect(has(f(inv, { to: "x" }), "iv-ok")).toBe(0); expect(has(none, "iv-ok") + has(none, "iv-s")).toBe(0);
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

  it("knows what Purser stopped, what waits for a person and what is only new", () => {
    const [held, big, small] = runInNewContext(`const WL_MAX=50000,toCents=(v)=>Math.round(Number(v)*100),isCn=(i)=>i.doc_kind==='credit_note',cnIn=()=>false;${cut(/const ownSays=/, "const OWN_IC")};${cut(/const ASK_CODES=/, "function askWhy(")};${/const newSup=.*/.exec(page)![0]};${cut(/const wlSize=/, "const wlTrap")};[wlHeld,wlBig,wlSmall]`) as ((i: object) => boolean)[];
    const inv = (x: object) => ({ id: "AP-1", status: "ready", currency: "EUR", total: "500.00", practice: true, ...x });
    expect(small!(inv({}))).toBe(true);
    // One cent above the limit, another currency, the company's own bill, or one a check asks a person about: the person signs.
    for (const x of [{ total: "500.01" }, { currency: "GBP", total: "10.00" }, { practice: false, total: "10.00" }, { status: "waiting_cfo", total: "900.00" }, { total: "10.00", findings: [{ code: "unusual_amount", level: "warn" }] }]) { expect(big!(inv(x)), JSON.stringify(x)).toBe(true); expect(small!(inv(x)), JSON.stringify(x)).toBe(false); }
    for (const status of ["blocked", "needs_review"]) expect(held!(inv({ status })), status).toBe(true);
    // A supplier that is only new is checked once and signed; with any other finding that holds it, it is stopped.
    expect(held!(inv({ status: "needs_vendor", findings: [{ code: "new_supplier", level: "wait" }, { code: "overdue", level: "warn" }] }))).toBe(false);
    for (const f of [{ code: "hidden_text", level: "review" }, { code: "earlier_account_unread", level: "wait" }, { code: "possible_fraud", level: "block" }]) expect(held!(inv({ status: "needs_vendor", findings: [{ code: "new_supplier", level: "wait" }, f] })), f.code).toBe(true);
    // The company's own (./cloud/src/ownInvoice.ts): what passed is not among what is stopped; anything less still is.
    expect(held!(inv({ status: "blocked", practice: false, own: { say: "pay" } }))).toBe(false);
    for (const own of [{ say: "check" }, { say: "hold" }, { say: "yes" }, null]) expect(held!(inv({ status: "blocked", practice: false, own })), JSON.stringify(own)).toBe(true);
  });

  it("says why a ready invoice is not paid yet, and claims a limit only where there is one", () => {
    const why = runInNewContext(`const WL_MAX=50000,heldWhy=()=>'far more',td=(k,v)=>k+' '+v.id,pmw=(k,v)=>k+(v?' '+(v.amount??v.why):''),ma=(c,v)=>c+v,mc=(c,n)=>c+(n/100).toFixed(2);${cut(/const ASK_CODES=/, "function payState(")};askWhy`) as (x: object, pl?: object) => { alone: boolean; why: string };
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
    // It may be the same bill as another one (1 Jan 2027, cloud/src/sameBill.ts): never said to be paid alone, unless a person said that it is another bill.
    const two = (other_bill: boolean) => lim(true, { total: "20.00", double: { id: "AP-0001", answered: other_bill ? "other_bill" : null } }); expect([why(two(false)), why(two(true)).alone, why({ ...small, double: { id: "AP-0001", answered: null } }, pl).alone]).toEqual([{ alone: false, why: "n_check w_two AP-0001" }, true, false]);
    expect(asks.length).toBe(12); // 1 Jan 2027: and VAT where none is expected, and a bill that names a closed order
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

  it("has the same words in both languages, and none is empty; two screens, one button that says where it leads", () => {
    expect(Object.keys(OPENING_WORDS.nl)).toEqual(Object.keys(OPENING_WORDS.en));
    for (const w of [OPENING_WORDS.en, OPENING_WORDS.nl]) { expect([w.go.length, w.a.length]).toEqual([2, 3]); for (const v of Object.values(w).flat()) expect(v.length).toBeGreaterThan(0); }
    expect(OPENING_WORDS.en.h1.join(" ")).toBe("Thank you for testing Purser."); expect(OPENING_WORDS.nl.h1.join(" ")).toBe("Dank je wel voor het testen van Purser.");
    expect(OPENING_CSS).toMatch(/--po-bg: var\(--bg\); --po-ink: var\(--text\)/); expect(OPENING_CSS).not.toMatch(/gradient/);
    // Every word another file takes from here is there, in both languages.
    const said = /const PO_S=(\{.*?\}\}),poS=/s.exec(OPENING_JS)![1]!, first = JSON.parse(said) as Record<string, Record<string, unknown>>;
    for (const m of page.matchAll(/poS\('(\w+)'\)/g)) for (const l of ["en", "nl"]) expect(first[l]![m[1]!], `${l} ${m[1]}`).toBeTruthy();
    // One button in all: nothing else on it can be pressed.
    expect(OPENING_JS.match(/el\('(?:button|a)'/g)).toEqual(["el('button'"]);
  });

  it("is an example: it asks the server for nothing, and changes nothing", () => {
    expect([...OPENING_JS.matchAll(/(?:api|wlSoft|engineCall)\(/g)]).toEqual([]);
    expect(OPENING_JS).not.toMatch(/fetch\(|credentials|\/v1\/|\/approve|\/pay\b|practice-limit/);
    for (const w of [OPENING_WORDS.en, OPENING_WORDS.nl]) { expect(w.test).toMatch(/An example|Een voorbeeld/); }
  });

  it("shows a supplier's words as text and never as page, and asks for no picture from anywhere", () => {
    expect(OPENING_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|setAttribute\('style'|\beval\(|new Function|\.toString\(\)/);
    expect(OPENING_CSS).not.toMatch(/url\((?!"data:image\/svg\+xml)/);
    expect(page).toContain(OPENING_JS);
  });

  it("shows a practice invoice as the Sandbox makes it, with the ring where its account stands", () => {
    for (const x of Object.values(OPENING_INVOICES)) {
      expect(x.src).toMatch(/^data:image\/webp;base64,/); expect(x.src.length).toBeLessThan(130_000); expect(x.ratio).toBeCloseTo(1.4142, 2);
      const [x0, y0, x1, y1] = x.account; expect(x0).toBeGreaterThan(0); expect(x1).toBeGreaterThan(x0 + 0.1); expect(y1).toBeGreaterThan(y0); expect(y1).toBeLessThan(1);
    }
    // It is said to who cannot see it, and the page itself carries the Sandbox's own mark (src/engine/sandboxDocs.ts).
    for (const w of [OPENING_WORDS.en, OPENING_WORDS.nl]) expect(w.test).toMatch(/test money|testgeld/);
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
    expect(cut(/async function route\(anew\)/, "\n}\n")).toContain("pwFilm('openingView')");
    const first = cut(/async function pwPlay\(\)/, "async function openingView(");
    expect(first).not.toMatch(/\b(?:PO_W|PO_I)\b/);
    expect(first).not.toMatch(/openingView\(/);
  });

  it("a company without a name yet is called your company, and any other by its own", () => {
    const firm = runInNewContext(`const wlp=()=>'Your company';${/const wlFirm=.*/.exec(page)![0]};wlFirm`) as (n: unknown) => string;
    for (const n of ["", null, undefined]) expect(firm(n)).toBe("Your company");
    for (const n of ["Pilot 07", "Bakker Techniek", "Pilot Pen B.V."]) expect(firm(n)).toBe(n);
  });

  it("a tab that stood open opens itself again when a newer page is served, and never while somebody types (28 Dec 2026)", async () => {
    const code = `let LOOKED=0;${cut(/const inUse=\(\)=>WORK/, "return true}\n")}return true}`, at = async (o: { version?: string; served: unknown; age?: number; dialog?: boolean; typed?: boolean; draft?: string; notice?: string; asking?: number; late?: boolean }) => {
      let reloads = 0, asked = false;
      const renewed = runInNewContext(`${code.split("window.addEventListener")[0]};renewed`, { CFG: { version: o.version }, WORK: { busy: 0 }, api: { busy: o.asking ?? 0 }, fbDraft: o.draft ?? "", notice: o.notice ?? null, Date: { now: () => o.age ?? 3_600_000 }, AbortSignal, location: { reload: () => { reloads++; } },
        document: { querySelector: () => (o.dialog || (o.late && asked) ? {} : null), querySelectorAll: () => (o.typed ? [{ value: "half a word", defaultValue: "" }] : []) },
        fetch: async () => { asked = true; if (o.served instanceof Error) throw o.served; return { json: async () => ({ version: o.served }) }; } }) as () => Promise<boolean>;
      return [await renewed(), reloads];
    };
    expect(await at({ version: "a", served: "b" })).toEqual([true, 1]);
    for (const o of [{ version: "a", served: "a" }, { version: "a", served: "b", age: 60_000 }, { version: "a", served: "b", dialog: true }, { version: "a", served: "b", typed: true }, { version: "a", served: "b", draft: "a note" }, { version: "a", served: "b", notice: "Your visit ended" }, { version: "a", served: "b", asking: 1 }, { version: "a", served: "b", late: true }, { version: "a", served: undefined }, { version: "a", served: new Error("no network") }, { served: "b" }]) expect(await at(o), JSON.stringify(o)).toEqual([false, 0]);
    // A link with a key in it waits for the answer, so the key is still in the address when the page opens again.
    expect(page).toMatch(/if\(\/\^#\\\/\(\?:start\|enrol\)\\\?\/\.test\(location\.hash\)&&await r\)return;route\(\)/);
  });
});

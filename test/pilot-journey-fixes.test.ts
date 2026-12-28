// What the owner's own pilot run in a real browser found, 16 Dec 2026 (test/browser/pilot-journey.check.ts walks it):
// an exit report that stayed empty until the 30-day programme was started though invoices were in; the operator's own
// set-up lines (a Worker var, a wrangler command) on the customer's pilot page; an English page with the payment's
// terms in Dutch; a Platform list that did not show the company just made; a sandbox counter that stayed at 0.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AWX_JS } from "../cloud/src/awxActUi.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { consolePage } from "../cloud/src/console.js";

const html = consolePage("n", { origin: "https://app.example", rpId: "app.example", mailDomain: "", engine: true });
const between = (a: string, b: string) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a) + 1));
const en = MESSAGES.en as Record<string, string>, nl = MESSAGES.nl as Record<string, string>;

describe("the pilot's pages after the owner's own run", () => {
  it("the exit report shows what was measured as soon as invoices are in, started or not", () => {
    const exit = between("async function exitView(){", "\n}\n");
    expect(exit).toContain("if(!P.started&&!(P.checks&&P.checks.all&&P.checks.all.invoices>0)){");
    // 25 Dec 2026: every pilot has its own days (P.window), also with the practice schedule never started. The report
    // said "the 30-day programme is not started" on the last day of a pilot.
    expect(exit).toContain("P.period?vxPeriod(P.period):P.window?xrWindow(P.window):xrw('no_period')");
    expect(html).not.toMatch(/programme is not started|programma van 30 dagen is niet gestart/);
    const W = (left: number, ended: "days" | "invoices" | null) => ({ started_at: "2026-12-01T09:00:00.000Z", ends_at: "2026-12-31T09:00:00.000Z", days_left: left, ended });
    const say = new Function("xrw", "day", `${between("const xrWindow=", "\nasync function exitView(){")}\nreturn xrWindow;`)((k: string, v: { d: number; n: number; end: string }) => `${k} ${v.d}/${v.n} ${v.end}`, (iso: string) => iso.slice(0, 10)) as (w: ReturnType<typeof W>) => string;
    expect([say(W(30, null)), say(W(1, null)), say(W(4, "invoices")), say(W(0, "days"))]).toEqual(["window 1/30 2026-12-31", "window 30/30 2026-12-31", "window 27/30 2026-12-31", "window_over 30/30 2026-12-31"]);
    expect(html).toContain('"no_period"');
  });

  it("the customer's pilot page says Claude does not read here, without the operator's set-up lines", () => {
    const pilot = between("async function pilotView(", "\nasync function exitView(){");
    expect(pilot).not.toContain("operator_sets");
    expect(pilot).not.toContain("cs.pp.operator");
    expect(pilot).toContain("t('cs.pp.claude_why')");
    for (const m of [en, nl]) { expect(m["cs.pp.claude_why"]).toBeTruthy(); expect(m["cs.pp.claude_why"]).not.toMatch(/wrangler|Worker|ENGINE_CLAUDE|KEY/); }
    expect(en["cs.pp.operator"]).toBeUndefined();
  });

  it("the first run sets the company's language to the page's, so a payment's terms read in the language of the page", () => {
    const start = between("function startView(q){", "function enrolView(q){");
    expect(start).toContain("const nameIt=()=>api('/v1/company',{method:'POST',token:key,body:{language:L.lang,...(name.value.trim()&&name.value.trim()!==info.tenant.name?{name:name.value.trim()}:{})}});");
    expect(start.split("await nameIt()").length - 1, "before either way in").toBe(2);
  });

  it("the first run of a sandbox company goes straight to its five minutes: no inbox note, no paragraph", () => {
    const start = between("function startView(q){", "function enrolView(q){");
    const sandbox = start.slice(start.indexOf("if(m.sandbox&&m.sandbox.on){"), start.indexOf("const make=btn(t('cs.make_runner_key')"));
    expect(sandbox).toContain("stageOf([note(t('cs.starter_gone'),'ok'),m.inbox?inbox:null,w5,go,");
    expect(sandbox).not.toContain("cs.sbx.next");
  });

  it("the first run asks for a second way in, and no page promises a recovery that needs a second Purser admin (22 Dec 2026)", () => {
    const start = between("function startView(q){", "function enrolView(q){");
    expect(start).toContain("sa.href='#/settings?at=people'");
    expect(start.split(",second,").length - 1, "a sandbox company and an ordinary one").toBe(2);
    // It promises nothing, and since 26 Dec 2026 it does not say how many people of Purser there are.
    expect(en["cs.lost.platform"]).toMatch(/Do not count on Purser to let you back in\./);
    expect(nl["cs.lost.platform"]).toMatch(/Reken er niet op dat Purser je weer binnenlaat\./);
    for (const k of ["cs.lost.platform", "cs.cont.w.one_approver"]) for (const m of [en, nl]) expect(m[k]).not.toMatch(/admins|beheerders|there is one|er is er één/);
    for (const m of [en, nl]) for (const k of ["cs.second.h", "cs.second.p", "cs.second.go", "cs.lost.second", "cs.cont.w.one_approver"]) expect(m[k], k).toBeTruthy();
    // The words are true while the owner's own list of people names one: a second one changes them (docs/security/owner-actions.md).
    expect(readFileSync("docs/security/owner-actions.md", "utf8")).toContain("cs.lost.platform");
  });

  it("the Platform page shows the company just made in its list, and says once that it is made", () => {
    const pf = html.slice(html.indexOf("function platformView(q){"));
    expect(pf).toContain("const again=await adminCall('/v1/admin/companies');if(again.r.ok)draw(again.j,said);else nOut.replaceChildren(...said)");
    expect(pf).toContain("const draw=async(j,made)=>{");
    expect(en["cs.pf.new.done"]).toBe("{slug} is made.");
    expect(nl["cs.pf.new.done"]).toBe("{slug} is gemaakt.");
  });

  it("the sandbox counts again after invoices go in, and points to where they are", () => {
    const sb = between("async function sandboxView(){", "\n}\n");
    expect(sb).toContain("const recount=()=>{boardAgain();return api('/v1/sandbox').then((s)=>{used(s.invoices||{})}).catch(()=>{})};");
    expect(sb.split("recount();").length - 1).toBe(2);
    expect(sb).toContain("seeLink()");
    for (const m of [en, nl]) expect(m["cs.sbx.see"]).toBeTruthy();
  });

  // 17 Dec 2026: the tile counted only the 30-day programme's planted fraud cases, so a scenario pack's stopped fraud
  // read "0 of 0" while the checks below it had stopped three. With no planted case released, the tile counts what
  // Purser's checks stopped as fraud or duplicate, and says so; the section points to the checks' table.
  it("the exit report's fraud tile counts the checks' stops when no planted case was released", () => {
    expect(html).toContain("F.sent?vxFig(xrw('k_fraud'),F.outcomes.stopped,xrw('k_fraud_s',{sent:F.sent})):vxFig(xrw('k_stop'),C.all.stopped,xrw('k_stop_s',{y:C.yours.stopped,p:C.practice.stopped}))");
    expect(html).toContain("F.sent?null:el('p','vx-fine',xrw('fraud_none'))");
    // Not "fraud cases": most are the same bill twice. And whose they are: of the company's own, and of the practice ones.
    expect(html).toContain('"k_stop":"Fraud and duplicates stopped","k_stop_s":"never paid: {y} of your own invoices, {p} practice ones"');
    expect(html).toContain('"fraud_none":"No fraud case has been planted yet.');
  });
  // 25 Dec 2026: "0 of 100; 0 read without Claude" stood beside 22 invoices Claude had read none of. Only the documents that
  // came in after Claude's reads were used, or turned off, are counted apart (cloud/src/pilotReads.ts parser_only).
  it("the report never says that nothing was read without Claude", () => {
    expect(html).toContain("xrw(R.parser_only?'k_reads_p':'k_reads_s',{max:R.allowance,p:R.parser_only})");
    expect(html).toContain('"k_reads_s":"of {max}","k_reads_p":"of {max}; {p} more were read by Purser itself"');
    expect(html).toContain('"k_reads_s":"van {max}","k_reads_p":"van {max}; nog {p} las Purser zelf"');
  });
});

describe("the number beside Invoices, read again after something was done", () => {
  // The menu's mark, a session, and a server whose answers wait until the test lets them go.
  const world = () => {
    const mark: { n?: string } = {}, asked: string[] = [], timers: (() => void)[] = [], gates: (() => void)[] = [];
    const w = { S: { token: "a" } as { token: string } | null, items: 3, fail: false };
    const src = TODAY_JS.slice(TODAY_JS.indexOf("let NAV_N=null"), TODAY_JS.indexOf("/** The heading and its line, what needs"));
    const page = new Function("w", "me", "api", "homeCount", "document", "setTimeout", "clearTimeout", `with(w){${src};return {navCount,navCountOnce,navCountSoon}}`)(
      w, () => Promise.resolve({}),
      (path: string) => { asked.push(path); const n = w.items, fail = w.fail; return new Promise((ok, no) => gates.push(() => fail ? no(new Error("403")) : ok({ items: Array.from({ length: n }, () => ({ status: "ready" })) }))); },
      (_m: object, items: unknown[]) => ({ n: items.length }), { querySelector: () => ({ dataset: mark }) }, (f: () => void) => timers.push(f), () => { timers.length = 0; }) as { navCount(m: object, items: unknown[], stands?: object, over?: boolean | null): void; navCountOnce(): Promise<void>; navCountSoon(): void };
    const settle = async () => { for (let i = 0; i < 6; i++) { gates.splice(0).forEach((g) => g()); await new Promise((r) => setImmediate(r)); } };
    return { w, mark, asked, page, gates, settle, late: () => timers.splice(0).forEach((f) => f()) };
  };
  it("never shows one company's number to the next one signed in here", async () => {
    const x = world(); void x.page.navCountOnce(); await x.settle(); expect(x.mark.n).toBe("3");
    // Signing out is itself a request that changes something: its re-read comes when nobody is signed in.
    x.page.navCountSoon(); x.w.S = null; x.late();
    x.w.S = { token: "b" }; x.w.fail = true; void x.page.navCountOnce();
    expect(x.mark.n, "gone before the next company's own number is read").toBeUndefined();
    await x.settle(); expect(x.mark.n, "and it stays away when that cannot be read").toBeUndefined();
  });
  it("keeps the newest answer when an older one comes in after it", async () => {
    const x = world(); void x.page.navCountOnce(); await new Promise((r) => setImmediate(r)); const older = x.gates.splice(0);
    x.w.items = 2; x.page.navCountSoon(); x.late(); await x.settle(); expect(x.mark.n).toBe("2");
    older.forEach((g) => g()); await x.settle(); expect(x.mark.n).toBe("2");
  });
  it("counts nothing once Home said the pilot is over, and never reads that notice from another page", async () => {
    const x = world(), home = (over: boolean | null) => x.page.navCount({}, [1, 2, 3], undefined, over);
    home(null); expect(x.mark.n, "no pilot").toBe("3"); home(false); expect(x.mark.n).toBe("3");
    home(true); expect(x.mark.n).toBeUndefined();
    x.page.navCountSoon(); x.late(); await x.settle(); expect(x.mark.n, "something was done on another page").toBeUndefined();
    // GET /v1/pilot/summary by an owner counts as having read that the pilot ended (cloud/src/pilotEnd.ts): only Home, which says so, asks it.
    expect(x.asked).not.toContain("/v1/pilot/summary");
    home(false); x.page.navCountSoon(); x.late(); await x.settle(); expect(x.mark.n, "and it counts again after more days were given").toBe("3");
  });
});

describe("what the payee's bank said, in words", () => {
  it("never tells a refusal as if the bank could not say", () => {
    const line = /const nameSaid=.*;/.exec(AWX_JS)![0], said = new Function("aw", `${line}return nameSaid`)((k: string) => k) as (n: { code: string; match: string | null; source: string }) => string;
    const of = (code: string, match: string | null = null, source = "airwallex") => said({ code, match, source });
    expect(of("VERIFIED", "FULL_MATCH")).toBe("nc_yes");
    expect([of("CANNOT_VERIFY"), of("EXTERNAL_SERVICE_UNAVAILABLE")]).toEqual(["nc_no", "nc_no"]);
    // Another holder, half a name, another kind of holder, no such account, no name in the answer, an answer nobody knows.
    expect([of("VERIFIED", "NOT_MATCHED"), of("VERIFIED", "PARTIAL_MATCH"), of("VERIFIED", "FULL_MATCH_INCORRECT_TYPE"), of("INVALID"), of("VERIFIED"), of("NEW_CODE")]).toEqual(Array(6).fill("nc_bad"));
    expect(of("INVALID", null, "stand-in")).toBe("nc_bad nc_sim");
    expect(AWX_JS.match(/nc_bad:'/g), "in English and in Dutch").toHaveLength(2);
  });
});

// What the owner's own pilot run in a real browser found, 16 Dec 2026 (test/browser/pilot-journey.check.ts walks it):
// an exit report that stayed empty until the 30-day programme was started though invoices were in; the operator's own
// set-up lines (a Worker var, a wrangler command) on the customer's pilot page; an English page with the payment's
// terms in Dutch; a Platform list that did not show the company just made; a sandbox counter that stayed at 0.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/ui/i18n.js";
import { consolePage } from "../cloud/src/console.js";

const html = consolePage("n", { origin: "https://app.example", rpId: "app.example", mailDomain: "", engine: true });
const between = (a: string, b: string) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a) + 1));
const en = MESSAGES.en as Record<string, string>, nl = MESSAGES.nl as Record<string, string>;

describe("the pilot's pages after the owner's own run", () => {
  it("the exit report shows what was measured as soon as invoices are in, started or not", () => {
    const exit = between("async function exitView(){", "\n}\n");
    expect(exit).toContain("if(!P.started&&!(P.checks&&P.checks.all&&P.checks.all.invoices>0)){");
    expect(exit).toContain("P.period?vxPeriod(P.period):xrw('no_period')");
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
    expect(en["cs.lost.platform"]).toMatch(/cannot restore your access today: a recovery needs two Purser admins .* there is one\./);
    expect(nl["cs.lost.platform"]).toMatch(/kan je toegang nu niet herstellen: daarvoor zijn twee Purser-beheerders nodig .* er is er één\./);
    for (const m of [en, nl]) for (const k of ["cs.second.h", "cs.second.p", "cs.second.go", "cs.lost.second", "cs.cont.w.one_approver"]) expect(m[k], k).toBeTruthy();
    // The words are true while the owner's own list of people names one: a second one changes them (docs/security/owner-actions.md).
    expect(readFileSync("docs/security/owner-actions.md", "utf8")).toContain("cs.lost.platform");
  });

  it("the Platform page shows the company just made in its list, and says once that it is made", () => {
    const pf = html.slice(html.indexOf("function platformView(){"));
    expect(pf).toContain("const again=await adminCall('/v1/admin/companies');if(again.r.ok)draw(again.j,said);else nOut.replaceChildren(...said)");
    expect(pf).toContain("const draw=async(j,made)=>{");
    expect(en["cs.pf.new.done"]).toBe("{slug} is made.");
    expect(nl["cs.pf.new.done"]).toBe("{slug} is gemaakt.");
  });

  it("the sandbox counts again after invoices go in, and points to where they are", () => {
    const sb = between("async function sandboxView(){", "\n}\n");
    expect(sb).toContain("const recount=()=>api('/v1/sandbox').then((s)=>{meter.textContent=used(s.invoices||{})}).catch(()=>{});");
    expect(sb.split("recount();").length - 1).toBe(2);
    expect(sb).toContain("seeLink()");
    for (const m of [en, nl]) expect(m["cs.sbx.see"]).toBeTruthy();
  });

  // 17 Dec 2026: the tile counted only the 30-day programme's planted fraud cases, so a scenario pack's stopped fraud
  // read "0 of 0" while the checks below it had stopped three. With no planted case released, the tile counts what
  // Purser's checks stopped as fraud or duplicate, and says so; the section points to the checks' table.
  it("the exit report's fraud tile counts the checks' stops when no planted case was released", () => {
    expect(html).toContain("F.sent?vxFig(xrw('k_fraud'),F.outcomes.stopped,xrw('k_fraud_s',{sent:F.sent})):vxFig(xrw('k_fraud'),C.all.stopped,xrw('k_fraud_c'))");
    expect(html).toContain("F.sent?null:el('p','vx-fine',xrw('fraud_none'))");
    expect(html).toContain('"k_fraud_c":"fraud and duplicates Purser');
    expect(html).toContain('"fraud_none":"The 30-day programme has released no planted fraud case yet.');
  });
});

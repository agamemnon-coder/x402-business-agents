// The hands-on page at /try (cloud/src/tryPage.ts): one page, one script under the console's nonce policy, values put
// on the page only as text, timers only for the three things that need one, the token read from the fragment and then
// removed from the address bar, and every word in cloud/src/tryCopy.ts inside each screen's budget.
import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { consoleCsp } from "../cloud/src/console.js";
import { PERMISSIONS_POLICY } from "../cloud/src/baseHeaders.js";
import * as COPY from "../cloud/src/tryCopy.js";
import { BOOKS_JS, NOSCRIPT_LEAD, PROOF_URL, RUNS_URL, SIGN_JS, TRY_SILK_JS, tryPage } from "../cloud/src/tryPage.js";
import { AGENTS_CSS, AGENTS_JS } from "../cloud/src/try/agentsScene.js";
import { ENTRY_CSS, ENTRY_JS } from "../cloud/src/try/entry.js";
import { SILK_HTML } from "../src/ui/silk.js";
import { DESIGN_PARTNER_URL } from "../src/config/brand.js";
import { FILM_URL } from "../src/config/brand.js";
import { AMOUNT_JS, normaliseAmount } from "../cloud/src/try/amount.js";
import { liveRuns } from "../src/redesign/runs.js";
import { ICONS } from "../src/ui/icons.js";
import { icon } from "../src/redesign/ui.js";
import { siteHeader } from "../cloud/src/siteHeader.js";
import { START_CSS } from "../cloud/src/try/run.js";
import { NEG_TRY_JS, negKitJs } from "../cloud/src/try/negotiateKit.js";
import { scriptBlocks, scriptBody, textOutsideTags, withoutBlocks } from "./support/scriptBlocks.js";
import { ORIGIN, RP, testCloud, type TestCloud } from "./support/cloud.js";

const html = tryPage("n0nce", { origin: ORIGIN, rpId: RP });
const script = (() => {
  const blocks = scriptBlocks(html);
  // 14 Nov: one script still; the visual layer (cloud/src/try/visuals.ts) is a block at its end, under the same rules.
  expect(blocks).toHaveLength(1);
  return scriptBody(blocks[0]!);
})();
/** A word is a run of non-space characters with a letter or a digit in it ("·" and "…" are not words). */
const words = (...s: string[]) => s.join(" ").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

let c: TestCloud;
beforeEach(() => { c = testCloud({ engine: true }); });
afterEach(() => c.close());

describe("GET /try", () => {
  it("is served with a fresh nonce on its one script and its one stylesheet, under the console's own policy and headers", async () => {
    const a = await c.fetch(`${ORIGIN}/try?v=1`);
    const b = await c.fetch(`${ORIGIN}/try?v=1`);
    expect(a.status).toBe(200);
    expect(a.headers.get("content-type")).toMatch(/text\/html/);
    const csp = a.headers.get("content-security-policy")!;
    const n = /'nonce-([^']+)'/.exec(csp)![1]!;
    expect(n).not.toBe(/'nonce-([^']+)'/.exec(b.headers.get("content-security-policy")!)![1]);
    expect(csp).toBe(consoleCsp(n));
    const page = await a.text();
    expect(scriptBlocks(page)).toHaveLength(1); // the release's page (?v=1); /try adds the product frame
    expect(page).toContain(`<script type="module" nonce="${n}">`);
    expect(page).toContain(`<style nonce="${n}">`);
    // The same headers as the console's page, the policy's nonce aside, and /try's canonical address (20 Nov: the
    // public pages are indexable; src/lib/siteIndex.ts).
    const cons = await c.fetch(`${ORIGIN}/`);
    const rest = (r: Response) => Object.fromEntries([...r.headers].filter(([k]) => k !== "content-security-policy" && k !== "link" && k !== "x-request-id" && k !== "permissions-policy"));
    expect(rest(a)).toEqual(rest(cons));
    // But the Payment Request API (4 Dec, spc-approvals): the console approves through Secure Payment Confirmation
    // (payment=(self)); /try does not, so it keeps it off (payment=()), the rest of the policy the same.
    expect(a.headers.get("permissions-policy")).toBe(PERMISSIONS_POLICY);
    // 13 Dec 2026: and the microphone for its own origin, to talk to Purser by voice (cloud/src/consoleVoice.ts); /try keeps it off.
    expect(cons.headers.get("permissions-policy")).toBe(PERMISSIONS_POLICY.replace("payment=()", "payment=(self)").replace("microphone=()", "microphone=(self)"));
    expect(a.headers.get("link")).toBe('<https://purseragent.com/try>; rel="canonical"');
    expect(cons.headers.get("link")).toBeNull();
  });

  it("loads from a cloud with an engine, and the session the page holds reads that engine", async () => {
    const t = await c.tenant("visitor");
    expect((await c.fetch(`${ORIGIN}/try`)).status).toBe(200);
    expect((await c.fetch(`${ORIGIN}/try`, { method: "HEAD" })).status).toBe(200);
    const inv = await c.req("GET", "/v1/engine/invoices", { key: t.session });
    expect(inv.status).toBe(200);
    expect(inv.json.items).toEqual([]);
    const ev = await c.req("GET", "/v1/engine/events?after=0&limit=200", { key: t.session });
    expect(ev.status).toBe(200);
  });

  it("leaves the console where it was", async () => {
    expect((await c.fetch(`${ORIGIN}/`)).status).toBe(200);
    expect(await (await c.fetch(`${ORIGIN}/`)).text()).toContain("<title>Purser Cloud</title>");
    expect((await c.fetch(`${ORIGIN}/try/other`)).status).toBe(404);
  });
});

describe("the page", () => {
  it("has no inline handlers, no javascript: links and no style attributes, and its script parses", () => {
    const markup = withoutBlocks(html, ["script", "style"]);
    expect(markup).not.toMatch(/\son[a-z]+\s*=/i);
    expect(markup).not.toMatch(/javascript:/i);
    expect(markup).not.toMatch(/\sstyle\s*=/i);
    expect(() => new Script(`(async()=>{${script}})`)).not.toThrow();
  });

  it("puts values on the page only as text: no innerHTML or any other HTML sink, no eval", () => {
    expect(script).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/);
  });

  it("never says stand-in", () => {
    expect(html).not.toMatch(/stand-in/i);
    for (const group of Object.values(COPY)) expect(JSON.stringify(group)).not.toMatch(/stand-in/i);
  });

  // 14 Nov (in-app browsers): also the passkey prompt's 30 s limit and Copy link's 1.5 s wait for the clipboard.
  it("uses a timer only for polling, the session's renewal, the running time of an open Claude call, the passkey's limit, Copy link and the live quote's countdown", () => {
    // 15 Nov: the negotiation's shared view (cloud/src/try/negotiateKit.ts, one block of the script) has its own display
    // timers (the bars' count-up and the hash typing out; none under prefers-reduced-motion), test/negotiate-*.ts's.
    const kit = `${negKitJs()}\n${NEG_TRY_JS}`;
    expect(script).toContain(kit);
    // 21 Nov (Max: "the same high flow background"): the site's wave (src/ui/wave.ts, its own animation frame, still under
    // prefers-reduced-motion and paused off screen) is the page's own block too, outside this count.
    // 13 Dec 2026: the silk light (src/ui/silk.ts TRY_SILK_JS, its own block: one animation frame, paused in a hidden
    // tab, still under prefers-reduced-motion) took the wave's and the ribbons' place; the start's two previews step
    // through their frames on one named timer (pvTimer, cloud/src/try/entry.ts), which stops when the start is gone.
    // 13 Dec 2026, later: agent to agent's show plays on by itself where no passkey is needed (agTimer) and waits for
    // the second approver by asking the server every 2.5 s (agPollTimer); both stop when the screen is gone.
    const own = script.replace(kit, "").replace(TRY_SILK_JS, "");
    const uses = [...own.matchAll(/(\w*)\s*=\s*(setTimeout|setInterval|requestAnimationFrame)\s*\(|(setTimeout|setInterval|requestAnimationFrame)\s*\(/g)];
    expect(uses.length).toBeGreaterThanOrEqual(3);
    for (const u of uses) expect(u[1], u[0]).toMatch(/^(pollTimer|renewTimer|askTimer|passkeyTimer|copyTimer|quoteTimer|runTimer|pvTimer|agTimer|agPollTimer)$/);
    expect(script).toMatch(/passkeyTimer=setTimeout\(\(\)=>\{late=true;ac\.abort\(\)\},120000\)/);
    expect(script).toMatch(/pollTimer=setTimeout\(/);
    expect(script).toMatch(/renewTimer=setTimeout\(/);
    expect(script).toMatch(/askTimer=setInterval\(/);
    expect(own).not.toMatch(/requestAnimationFrame/);
  });

  it("warms the company's engine right after the start answers, and starts a company only on the start button's click", () => {
    // One start request in the whole script, inside the start button's click handler: never on load or on hover.
    expect(script.match(/\/v1\/try\/start/g)).toHaveLength(1);
    expect(script).not.toMatch(/mouseover|mouseenter|pointerenter|pointerover|focusin/);
    // 13 Dec 2026: a card's click (cloud/src/try/entry.ts launch) starts the company; the previews read the hover with
    // :hover in their timer, so no hover listener exists at all.
    expect(script).toContain("card.addEventListener('click',(e)=>{");
    expect(script).toContain("const r=S.session?{ok:true}:await startCompany();");
    // Then, not awaited, before screen 1: the engine's status and the samples, in parallel; screen 1 takes the samples' answer.
    // 12 Dec 2026: the start request is startCompany() (cloud/src/try/run.ts); 13 Dec 2026: called once, by launch(),
    // on a card's click, then that demo's first screen; then, not awaited, the engine's status and the samples.
    expect(script.match(/startCompany\(\)/g)).toHaveLength(2);
    expect(script).toContain("if(r.ok){show(d.key==='cfo'?'invoice':'agents');if(zoom)zoom.out();launching=false;return}");
    expect(script).toMatch(/WARM\.engine=api\('GET','\/v1\/engine'\);WARM\.samples=api\('GET','\/v1\/engine\/samples'\);/);
    // H3 (12 Nov): screen 1 takes the warm-up's read through loadSamples (its own read when there is none, and on Retry).
    expect(script).toContain("(r0||api('GET','/v1/engine/samples')).then(");
    expect(script).toContain("loadSamples(WARM.samples);WARM.samples=null;");
  });

  it("shows the invoice card's skeleton and who is reading while the request is in flight, with no value of the outcome", () => {
    expect(script).toMatch(/function skeleton\(/);
    const sk = script.slice(script.indexOf("function skeleton("), script.indexOf("\n}", script.indexOf("function skeleton(")));
    // The five row labels and empty placeholders only.
    for (const k of ["vendor", "number", "total", "due", "status"]) expect(sk).toContain(`C.fields.${k}`);
    expect(sk).not.toMatch(/\binv\.|r\.json|invoice_no|status_words/);
    expect(sk).toContain("C.work.reading");
    expect(sk).toContain("C.work.readingCode");
    // The count is the open-call timer's: askOpen on an asking row, askClose on the reader's next row.
    expect(sk).toMatch(/askOpen\(/);
    expect(sk).toMatch(/askClose\(/);
  });

  it("reads the amount with the one shared helper on screen 1, says a calm hint under the field, and sends only the normalised value", () => {
    const inv = script.slice(script.indexOf("screen('invoice'"), script.indexOf("// 2 At work"));
    expect(inv).toMatch(/normAmount\(amt\.value\)/);
    expect(inv).toMatch(/amt\.addEventListener\('blur'/);
    expect(inv).toMatch(/amount:v,/);
    expect(inv).not.toMatch(/amt\.setCustomValidity\(|amt\.reportValidity\(/);
    expect(inv).toContain("C.invoice.amountBad");
    // Past the demo's cap (5000.00, the simulated bank's USD floor) or under 1.00: the same calm hint, with the cap's
    // words above it, and nothing sent (amtRead answers null).
    expect(inv).toMatch(/Number\(v\)>5000\|\|Number\(v\)<1/);
    expect(inv).toContain("C.invoice.amountCap");
  });

  it("keeps the main button off on write your own until the suppliers are in, the supplier and IBAN as a skeleton meanwhile", () => {
    const inv = script.slice(script.indexOf("screen('invoice'"), script.indexOf("// 2 At work"));
    // The one place that sets the button: off while writing and the suppliers are not in.
    expect(inv).toMatch(/const gate=\(\)=>\{send\.disabled=writing&&!ready;/);
    expect(inv).toMatch(/const choose=\(w\)=>\{[^}]*gate\(\)\}/);
    expect(inv).toContain("classList.toggle('loading',!ready)");
    // A failed read: calm words with a retry, never the red box.
    expect(inv).toContain("C.invoice.suppliersFailed");
    expect(inv).toContain("C.invoice.retry");
    expect(inv).not.toMatch(/msg\.replaceChildren\(el\('p','note'/);
  });

  it("reads the token from the fragment, takes it out of the address bar, and sends it only in the start request's body", () => {
    const read = script.indexOf("location.hash");
    const drop = script.indexOf("history.replaceState(");
    expect(read).toBeGreaterThan(-1);
    expect(drop).toBeGreaterThan(read);
    expect(script).toMatch(/#\(\[ej\]\)=/);
    expect(script).toMatch(/'\/v1\/try\/start',TOKEN\?\{token:TOKEN\}:\{\}/);
    // The token goes nowhere else: no URL is built from it.
    expect(script.replace("const TOKEN=", "").replace("TOKEN?{token:TOKEN}:{}", "")).not.toContain("TOKEN");
  });

  it("has no words outside the copy: the markup's own text is the brand (the start's partners are drawn by the script)", () => {
    // 12 Nov: the site's header (cloud/src/siteHeader.ts) is the site's navigation, its words the site's: its brand word
    // stays counted here, its menu is held by test/site-header-shared.test.ts.
    const own = html.replace(siteHeader("try"), `<header>${COPY.CHROME.brand}</header>`);
    expect(own).not.toBe(html);
    // 30 Nov (the owner): the <noscript> block (cloud/src/tryPage.ts noscriptHtml) is the page for a reader without
    // script, its own words; it is held below, so it is left out here.
    expect(textOutsideTags(withoutBlocks(own, ["script", "style", "title", "svg", "noscript"])).trim().split(/\s+/)).toEqual([COPY.CHROME.brand]);
    const nojs = /<noscript>[\s\S]*?<\/noscript>/.exec(html)![0];
    expect(nojs).toContain(`<p>${NOSCRIPT_LEAD}</p>`);
    expect(nojs).toContain(`<a href="${FILM_URL}" target="_blank" rel="noopener">Watch the demo video</a>`);
    for (const fact of ["Bergtex Textil GmbH", "BTX-2026-21", "EUR 1,850.00"]) expect(nojs).toContain(fact);
    expect(html.indexOf("<noscript>")).toBeGreaterThan(html.indexOf('<main id="main">'));
    expect(readFileSync(new URL("../cloud/src/tryPage.ts", import.meta.url), "utf8")).not.toMatch(/ui\/i18n/);
  });
});

describe("the frame and the start", () => {
  it("brands the page with the console's feather lockup, not a letter mark", () => {
    // 12 Nov (owner): the site's own header, brand and menu (cloud/src/siteHeader.ts), its feather drawn on the server.
    expect(html).toContain(siteHeader("try"));
    expect(html).toContain(`<span class="mk">${icon("feather", 17)}</span><span class="nm">${COPY.CHROME.brand}</span>`);
    expect(html).not.toMatch(/class="mk">P</);
    expect(script).not.toContain("$('.brand .mk').append(");
    const ic = JSON.parse(/const IC=(\{.*?\});\n/.exec(script)![1]!) as Record<string, unknown>;
    expect(ic.feather).toEqual(ICONS.feather);
  });

  it("styles the start in the page's one nonce style, and draws it in the script, with no illustration", () => {
    expect(html).toContain(START_CSS);
    expect(html).not.toContain('class="hero"');
    expect(html.match(/<style/g)).toHaveLength(1);
  });

  it("keeps the start's words: the headline, the line under it, the button, test money deleted after 24 h, and the partners", () => {
    // 21 Nov (Max: "the only purpose of this page is the demo and some key numbers"; "this is too much"): the partners'
    // row left the start (their proof is on /proof, /airwallex, /alta and /visa, linked from the key numbers).
    // 13 Dec 2026 (the owner): the sandbox line under the demo is gone; the lede says test money.
    expect("fine" in COPY.START).toBe(false);
    expect(COPY.START.text).toMatch(/test money/);
    // 12 Dec 2026 (the owner: "remove a lot of text"): one short line; 13 Dec 2026 ("unclear whether to click one or two"):
    // it says there are two demos, and to pick one.
    // 13 Dec 2026 (the owner: one demo, agent to agent its last step; no sandbox line under it): the line says test money.
    expect(COPY.START.text).toBe("One live demo on test money. Agents paying agents comes last.");
    // 2 Dec (site audit): one set of step names on every screen (test/try-one-flow.test.ts).
    expect(COPY.START.card.rows.map((r) => r.h)).toEqual(["Read and check", "Approve", "Pay", "Change one cent"]);
    // EUR 1,850.00 is above the agent's limit: the check row says so, never "within limits".
    expect(COPY.START.card.rows[0]!.r).toBe("Claude or Purser's code; above EUR 500.00 it needs you");
    expect(`Alta ${COPY.START.formerly}`).toBe("Alta (formerly Metal)");
    expect(COPY.VISIBLE.start.every((state) => state.includes(COPY.START.card.rows[3]!.h) && state.includes(COPY.CHOOSE.cfo.title) && !state.includes(COPY.CHOOSE.agents.title))).toBe(true);
    expect(COPY.VISIBLE.company.every((state) => state.includes(COPY.CHOOSE.agents.next.h))).toBe(true);
  });
});

describe("screen 6's proof link", () => {
  it("goes to the site's /proof (src/redesign/proof.ts) on the homepage's origin", () => {
    const home = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { homepage: string }).homepage;
    expect(PROOF_URL).toBe(`${home}/proof`);
    expect(script).toContain(`const PROOF=${JSON.stringify(PROOF_URL)};`);
  });
});

describe("the copy", () => {
  it("says who reads on screen 2 while the request is in flight, and how to write an amount on screen 1", () => {
    expect(COPY.WORK.reading).toBe("Claude is reading…");
    expect(COPY.WORK.readingCode).toBe("Purser's code is reading…");
    expect(COPY.INVOICE.amountBad).toBe("Write an amount such as 1,850.00 or 10k.");
    expect(COPY.INVOICE.amountCap).toBe("Demo invoices go from EUR 100 to EUR 5,000.");
    expect(COPY.INVOICE.suppliersFailed).toBe("Suppliers not loaded.");
    expect(COPY.INVOICE.retry).toBe("Retry");
  });


  it("keeps every screen at 45 visible words or fewer outside the live panel and the invoice, in each of its states", () => {
    for (const [screen, states] of Object.entries(COPY.VISIBLE)) {
      for (const [i, state] of states.entries()) {
        // After the start: the band and the current step's name (screens without the band show no steps either).
        const band = ["start", "gone", "ended", "agents"].includes(screen) ? [] : [COPY.BAND.line, COPY.BAND.claudeCode, COPY.STEPS.names[screen] ?? ""];
        const n = words(COPY.CHROME.brand, ...band, ...state);
        const cap = COPY.OVER_BUDGET[`${screen} ${i}`];
        if (cap === undefined) expect(n, `${screen} state ${i}`).toBeLessThanOrEqual(45);
        else expect(n, `${screen} state ${i} (over budget, allowed at its own count)`).toBe(cap);
      }
    }
  });

  it("counts every string of a screen in at least one of its states", () => {
    const groups: Record<string, Record<string, string>> = { start: Object.fromEntries(Object.entries(COPY.START).filter(([k]) => k !== "flow" && k !== "real" && k !== "lanes" && k !== "card" && k !== "steps" && k !== "sample" && k !== "formerly" && k !== "visa" && k !== "runs_note" && k !== "worksWith")) as Record<string, string>, invoice: Object.fromEntries(Object.entries(COPY.INVOICE).filter(([k]) => k !== "hints")) as Record<string, string>, work: COPY.WORK, approve: COPY.APPROVE, pay: COPY.PAY, books: COPY.BOOKS, company: COPY.COMPANY, gone: COPY.GONE, ended: COPY.ENDED,
      // 12 Dec 2026: agent to agent's own sentences (its steps, nodes, buttons and verdicts are counted with their screen or its cards).
      agents: Object.fromEntries(Object.entries(COPY.AGENTS).filter(([, v]) => typeof v === "string")) as Record<string, string> };
    expect(Object.keys(COPY.VISIBLE).sort()).toEqual(Object.keys(groups).sort());
    for (const [screen, group] of Object.entries(groups)) {
      const seen = new Set(COPY.VISIBLE[screen as keyof typeof COPY.VISIBLE].flat());
      // A {method} line is counted with a method filled in; PAY's sandbox line shows only when the rail is on (one more line,
      // 4 words), the executor's note sits in its fold, and the verdict is counted with its one-cent sentence. Screen 6's
    // "recorded {date}" labels the runs inside the "Recorded real runs" fold; "What you just did" names the three icons for screen readers only.
      for (const [k, v] of Object.entries(group)) if (!["sandbox", "executorNote", "vAmount", "vPayee", "vAccount", "vOther", "recorded", "did", "skip"].includes(k)) expect(seen.has(v) || [...seen].some((x) => v.includes("{method}") && x === v.replace("{method}", COPY.METHOD.other)), `${screen}.${k}`).toBe(true);
    }
    // 14 Nov (owner): holds and refusals say why first ("work 3" to "work 6", "pay 8" the refusal's proof unfolded).
    // 12 Nov (one-tap pay): screen 4 comes after paid; its paid-once and failed states are pinned at their own counts.
    // Jury review, 13 Nov: the start screen's four states carry the line on what the visit is (START.what).
    expect(Object.keys(COPY.OVER_BUDGET)).toEqual(["start 0", "start 1", "start 2", "start 3", "agents 0", "agents 1", "agents 2", "agents 3", "agents 4", "agents 5", "agents 6", "agents 7", "agents 8", "agents 9", "pay 7", "pay 8", "invoice 4", "invoice 5", "books 0", "books 1", "work 4", "work 5", "work 6", "books 3", "books 4", "books 5", "company 0", "company 1", "company 2", "company 3", "approve 2", "approve 4", "approve 9", "approve 10", "approve 11", "approve 12", "approve 13", "approve 14", "approve 15", "approve 5", "invoice 6", "approve 6", "approve 7", "approve 8", "approve 16", "company 4", "approve 3", "invoice 2", "invoice 3", "work 15", "pay 1", "pay 2", "pay 3", "pay 4", "pay 5", "pay 6", "pay 9", "work 2", "work 3", "work 10", "work 11", "work 12", "invoice 7", "pay 10", "company 5", "work 7", "work 16", "books 7", "work 17", "work 18", "work 19", "work 20", "work 21"]);
    // Round 2 (14 Nov, jury): "Ready to pay" lists the checks that passed and who signs; Approve shows the hash's start.
  });

  it("holds screens 3 and 4 to the words of lanes/page.md B2", () => {
    expect(`${COPY.APPROVE.signs} ${COPY.APPROVE.saves}`).toBe("Your passkey signs exactly these terms. This saves a test passkey for {host} on this device; you can delete it afterwards.");
    expect(COPY.APPROVE.create).toBe("Create your approval passkey");
    expect(COPY.APPROVE.approve).toBe("Approve {amount} with {method}");
    expect(COPY.APPROVE.approved).toBe("Approved. Nothing is paid yet.");
    expect(COPY.APPROVE.cancelled).toBe("Nothing was signed. Try again when you are ready.");
    expect(COPY.APPROVE.noPasskey).toBe("This device cannot make a passkey here. Open this page in Safari or Chrome on your phone.");
    expect(COPY.APPROVE.fileAgain).toBe("File it again");
    expect(COPY.APPROVE.terms).toBe("Show the exact terms");
    expect(Object.values(COPY.METHOD)).toEqual(["Face ID", "Touch ID", "fingerprint", "Windows Hello", "your passkey"]);
    expect(COPY.PAY.heading).toBe("Try to change it.");
    expect(COPY.PAY.line).toBe("This is the payment you approved. Change anything, even one cent, and press Pay.");
    expect(COPY.PAY.button).toBe("Pay with my signature");
    expect(COPY.PAY.stamp).toBe("Refused by Purser");
    expect(COPY.PAY.executor).toBe("Purser's payment check: refused (the terms do not match what was approved)");
    expect(COPY.PAY.executorNote).toBe("asked with your changed terms; nothing was kept");
    expect(COPY.PAY.roundTrip).toBe("Round trip {n} ms, measured in your browser");
    expect(COPY.PAY.transfers).toBe("Payments made: {n}");
    expect(COPY.PAY.raw).toBe("Raw answer");
    expect([COPY.PAY.seeResult, COPY.PAY.another]).toEqual(["See your result", "Try another change"]);
    expect(COPY.APPROVE.paidOnce).toBe("These are the terms you signed. They were paid once.");
    expect(COPY.PAY.retry).toBe("Try the payment again");
    expect(`${COPY.PAY.vAmountCent} ${COPY.PAY.vCover}`).toBe("You changed the amount by one cent. Your signature does not cover that.");
    // The page never says the server proved Face ID: the method is only ever the device's word in the button.
    for (const g of [COPY.APPROVE, COPY.PAY, COPY.BOOKS]) for (const v of Object.values(g)) expect(v).not.toMatch(/Face ID|verified by|\bproved\b|proven/i);
  });

  it("says what the visitor uses in the band, and what reads the invoice from the start answer's mode", () => {
    expect(COPY.BAND.line).toBe("Test money · Airwallex sandbox or simulated bank"); // 17 Nov: the payout goes to the sandbox when the switch allows
    expect(COPY.BAND.claudeLive).toBe("Claude, live");
    expect(COPY.BAND.claudeCode).toBe("Purser's code reads today");
    expect(COPY.START.heading).toBe("Try an AI payment end-to-end."); // 21 Nov (Max, mockup 175)
    expect(COPY.START.button).toBe("Start the live demo"); // 21 Nov (Max: "one primary button, Start the live demo")
    expect(COPY.GONE.heading).toBe("Your test company was deleted after 24 hours.");
    expect(COPY.GONE.button).toBe("Start again");
    expect(COPY.INVOICE.ibanHint).toBe("Change the IBAN and see what Purser does");
    expect(script).toContain("mode.claude==='live'");
  });

  it("holds screens 5 and 6 to the words of lanes/page.md B3, and never says that Purser retries by itself", () => {
    expect(COPY.BOOKS.heading).toBe("Paid, booked, filed.");
    expect(COPY.BOOKS.paid).toBe("Paid · test money");
    expect(COPY.BOOKS.booked).toBe("Booked in your accounts");
    expect(COPY.BOOKS.filed).toBe("Filed in the archive");
    expect(COPY.BOOKS.retry).toBe("Try the payment again");
    // Purser Cloud's guest dashboard, said to be a sample company, never the visitor's own (try-fixes, 13 Nov).
    expect(COPY.BOOKS.next).toBe("See a sample company in Purser Cloud");
    expect(COPY.BOOKS.another).toBe("File another invoice");
    expect(COPY.BOOKS.what).toBe("What Purser did");
    expect(COPY.COMPANY.download).toBe("Download your test company's records");
    // 14 Nov (owner): the records as a PDF a person reads; the JSON a quiet link for developers.
    expect(COPY.COMPANY.done).toBe("Done: {money} read, checked, signed and paid, {time} from upload to paid. Nothing real moved.");
    expect(COPY.COMPANY.json).toBe("Download as JSON (for developers)");
    expect(COPY.COMPANY.again).toBe("Start again");
    expect(COPY.COMPANY.runs).toBe("Recorded real runs");
    expect(COPY.COMPANY.recorded).toBe("recorded {date}");
    for (const group of Object.values(COPY)) expect(JSON.stringify(group)).not.toMatch(/retr(y|ies) (by itself|automatically|later)|will (re)?try|tries again by itself/i);
    // Money on screen 5 is on the simulated bank, with test money; never real money.
    for (const v of [...Object.values(COPY.BOOKS), ...Object.values(COPY.COMPANY)]) expect(v).not.toMatch(/real money/i);
  });
});

describe("the recorded runs on screen 6", () => {
  it("links only to runs that exist on the site's /runs, each labelled with the date that file gives it", () => {
    const rows = liveRuns();
    expect(COPY.RECORDED.map((r) => r.key)).toEqual(["awx-1", "connected-1", "t0-1"]);
    for (const r of COPY.RECORDED) {
      const row = rows.find((x) => x.key === r.key);
      expect(row, r.key).toBeDefined();
      expect(r.date, r.key).toBe(row!.date);
    }
    // Every /runs# link the page can draw names one of these keys, on the site's own origin (package.json homepage).
    const homepage = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { homepage: string }).homepage;
    expect(RUNS_URL).toBe(`${homepage}/runs`);
    const linked = [...html.matchAll(/runs#([\w-]+)/g)].map((m) => m[1]);
    for (const k of linked) expect(rows.some((x) => x.key === k), `linked key ${k}`).toBe(true);
    expect(script).toContain("RUNS+'#'+r.key");
    expect(script).toContain(JSON.stringify(COPY.RECORDED).slice(1, 40));
  });
});

describe("screens 5 and 6 in the page's script", () => {
  it("downloads a file of the archive with the session, as a blob URL, and revokes it after", () => {
    expect(script).toContain("'/v1/engine/vault/file?path='+encodeURIComponent(");
    expect(script).toContain("URL.createObjectURL(");
    expect(script).toContain("URL.revokeObjectURL(");
    expect(script).toContain("'/v1/engine/export'");
  });

  it("tries the payment again only on the visitor's button, through the engine's retry route built on the proposal's id", () => {
    expect([...script.matchAll(/'\/retry'/g)]).toHaveLength(2);
    expect(script).toMatch(/api\('POST','\/v1\/engine\/proposals\/'\+encodeURIComponent\(pid\)\+'\/retry'\)/);
  });

  it("reads the books only from the read model, once the engine fed it", () => {
    expect(script).toContain("s.fed===false");
    for (const p of ["/v1/payments", "/v1/transactions", "/v1/ledger/entries", "/v1/engine/vault"]) expect(script).toContain(`'${p}'`);
  });
});

// The page's pure helpers for screen 5 (BOOKS_JS): this invoice's payment, journal lines and files, run here as the page
// runs them.
interface Pay { id: string; invoice_no: string; status: string; amount: string; currency: string; updated_at: string; fee_actual?: string | null }
interface BooksKit {
  seg(s: string): string;
  paymentOf(i: unknown, ps: unknown[], txs: unknown[]): Pay | null;
  isPaid(p: unknown): boolean;
  feeOf(p: unknown, tx: unknown): { currency: string; amount: string } | null;
  txOf(p: unknown, txs: unknown[]): unknown;
  entriesOf(i: unknown, p: unknown, txs: unknown[], es: unknown[]): { entry_id: number }[];
  balance(es: unknown[]): { even: boolean; lines: number };
  headOf(es: unknown[]): { entry_id: number; entry_hash: string } | null;
  filesOf(i: unknown, files: unknown[], invoices: unknown[]): { original: { path: string } | null; receipts: { path: string }[] };
  money(currency: string, amount: string): string;
  fromCents(n: number): string;
}
const books = new Function(`${BOOKS_JS}\nreturn booksKit;`)() as BooksKit;
const inv = (o: Record<string, unknown> = {}) => ({ id: "AP-0001", vendor: "Bergtex Textil GmbH", invoice_no: "BTX-1", currency: "EUR", total: "1850.00", status: "paid", doc_sha256: "a".repeat(64), ...o });
const pay = (o: Partial<Pay> = {}): Pay => ({ id: "req-1", invoice_no: "BTX-1 · Bergtex Textil GmbH", status: "PAID", amount: "1850.00", currency: "EUR", updated_at: "2026-11-12T10:00:00Z", fee_actual: "EUR 0.50", ...o });
const tx = (paymentId: string, apId: string | null, entryIds: number[] = []) => ({ id: `transfer:${paymentId}`, invoice: { ap_id: apId }, booking: { entry_ids: entryIds }, fee: { amount: "0.50", currency: "EUR" } });
const line = (account: string, d: number, c: number) => ({ account, debit_cents: d, credit_cents: c, currency: "EUR" });
const entry = (entry_id: number, source_key: string | null, lines: unknown[], reverses: number | null = null) => ({ entry_id, source_key, reverses, lines, entry_hash: `h${entry_id}`, posting_date: "2026-11-12", description: `entry ${entry_id}` });

describe("this invoice's payment, lines and files, in the page's own script", () => {
  it("is in the page as it is tested here", () => {
    expect(script).toContain(BOOKS_JS.trim());
  });

  it("finds the payment by the transactions register's invoice id first, else a single PAID payment of the same amount", () => {
    expect(books.paymentOf(inv(), [pay()], [tx("req-1", "AP-0001")])?.id).toBe("req-1");
    // Without the register: the one PAID payment of this invoice's amount.
    expect(books.paymentOf(inv(), [pay()], [])?.id).toBe("req-1");
    expect(books.paymentOf(inv(), [pay({ amount: "1850.01" })], [])).toBeNull();
    expect(books.paymentOf(inv(), [pay({ currency: "USD" })], [])).toBeNull();
    expect(books.feeOf(pay(), null)).toEqual({ currency: "EUR", amount: "0.50" });
    expect(books.feeOf(pay({ fee_actual: null }), tx("req-1", "AP-0001"))).toEqual({ currency: "EUR", amount: "0.50" });
    expect(books.feeOf(pay({ fee_actual: null }), null)).toBeNull();
  });

  it("never shows a FAILED payment as paid", () => {
    const failed = pay({ status: "FAILED", fee_actual: null });
    // Linked by the register: it is this invoice's payment, and it is not paid.
    const p = books.paymentOf(inv(), [failed], [tx("req-1", "AP-0001")]);
    expect(p?.status).toBe("FAILED");
    expect(books.isPaid(p)).toBe(false);
    // Not linked: a FAILED payment of the same amount is no proof of anything.
    expect(books.paymentOf(inv(), [failed], [])).toBeNull();
    // A FAILED attempt and a PAID one for the invoice: the PAID one, though the FAILED one is newer.
    const both = books.paymentOf(inv(), [pay({ id: "req-2", status: "FAILED", updated_at: "2026-11-12T11:00:00Z" }), pay()], [tx("req-1", "AP-0001"), tx("req-2", "AP-0001")]);
    expect(both?.id).toBe("req-1");
    expect(books.isPaid(both)).toBe(true);
    expect(books.isPaid(pay({ status: "paid" }))).toBe(true);
  });

  it("tells two invoices that share a number and a supplier apart: their payments, their lines and their receipts", () => {
    const a = inv(), b = inv({ id: "AP-0002", doc_sha256: "b".repeat(64) });
    const ps = [pay(), pay({ id: "req-2", updated_at: "2026-11-12T11:00:00Z" })];
    const txs = [tx("req-1", "AP-0001", [3]), tx("req-2", "AP-0002", [4])];
    expect(books.paymentOf(a, ps, txs)?.id).toBe("req-1");
    expect(books.paymentOf(b, ps, txs)?.id).toBe("req-2");
    // Without the register two PAID payments of one amount are not told apart: nothing is shown as this one's.
    expect(books.paymentOf(a, ps, [])).toBeNull();
    const es = [entry(1, "ap-accrual|AP-0001", [line("4000", 185000, 0), line("1600", 0, 185000)]), entry(2, "ap-accrual|AP-0002@v2", [line("4000", 185000, 0), line("1600", 0, 185000)]),
      entry(3, "pay:1", [line("1600", 185000, 0), line("1200", 0, 185000)]), entry(4, "pay:2", [line("1600", 185000, 0), line("1200", 0, 185000)])];
    expect(books.entriesOf(a, books.paymentOf(a, ps, txs), txs, es).map((e) => e.entry_id)).toEqual([1, 3]);
    expect(books.entriesOf(b, books.paymentOf(b, ps, txs), txs, es).map((e) => e.entry_id)).toEqual([2, 4]);
    // 14 Nov (judge scan): the conversion that funded a payment is shown with it, by the same signed terms' hash only.
    const signed = (t: Record<string, unknown>, sha: string | null) => ({ ...t, approval: { terms_sha256: sha } });
    const fxLeg = (sha: string | null, ids: number[]) => ({ id: `fx:c:${ids[0]}`, rail: "airwallex_fx", approval: { terms_sha256: sha }, booking: { entry_ids: ids } });
    const withFx = [signed(tx("req-1", "AP-0001", [3]), "s1"), tx("req-2", "AP-0002", [4]), fxLeg("s1", [5]), fxLeg("s1", [6]), fxLeg("other", [7])];
    const esFx = [...es, 5, 6, 7].map((e) => (typeof e === "number" ? entry(e, `fx|c|${e}`, [line("1590", 100, 0), line("1200", 0, 100)]) : e));
    expect(books.entriesOf(a, books.paymentOf(a, ps, withFx), withFx, esFx).map((e) => e.entry_id)).toEqual([1, 3, 5, 6]);
    // A payment with no signed hash takes no conversion, even one that has none either.
    const noSha = [tx("req-1", "AP-0001", [3]), fxLeg(null, [5])];
    expect(books.entriesOf(a, books.paymentOf(a, ps, noSha), noSha, esFx).map((e) => e.entry_id)).toEqual([1, 3]);
    // The archive names the second receipt with the invoice's own id beside it.
    const dir = "Test company/2026/2026-Q4/Betalingen/";
    const files = [{ path: `${dir}2026-11-12 Bergtex Textil GmbH BTX-1.pdf`, kind: "receipt", sha256: "r1" }, { path: `${dir}2026-11-12 Bergtex Textil GmbH BTX-1 (AP-0002).pdf`, kind: "receipt", sha256: "r2" },
      { path: "Test company/2026/2026-Q4/Inkoop/a.pdf", kind: "invoice", sha256: "a".repeat(64) }, { path: "Test company/2026/2026-Q4/Inkoop/b.pdf", kind: "invoice", sha256: "b".repeat(64) }];
    const both = [a, b];
    expect(books.filesOf(a, files, both)).toEqual({ original: files[2], receipts: [files[0]] });
    expect(books.filesOf(b, files, both)).toEqual({ original: files[3], receipts: [files[1]] });
    // Before the second receipt is filed, the first one's plain name is not taken for the second invoice's.
    expect(books.filesOf(b, [files[0]!, files[2]!, files[3]!], both).receipts).toEqual([]);
  });

  it("finds a B.V. supplier's receipt by the archive's cleaning of the whole name, a correction beside it too", () => {
    const i = inv({ vendor: "Hollandia Logistiek B.V.", invoice_no: "HL/2026:118" });
    expect(books.seg("2026-11-12 Hollandia Logistiek B.V. HL/2026:118.pdf")).toBe("2026-11-12 Hollandia Logistiek B.V. HL 2026 118.pdf");
    const dir = "Test company/2026/2026-Q4/Betalingen/";
    const files = [
      { path: `${dir}2026-11-12 Hollandia Logistiek B.V. HL 2026 118.pdf`, kind: "receipt", sha256: "r1" },
      { path: `${dir}2026-11-13 Hollandia Logistiek B.V. HL 2026 118 (correctie).pdf`, kind: "receipt", sha256: "r2" },
      // Cleaned piece by piece (the supplier's trailing dot dropped): not the archive's name, so not this receipt.
      { path: `${dir}2026-11-12 Hollandia Logistiek B.V HL 2026 118.pdf`, kind: "receipt", sha256: "r3" },
      { path: `${dir}2026-11-12 Hollandia Logistiek B.V. HL 2026 118 (AP-0009).pdf`, kind: "receipt", sha256: "r4" },
      { path: `${dir}not-a-date Hollandia Logistiek B.V. HL 2026 118.pdf`, kind: "receipt", sha256: "r5" },
      { path: "Test company/2026/2026-Q4/Inkoop/x.pdf", kind: "invoice", sha256: "f".repeat(64) },
    ];
    expect(books.filesOf(i, files, [i]).receipts.map((f) => f.path)).toEqual([files[0]!.path, files[1]!.path]);
    expect(books.filesOf(i, files, [i]).original).toBeNull();
  });

  it("takes this invoice's lines: its accrual in any version, the payment's entries and what reverses them; debits equal credits from the lines", () => {
    const i = inv();
    const p = pay();
    const txs = [tx("req-1", "AP-0001", [5])];
    const es = [entry(1, "ap-accrual|AP-0001", [line("4000", 155462, 0), line("1520", 29538, 0), line("1600", 0, 185000)]),
      entry(2, "ap-accrual|AP-00010", [line("4000", 100, 0), line("1600", 0, 100)]), entry(3, "ap-accrual|AP-0001@v2", [line("4000", 100, 0), line("1600", 0, 100)]),
      entry(4, null, [line("4000", 0, 100), line("1600", 100, 0)], 3), entry(5, "pay", [line("1600", 185000, 0), line("1200", 0, 185000)]), entry(6, "other", [line("4000", 1, 0), line("1600", 0, 1)])];
    const mine = books.entriesOf(i, p, txs, es);
    expect(mine.map((e) => e.entry_id)).toEqual([1, 3, 4, 5]);
    expect(books.balance(mine)).toEqual({ even: true, lines: 9 });
    expect(books.balance([entry(9, null, [line("4000", 100, 0), line("1600", 0, 99)])])).toEqual({ even: false, lines: 2 });
    expect(books.balance([])).toEqual({ even: false, lines: 0 });
    // The ledger chain's head: the newest entry of the whole ledger, whatever order the pages came in.
    expect(books.headOf([es[5], es[0], es[4]])).toEqual(es[5]);
    expect(books.headOf([])).toBeNull();
    expect(books.money("EUR", "1850.00")).toBe("EUR 1,850.00");
    expect(books.money("EUR", "1234567.5")).toBe("EUR 1,234,567.50");
    expect(books.fromCents(185000)).toBe("1850.00");
    expect(books.fromCents(5)).toBe("0.05");
  });
});

// The page's pure helpers for signing and paying (SIGN_JS), run here as the page runs them.
interface Kit {
  b64u(b: ArrayBuffer | Uint8Array): string;
  fromB64u(s: string): Uint8Array;
  registrationOf(c: unknown): unknown;
  signedOf(c: unknown): unknown;
  hashDiff(a: string, b: string): { a: [string, boolean][]; b: [string, boolean][] };
  normAmount(raw: string, like?: string): string | null;
  payBody(terms: Record<string, unknown>, v: Record<string, string>, credential: unknown): unknown;
  changedFields(signed: Record<string, unknown>, sent: Record<string, unknown>, changed: unknown): string[];
  verdict(W: typeof COPY.PAY, signed: Record<string, unknown>, sent: Record<string, unknown>, changed: unknown): string;
  methodOf(M: typeof COPY.METHOD, ua: string): string;
  rateLine(cv: unknown): string;
}
const kit = new Function(`${SIGN_JS}\nreturn signKit;`)() as Kit;

describe("a conversion's rate with its units (rateLine)", () => {
  it("Airwallex's EURUSD rate on a buy of EUR for USD reads as USD per EUR", () => {
    expect(kit.rateLine({ buy_currency: "EUR", sell_currency: "USD", buy_amount: "370.00", sell_amount: "413.38", client_rate: "1.117256" })).toBe("1 EUR = 1.117256 USD");
    expect(kit.rateLine({ buy_currency: "EUR", sell_currency: "USD", buy_amount: "370.00", sell_amount: "401.45", client_rate: "1.0850" })).toBe("1 EUR = 1.0850 USD");
  });
  it("a rate stated the other way round (sell per buy below 1) names the sold currency first", () => {
    expect(kit.rateLine({ buy_currency: "USD", sell_currency: "EUR", buy_amount: "413.38", sell_amount: "370.00", client_rate: "1.117256" })).toBe("1 EUR = 1.117256 USD");
  });
  it("no rate, nothing", () => {
    expect(kit.rateLine(null)).toBe("");
    expect(kit.rateLine({ buy_currency: "EUR", sell_currency: "USD", client_rate: "" })).toBe("");
  });
});
const buf = (...b: number[]) => new Uint8Array(b).buffer;

describe("signing and paying, in the page's own script", () => {
  it("is in the page as it is tested here", () => {
    expect(script).toContain(SIGN_JS.trim());
  });

  it("serialises a passkey's signature and a new passkey as @simplewebauthn/server reads them (src/approve/client.ts)", () => {
    const signed = { id: "AQID", rawId: buf(1, 2, 3), type: "public-key", authenticatorAttachment: "platform", getClientExtensionResults: () => ({}),
      response: { clientDataJSON: buf(123, 125), authenticatorData: buf(0, 255, 254), signature: buf(48, 69), userHandle: buf(117) } };
    expect(kit.signedOf(signed)).toEqual({ id: "AQID", rawId: "AQID", type: "public-key",
      response: { clientDataJSON: "e30", authenticatorData: "AP_-", signature: "MEU", userHandle: "dQ" }, clientExtensionResults: {}, authenticatorAttachment: "platform" });
    const noHandle = { ...signed, authenticatorAttachment: null, response: { ...signed.response, userHandle: null } };
    expect(kit.signedOf(noHandle)).toEqual({ id: "AQID", rawId: "AQID", type: "public-key", response: { clientDataJSON: "e30", authenticatorData: "AP_-", signature: "MEU" }, clientExtensionResults: {} });
    const made = { id: "BA", rawId: buf(4), type: "public-key", getClientExtensionResults: () => ({ credProps: { rk: false } }),
      response: { clientDataJSON: buf(123, 125), attestationObject: buf(163, 99), getTransports: () => ["internal"] } };
    expect(kit.registrationOf(made)).toEqual({ id: "BA", rawId: "BA", type: "public-key", response: { clientDataJSON: "e30", attestationObject: "o2M", transports: ["internal"] }, clientExtensionResults: { credProps: { rk: false } } });
    expect([...kit.fromB64u("AP_-")]).toEqual([0, 255, 254]);
  });

  it("marks every character where the signed and the sent hash differ", () => {
    expect(kit.hashDiff("abcdef", "abXdeY")).toEqual({ a: [["ab", false], ["c", true], ["de", false], ["f", true]], b: [["ab", false], ["X", true], ["de", false], ["Y", true]] });
    expect(kit.hashDiff("ab", "ab")).toEqual({ a: [["ab", false]], b: [["ab", false]] });
    expect(kit.hashDiff("ab", "abc")).toEqual({ a: [["ab", false]], b: [["ab", false], ["c", true]] });
    expect(kit.hashDiff("", "")).toEqual({ a: [], b: [] });
  });

  it("writes an amount typed with a comma or a dot in the terms' own format, and refuses one that is not an amount", () => {
    expect(kit.normAmount("1850,01", "1850.00")).toBe("1850.01");
    expect(kit.normAmount(" 1850.1 ", "1850.00")).toBe("1850.10");
    expect(kit.normAmount("1850", "1850.00")).toBe("1850.00");
    expect(kit.normAmount("01850.00", "1850.00")).toBe("1850.00");
    expect(kit.normAmount("1.850,00", "1850.00")).toBe("1850.00");
    expect(kit.normAmount("1850.001", "1850.00")).toBeNull();
    expect(kit.normAmount("1850.00", "1850.00")).toBe("1850.00");
    expect(kit.normAmount("-5", "1850.00")).toBeNull();
    expect(kit.normAmount("", "1850.00")).toBeNull();
  });

  it("reads the lead's amounts: one separator before exactly three digits is thousands, before one or two it is decimals", () => {
    for (const [raw, want] of [["1850", "1850.00"], ["1850,5", "1850.50"], ["1850,00", "1850.00"], ["1.850,00", "1850.00"], ["1,850.00", "1850.00"],
      ["10k", "10000.00"], ["10.000", "10000.00"], ["10,000", "10000.00"], ["€ 10.000,00", "10000.00"]] as const) {
      expect(kit.normAmount(raw), raw).toBe(want);
      expect(normaliseAmount(raw), raw).toBe(want);
    }
  });

  it("is one implementation: the page carries normaliseAmount's own source (cloud/src/try/amount.ts), with no helper of a bundler", () => {
    expect(SIGN_JS).toContain(AMOUNT_JS);
    expect(script).toContain(AMOUNT_JS);
    expect(AMOUNT_JS).not.toMatch(/__name|__defProp|cov_|\?\?|\?\./);
    for (const raw of ["10k", "1,5k", "€ 10.000,00", "EUR 10,000.00", "1850.5", "abc", "-5", "0", "1850.001"]) {
      expect(kit.normAmount(raw), raw).toBe(normaliseAmount(raw));
      expect(kit.normAmount(raw, "1850.00"), raw).toBe(normaliseAmount(raw, "1850.00"));
    }
  });

  it("reads the amounts people write (screen 1's write your own): two decimals with a dot, or null", () => {
    const cases: [string, string][] = [
      ["10k", "10000.00"], ["10K", "10000.00"], ["1.5k", "1500.00"], ["1,5k", "1500.00"], ["10.000", "10000.00"], ["10,000", "10000.00"],
      ["10000", "10000.00"], ["€ 10.000,00", "10000.00"], ["€10000", "10000.00"], ["EUR 10,000.00", "10000.00"], ["eur 10.000", "10000.00"],
      ["1.850,01", "1850.01"], ["1850,01", "1850.01"], ["1850.5", "1850.50"], ["1,850.00", "1850.00"], ["1.234.567,89", "1234567.89"],
      ["0,5", "0.50"], ["120.50", "120.50"], [" 1 850,01 ", "1850.01"], ["10000 €", "10000.00"], ["1850 EUR", "1850.00"],
    ];
    for (const [raw, want] of cases) expect(kit.normAmount(raw), raw).toBe(want);
    for (const raw of ["", " ", "-5", "-10k", "0", "0.00", "0k", "abc", "12a", "10kk", "k", "1850.001", "1.85.0", "1,234.567,89", "1.5,2", "10.", ".5", "€", "1e3", "10m", "$10"])
      expect(kit.normAmount(raw), raw).toBeNull();
  });

  it("sends the pay route exactly the stored terms with the six fields' values written in, and the kept credential: nothing else", () => {
    const terms = { schema: "kit11.approval-terms/v1", amount: "1850.00", beneficiary_name: "Bergtex Textil GmbH", iban_last4: "3000", currency: "EUR", bic: "COBADEFFXXX", invoice_no: "BTX-2026-21", nested: { a: "1" } };
    const cred = { id: "AQID", response: {} };
    const body = kit.payBody(terms, { amount: "1850.01", currency: "EUR", beneficiary_name: "Bergtex Textil GmbH", iban_last4: "3000", bic: "COBADEFFXXX", invoice_no: "BTX-2026-21" }, cred) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(["terms", "credential"]);
    expect(body).toEqual({ terms: { ...terms, amount: "1850.01" }, credential: cred });
    expect(terms.amount).toBe("1850.00");
    // The page's one pay request is built by payBody, from the fields, with the kept credential.
    expect([...script.matchAll(/'\/pay',(\w+)\)/g)].map((m) => m[1])).toEqual(["body"]);
    expect(script).toContain("const v=values();");
    expect(script).toContain("const body=payBody(T.terms,v,cred);");
    // The credential goes to approve and to pay only (the new passkey's registration goes to finish), and, round 7, the
    // demo passkey's signature over one rejection's own challenge to that rejection (passkey_needed).
    const sends = [...script.matchAll(/credential:([A-Za-z.()]+)/g)].map((m) => m[1]);
    // (registrationOf(made) twice: the approval's own new passkey, and round 7's made from the work screen.)
    expect(sends.sort()).toEqual(["cred", "credential", "registrationOf(made)", "registrationOf(made)", "signed"].sort()); // credential: payBody's own, with the kept one
    expect(script).toMatch(/'\/reject',\{credential:cred\}/);
    // The eighth review's item 5 (test/browser/try-clone-reject.check.ts drives it): Reject and clear work again while the
    // confirmation shows, and a cancelled prompt's line is added once.
    expect(script).toContain("said.append(el('div','acts',[make||confirm]));busy(false);");
    expect(script).toContain("const saidCancelled=()=>{if(!cancelled){cancelled=note(C.work.confirmCancelled);said.append(cancelled)}};");
    expect(script.match(/said\.append\(note\(C\.work\.confirmCancelled\)\)/g)).toBeNull();
    expect(script).toMatch(/'\/approve',\{terms_sha256:[^,]+,credential:signed\}/);
  });

  it("says what changed from the signed and the sent values, whatever shape the route's changed has", () => {
    const signed = { amount: "1850.00", beneficiary_name: "Bergtex Textil GmbH", iban_last4: "3000" };
    const cent = { ...signed, amount: "1850.01" };
    for (const changed of [["amount"], [{ field: "amount", from: "1850.00", to: "1850.01" }], undefined, null]) {
      expect(kit.changedFields(signed, cent, changed)).toEqual(["amount"]);
      expect(kit.verdict(COPY.PAY, signed, cent, changed)).toBe("You changed the amount by one cent. Your signature does not cover that.");
    }
    expect(kit.verdict(COPY.PAY, signed, { ...signed, amount: "1849.99" }, ["amount"])).toBe("You changed the amount by one cent. Your signature does not cover that.");
    expect(kit.verdict(COPY.PAY, signed, { ...signed, amount: "9850.00" }, ["amount"])).toBe("You changed the amount from 1850.00 to 9850.00. Your signature does not cover that.");
    expect(kit.verdict(COPY.PAY, signed, { ...signed, beneficiary_name: "Mallory", iban_last4: "6666" }, ["beneficiary_name", "iban_last4"]))
      .toBe("You changed the payee. You changed the account ending. Your signature does not cover that.");
    expect(kit.verdict(COPY.PAY, signed, signed, ["reference"])).toBe("The terms you sent are not the ones you signed. Your signature does not cover that.");
  });

  it("names the device's passkey by a simple guess from the platform, else says your passkey", () => {
    const m = (ua: string) => kit.methodOf(COPY.METHOD, ua);
    expect(m("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15")).toBe("Face ID");
    expect(m("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15")).toBe("Touch ID");
    expect(m("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0 Mobile")).toBe("fingerprint");
    expect(m("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0")).toBe("Windows Hello");
    expect(m("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/130.0")).toBe("your passkey");
  });

  it("draws the icons as SVG elements made one by one, never from markup", () => {
    expect(script).toContain("createElementNS('http://www.w3.org/2000/svg'");
    expect(script).not.toMatch(/innerHTML|DOMParser|createContextualFragment/);
  });
});


// P0 award-demo guard: do not silently remove the one-cent tamper experiment during visual redesign.
describe("P0 — signed one-cent attack stays in the interactive /try journey", () => {
  it("has a first-attempt +€0.01 mutation pre-filled after actual approval", () => {
    expect(COPY.BOOKS.cheat).toBe("Now try to change it");
    expect(COPY.PAY.line).toContain("even one cent");
    expect(script).toContain("const plus=up(T.terms.amount)");
    expect(script).toContain("F.amount.value=plus");
    expect(script).toContain("mark()");
  });

  it("sends the altered signed payment to the real engine and displays its refusal", () => {
    expect(script).toContain("const body=payBody(T.terms,v,cred)");
    expect(script).toContain("await payCall(pid,body)");
    expect(script).toContain("if(o==='refused')");
    expect(script).toContain("runKit.oneCent(T.terms,sent)");
    expect(script).toContain("out.replaceChildren(card)");
    expect(COPY.TAMPER.rule).toContain("Anything else is blocked");
  });
});

// 12 Dec 2026 (the owner: "two /try things: one is the passport with A2A, the other one with the CFO; really clean"):
// the chooser at the top of the start, the agents' screen on the real routes (cloud/src/try/agentsDemo.ts), the ribbons,
// and one invitation into the site's pilot request at the end of both demos. The static block of 12 Dec is gone.
describe("two demos: the chooser, agent to agent, the pilot's invitation", () => {
  // 13 Dec 2026 (the owner: "two large cinematic cards; obvious there are two choices and which one you are in"): the
  // start is the choice (cloud/src/try/entry.ts), each card its preview, line, size and Start; a way back in each demo.
  it("draws the choice, the agents' screen and the way back in the page's one script, from the copy, with its CSS in the one nonce style", () => {
    expect(script).toContain(AGENTS_JS.trim().slice(0, 200));
    expect(script).toContain(ENTRY_JS.trim().slice(0, 200));
    // 13 Dec 2026: one demo card (agent to agent's at /try#agents), and agent to agent as the finish's last step.
    expect(script).toContain("const cards=[deep?demoCard('agents',CH.agents.button,agentPreview()):demoCard('cfo',T.button,cfoPreview(T))];");
    // 14 Dec 2026: the ways on (Purser Cloud, a pilot, the books) at the top, then the run's summary.
    expect(script).toContain("box.append(top,sum,agentsNext(),");
    expect(script).toContain("go.addEventListener('click',()=>show('agents'))");
    expect(ENTRY_JS).toContain("...(T.fine?[el('p','fine',T.fine)]:[])");
    expect(script).toContain("const back=name==='start'||!S.session?[]:[crumb(name==='agents'?'agents':'cfo')];");
    expect(script).toContain("screen('agents',");
    expect(html).toContain(AGENTS_CSS);
    expect(html).toContain(ENTRY_CSS);
    expect(html).toContain(SILK_HTML);
    expect(html).not.toMatch(/canvas class="(rb|pw-wave)"/);
    // The zoom into a demo and the previews' frames are drawn with the DOM and the Web Animations API, never markup.
    expect(ENTRY_JS).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML|setAttribute\('style'/);
    expect(html.match(/<style/g)).toHaveLength(1);
    expect(html).not.toContain('id="agent-to-agent"');
    expect([COPY.CHOOSE.cfo.title, COPY.CHOOSE.agents.title]).toEqual(["The CFO signs", "Agent to agent"]);
    // One line each, short.
    for (const k of ["cfo", "agents"] as const) expect(words(COPY.CHOOSE[k].line)).toBeLessThanOrEqual(14);
    // Each card says its size: its steps (the CFO's four stages; agent to agent's six steps).
    expect(COPY.CHOOSE.cfo.meta.startsWith(`${COPY.START.steps.length} steps`)).toBe(true);
    expect(COPY.CHOOSE.agents.meta.startsWith(`${Object.keys(COPY.AGENTS.steps).length} steps`)).toBe(true);
  });

  it("calls only the /try-only agent routes, and says what is the demo's", () => {
    const paths = [...AGENTS_JS.matchAll(/'(\/v1\/[a-z0-9/_-]+)'/g)].map((m) => m[1]);
    expect(new Set(paths)).toEqual(new Set(["/v1/try/agents/pay", "/v1/try/agents/pay/again", "/v1/try/agents/passport/draft", "/v1/try/agents/passport", "/v1/try/agents/asks/", "/v1/try/agents", "/v1/try/agents/rule", "/v1/try/second/open", "/v1/try/second/approve"]));
    // 13 Dec 2026 (the owner: "I could just make my own twice"): the second approver signs in another browser session;
    // the page says what that proves, and what it does not.
    expect(COPY.AGENTS.second).toMatch(/another browser session and another passkey, not another person/);
    expect(COPY.AGENTS.second).toMatch(/In a real company, the second approver is a separate, signed-in person/);
    expect(COPY.SECOND.honest).toMatch(/not another person/);
    // The second approver's calls carry no session (bare()), and its screen never saves into the CFO tab's state.
    expect(AGENTS_JS).toContain("async function bare(method,path,body){");
    expect(AGENTS_JS).not.toMatch(/bare\([^)]*authorization/);
    expect(script).toContain("if(SECOND_LINK){showSecond();return}");
    expect(COPY.AGENTS.demo).toMatch(/Test money/);
    expect(COPY.AGENTS.demo).toMatch(/Purser's demo/);
    expect(COPY.AGENTS.chips).toContain("Works with the Agentic Commerce Protocol");
    expect(JSON.stringify(COPY.AGENTS)).not.toMatch(/partner/i);
  });

  it("ends both demos in one invitation into the site's pilot request, as Home links it", () => {
    expect(COPY.PILOT_INVITE.url).toBe(DESIGN_PARTNER_URL);
    expect(script).toContain("if(name==='company')box.append(pilotInvite(false))"); // secondary: the finish keeps one main button (judge-try)
    expect(AGENTS_JS).toContain("const inv=pilotInvite();box.insertBefore(inv,fine)");
  });

  it("works the approval challenge out in the browser from the request's hash, under Purser's approval tag", () => {
    expect(AGENTS_JS).toContain("new TextEncoder().encode('purser/approve/v1')");
  });
});

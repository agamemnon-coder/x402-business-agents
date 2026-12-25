// /bank-check (24 Dec 2026): the bank's own check, by hand. One signed test payment, five buttons that each change one
// thing, and PAY or REFUSE. The page runs the source `npm run bank-check` runs (src/bankcheck/check.ts) with the signature
// check /try/verify uses (src/try/verify.ts VERIFY_CORE), in the visitor's browser: nothing is uploaded, and the page's
// policy allows no connection at all (src/servers/dashboard.ts BANK_CHECK_CSP). The example is docs/bank-check/, written by
// scripts/bank-check-sample.ts. No bank runs this, and the page says so.
import { readFileSync } from "node:fs";
import type { BankCard, BankProof } from "../bankcheck/check.js";
import { VERIFY_CORE } from "../try/verify.js";
import { REPO_BLOB } from "./metalStory.js";
import { browserCode } from "./browserCode.js";
import { codeHtml, headHtml, heroHtml, KIT_CSS } from "./siteKit.js";
import { COPY_JS } from "./runs.js";
import { esc, icon, page } from "./ui.js";

export const BANK_CHECK_PATH = "/bank-check";
/** The bank's clock in the example (scripts/bank-check-sample.ts BANK_SAMPLE), and one minute after the signature runs out. */
export const EXAMPLE_NOW = "2026-12-02T10:10:00.000Z", EXAMPLE_LATE = "2026-12-02T10:21:00.000Z";
const OTHER_IBAN = "DE75512108001245126199"; // a published example (src/config/testIbans.ts)
const DIR = "docs/bank-check", REPO = "https://github.com/agamemnon-coder/x402-business-agents";
/** An IBAN in groups of four, as a bank card shows it: easier to compare. For the eye only; the check reads the file. */
const inFours = (iban: string) => iban.replace(/(.{4})(?=.)/g, "$1 ");
const read = (f: string) => readFileSync(new URL(`../../${DIR}/${f}`, import.meta.url), "utf8");

/** What each button changes, in the order shown. */
export const BANK_BUTTONS: readonly [id: string, label: string][] = [["cent", "Change one cent"], ["iban", "Change the IBAN"], ["key", "Swap the key"], ["twice", "Send it twice"], ["late", "Let it expire"]];
/** The bank's steps, and the answers that stop at each. */
export const BANK_STEPS: readonly [label: string, codes: string][] = [
  ["One payment, readable", "input file proof card"], ["Signed with a key on the card", "key signature terms"], ["The right account, enough people", "account signers"],
  ["The file says what was signed", "changed"], ["In time", "expired"], ["Not paid before", "twice"],
];

const CSS = `${KIT_CSS}
.bc { display: grid; gap: 16px; grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr); grid-template-areas: "acts acts" "pay says"; }
.bc-acts { grid-area: acts; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; }
.bc-acts .btn { padding: 0 10px; font-size: 16px; background: var(--card); box-shadow: inset 0 0 0 1.5px var(--line); white-space: normal; line-height: 1.2; }
.bc-acts .btn:hover { box-shadow: inset 0 0 0 1.5px var(--text); }
.bc-acts .btn[aria-pressed="true"] { background: var(--btn-bg); color: var(--btn-ink); box-shadow: none; }
.bc-pay { grid-area: pay; padding: clamp(20px, 2.6vw, 32px); border: 1px solid var(--line); border-radius: 12px; background: var(--card); display: grid; gap: 22px; align-content: start; min-width: 0; }
.bc-sum { margin: 0; font-size: clamp(38px, 5vw, 60px); line-height: 1; font-weight: 720; font-stretch: 112%; letter-spacing: -.04em; overflow-wrap: anywhere; }
.bc dl { margin: 0; display: grid; }
.bc dl > div { display: grid; grid-template-columns: 116px minmax(0, 1fr); gap: 12px; padding: 11px 0; border-top: 1px solid var(--line); font-size: 17px; }
.bc dt { color: var(--muted); } .bc dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; min-width: 0; }
.bc .off { color: var(--bad); } .bc s { font-weight: 450; color: var(--muted); margin-right: 8px; } .bc-sum s { display: block; font-size: 21px; line-height: 1.4; letter-spacing: 0; font-stretch: 100%; } .bc s:empty { display: none; }
.bc-says { grid-area: says; padding: clamp(20px, 2.6vw, 32px); border-radius: 12px; background: var(--raise); color: var(--text); display: grid; gap: 18px; align-content: start; min-width: 0; transition: background var(--dur) var(--ease); }
.bc-says[data-says="PAY"] { background: var(--ok); color: var(--on-accent); }
.bc-says[data-says="REFUSE"] { background: var(--bad); color: var(--on-bad); }
.bc-word { margin: 0; font-size: clamp(64px, 9vw, 116px); line-height: .9; font-weight: 800; font-stretch: 118%; letter-spacing: -.05em; }
.bc-says[data-says="REFUSE"] .bc-word { font-size: clamp(56px, 7.2vw, 92px); }
.bc-why { margin: 0; font-size: 19px; line-height: 1.4; font-weight: 600; overflow-wrap: anywhere; min-height: 2.8em; }
.bc-steps { list-style: none; margin: 0; padding: 14px 0 0; display: grid; gap: 9px; font-size: 16px; border-top: 1px solid color-mix(in srgb, currentColor 34%, transparent); }
.bc-steps li { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 10px; align-items: start; }
.bc-steps svg { display: none; margin-top: 2px; }
.bc-steps [data-step="ok"] .y, .bc-steps [data-step="no"] .n { display: block; }
.bc-steps [data-step="no"] { font-weight: 700; }
.bc-steps [data-step=""] .t { text-decoration: none; opacity: .9; }
.bc-steps [data-step=""] .y-n { display: none; }
.bc-steps [data-step=""]::before { content: ""; width: 8px; height: 8px; margin: 9px 0 0 6px; border: 1.5px solid currentColor; border-radius: 50%; opacity: .9; }
.bc-ib s, .bc-ib span { display: inline-block; font-variant-numeric: tabular-nums; } .bc-copy { margin: 0 0 14px; font-size: 17px; }
.bk .sk-grid { grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); }
.bc-not { display: grid; gap: 0; }
.bc-not p { margin: 0; padding: 18px 0; border-top: 1px solid var(--line); max-width: 46em; }
@media (max-width: 900px) { .bc { grid-template-columns: minmax(0, 1fr); grid-template-areas: "says" "acts" "pay"; } .bc-acts { grid-template-columns: repeat(2, minmax(0, 1fr)); } .bc-acts .btn { height: 50px; } .bc-acts .btn:last-child { grid-column: 1 / -1; } .bc-says { gap: 14px; } }
@media (max-width: 640px) { .bc-steps { display: none; } .bc-word, .bc-says[data-says="REFUSE"] .bc-word { font-size: 64px; } }
@media (max-width: 420px) { .bc dl > div { grid-template-columns: 92px minmax(0, 1fr); font-size: 16px; } .bc dl > .bc-ib { grid-template-columns: minmax(0, 1fr); gap: 2px; } }
@media (prefers-reduced-motion: reduce) { .bc-says { transition: none; } }`;

const JS = `
(function () {
  "use strict";
  ${VERIFY_CORE}
  var check = (function () {
    ${browserCode("src/lib/sepaText.ts")}
    ${browserCode("src/bankcheck/check.ts")}
    return function (input) { return bankCheck(input, { sha256: hexDigest, verify: verifyReceiptWeb, sepaText: sepaText }); };
  })();
  var D = JSON.parse(document.getElementById("run-data").textContent), $ = function (id) { return document.getElementById(id); };
  var pressed = null, turn = 0, STEPS = D.steps;
  // One changed thing at a time, each from the untouched example.
  function made(what) {
    var x = { xml: D.xml, proof: D.proof, card: D.card, now: D.now, seen: [] };
    if (what === "cent") x.xml = x.xml.split("1850.00").join("1850.01");
    if (what === "iban") x.xml = x.xml.split(D.iban).join(D.otherIban);
    if (what === "key") x.proof = D.otherProof;
    if (what === "late") x.now = D.late;
    if (what !== "twice") return Promise.resolve(x);
    return check(x).then(function (first) { x.seen = first.remember; return x; });
  }
  function put(id, was, now) { var off = was !== null; $(id).querySelector("s").textContent = off ? was : ""; var b = $(id).querySelector("span"); b.textContent = now; b.className = off ? "off" : ""; }
  function show(x, v) {
    var iban = x.xml.split("<CdtrAcct><Id><IBAN>")[1].split("<")[0], amount = x.xml.split('<InstdAmt Ccy="EUR">')[1].split("<")[0], fours = function (a) { return a.replace(/(.{4})(?=.)/g, "$1 "); }, euro = function (a) { return "€" + a.replace(/^(\\d+)(\\d{3})\\./, "$1,$2."); };
    put("bc-amount", amount === D.proof.terms.amount ? null : euro(D.proof.terms.amount), euro(amount));
    put("bc-iban", iban === D.iban ? null : fours(D.iban), fours(iban));
    put("bc-key", pressed === "key" ? D.card.keys[0].person : null, pressed === "key" ? "a key the bank does not know" : D.card.keys[0].person);
    put("bc-clock", pressed === "late" ? D.now.slice(11, 16) : null, x.now.slice(11, 16));
    put("bc-seen", pressed === "twice" ? "no" : null, pressed === "twice" ? "yes, once" : "no");
    var says = $("bc-says"); says.dataset.says = v.verdict; says.dataset.code = v.code;
    $("bc-word").textContent = v.verdict; $("bc-why").textContent = v.reason;
    var stop = v.verdict === "PAY" ? STEPS.length : STEPS.findIndex(function (s) { return s.split(" ").indexOf(v.code) >= 0; });
    Array.prototype.forEach.call(document.querySelectorAll(".bc-steps li"), function (li, i) { li.dataset.step = i < stop ? "ok" : i === stop ? "no" : ""; });
  }
  function run() {
    var mine = ++turn;
    Array.prototype.forEach.call(document.querySelectorAll("[data-change]"), function (b) { b.setAttribute("aria-pressed", String(b.dataset.change === pressed)); });
    return made(pressed).then(function (x) { return check(x).then(function (v) { if (mine === turn) show(x, v); }); });
  }
  document.querySelector(".bc-acts").addEventListener("click", function (e) {
    var b = e.target.closest("[data-change]"); if (!b) return;
    pressed = pressed === b.dataset.change ? null : b.dataset.change; run();
  });
  run();
})();
${COPY_JS}`;

const row = (id: string, label: string, value: string, cls = "") => `<div${cls ? ` class="${cls}"` : ""}><dt>${esc(label)}</dt><dd id="${id}"><s></s><span>${esc(value)}</span></dd></div>`;

export function bankCheckPage(): string {
  const xml = read("payment.xml"), proof = JSON.parse(read("proof.json")) as BankProof, card = JSON.parse(read("card.json")) as BankCard, otherProof = JSON.parse(read("proof-other-signer.json")) as BankProof;
  const iban = /<CdtrAcct><Id><IBAN>([^<]+)/.exec(xml)![1]!, t = proof.terms as { amount: string; vendor: string; requested_execution_date: string; debtor: { name: string; iban: string } };
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${t.requested_execution_date}T12:00:00Z`));
  const holds: [string, string, string, string][] = [
    ["file-check", "The payment file", "One payment in euros, in a format banks already read.", "payment.xml"],
    ["scan-face", "The proof", "The words you read on your phone, and your signature over them.", "proof.json"],
    ["users", "The card", "Your account, who may sign, and when it takes two people. You give it to the bank beforehand.", "card.json"],
  ];
  const body = `<main id="main" class="sk bk"><div class="wrap">
${heroHtml({ h1: "A bank could check it too", lead: "You sign a payment on your phone. Your bank could check that signature itself, and pay only what you signed.", pill: "An example with test money. No bank runs this today." })}
<section class="bc" aria-label="Try it">
<div class="bc-says" id="bc-says" data-says="" role="status" aria-live="polite"><p class="bc-word" id="bc-word">…</p><p class="bc-why" id="bc-why">Your browser is checking.</p>
<ul class="bc-steps">${BANK_STEPS.map(([l]) => `<li data-step=""><span class="y-n">${icon("check", 20).replace('class="i"', 'class="i y"')}${icon("octagon-x", 20).replace('class="i"', 'class="i n"')}</span><span class="t">${esc(l)}</span></li>`).join("")}</ul></div>
<div class="bc-acts">${BANK_BUTTONS.map(([id, l]) => `<button type="button" class="btn" data-change="${id}" aria-pressed="false">${esc(l)}</button>`).join("")}</div>
<div class="bc-pay"><p class="bc-sum" id="bc-amount"><s></s><span>€${esc(t.amount.replace(/^(\d+)(\d{3})\./, "$1,$2."))}</span></p>
<dl>${row("bc-to", "To", t.vendor)}${row("bc-iban", "IBAN", inFours(iban), "bc-ib")}${row("bc-from", "From", t.debtor.name)}${row("bc-day", "Pay on", day)}${row("bc-key", "Signed by", card.keys[0]!.person)}${row("bc-clock", "Bank's clock", EXAMPLE_NOW.slice(11, 16))}${row("bc-seen", "Paid before", "no")}</dl></div>
</section>
<noscript><p>This check runs in your browser and needs JavaScript.</p></noscript>
<section class="sk-sec" aria-labelledby="holds-h">${headHtml("What the bank holds", "", "holds-h")}
<div class="sk-grid">${holds.map(([ic, h, p, f]) => `<a class="sk-card" href="${esc(`${REPO_BLOB}${DIR}/${f}`)}"><span class="sk-ic">${icon(ic, 22)}</span><h3>${esc(h)}</h3><p>${esc(p)}</p></a>`).join("")}</div></section>
<section class="sk-sec" aria-labelledby="run-h">${headHtml("Run it yourself", "No network, no account and no key from us.", "run-h")}
<p class="bc-copy">In <a href="${esc(REPO)}">a copy of the code</a>, after <code>npm ci</code>:</p>
${codeHtml("Terminal", `$ npm run bank-check -- ${DIR}/payment.xml ${DIR}/proof.json ${DIR}/card.json --now ${EXAMPLE_NOW}`)}</section>
<section class="sk-sec" aria-labelledby="not-h">${headHtml("What it does not do", "", "not-h")}
<div class="bc-not">${BANK_CHECK_LIMITS.map((p) => `<p>${esc(p)}</p>`).join("")}</div></section>
</div></main>`;
  return page({
    title: "The bank's own check", path: BANK_CHECK_PATH, tab: null, stage: false, css: CSS, body, js: JS, source: `${DIR}/README.md`,
    description: "Changed after signing: refused. Change one cent, the IBAN or the key of a signed test payment, and watch a bank's own check say PAY or REFUSE in your browser.",
    data: { xml, proof, card, otherProof, iban, otherIban: OTHER_IBAN, now: EXAMPLE_NOW, late: EXAMPLE_LATE, steps: BANK_STEPS.map(([, c]) => c) },
  });
}

/** What this is not, in plain words. */
export const BANK_CHECK_LIMITS: readonly string[] = [
  "Changed after signing: refused. That is all it promises. If someone shows you false words and you sign them, the check says PAY.",
  "Banks already have something like it. With EBICS, used in Germany, France, Austria and Switzerland, a bank holds a company's signature keys and can wait for a second signature. Here a passkey on a phone signs words a person can read, and the proof travels beside the file.",
  "In this example a signature is good for 20 minutes. A real bank would need more time than that.",
  "Never send this example to a real bank. The accounts are published test numbers.",
];

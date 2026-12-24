// /pilot-scope: the pilot's Annex A (docs/compliance/templates/pilot-agreement.md, P25-034), drafted in the browser.
// The company answers; the page writes the annex as Markdown to copy or save. Nothing leaves the page: its policy has
// connect-src 'none' and form-action 'none'. No figure is filled in for the company: a blank or unreadable answer stays
// "[to agree]", to settle together. Test money only, as the agreement says.
//
// annexMarkdown is one function, self-contained, used by the tests here and sent to the page as its own source, so the
// page and the tests write the same text (test/pilot-scope.test.ts).

import { PRINT_CSS } from "./printCss.js";
import { esc, icon, page } from "./ui.js";
import { KIT_CSS, headHtml, heroHtml } from "./siteKit.js";
import { QA as AGENT_QA, pilotOffer } from "./forAgents.js";
import { GUARANTEES } from "./guarantees.js";
import { REPO_BLOB } from "./metalStory.js";
import { DEMO_PATH } from "../ui/more.js";

/** An icon for each guarantee the page shows. */
const G_ICON: Record<string, string> = { "g-terms": "scan-face", "g-once": "rotate-ccw", "g-keys": "lock", "g-log": "file-lock-2" };

export interface AnnexAnswers {
  company: string; flows: string[]; rails: string[]; perPayment: string; monthly: string; currency: string;
  approvers: string; weeks: string; start: string; success: string[]; exit: string;
}

export const ANNEX_FIELDS = ["company", "flows", "rails", "perPayment", "monthly", "currency", "approvers", "weeks", "start", "success", "exit"] as const;

const FLOWS: [string, string][] = [["supplier-invoices", "Supplier invoices read, checked and proposed for payment"], ["cards", "Agent cards for software and subscriptions (after the sandbox pilot)"], ["x402", "Agent-to-agent payments on a testnet, x402 (after the sandbox pilot)"]];
const RAILS: [string, string][] = [["airwallex-sandbox", "Airwallex sandbox"], ["alta-testnet", "Alta (formerly Metal) testnet (after the sandbox pilot)"], ["simulated-bank", "Purser's simulated bank"]];
const SUCCESS: [string, string][] = [
  ["no-wrong-payment", "No payment that differs from what the approver signed"],
  ["approval-time", "Time from invoice received to CFO approval"],
  ["read-accuracy", "Invoices read correctly without a person fixing them"],
  ["refusals", "Payments outside policy that were refused, and why"],
  ["effort", "Finance team hours spent on payables, before and during"],
];

/** The annex, as Markdown, from the company's answers. Self-contained: the page runs this very source. */
export function annexMarkdown(a: AnnexAnswers): string {
  const AGREE = "[to agree]";
  const LABELS: Record<string, string> = {
    "supplier-invoices": "Supplier invoices read, checked and proposed for payment", cards: "Agent cards for software and subscriptions", x402: "Agent-to-agent payments on a testnet (x402)",
    "airwallex-sandbox": "Airwallex sandbox", "alta-testnet": "Alta (formerly Metal) testnet", "simulated-bank": "Purser's simulated bank",
    "no-wrong-payment": "No payment that differs from what the approver signed", "approval-time": "Time from invoice received to CFO approval",
    "read-accuracy": "Invoices read correctly without a person fixing them", refusals: "Payments outside policy that were refused, and why",
    effort: "Finance team hours spent on payables, before and during",
  };
  const text = (s: unknown): string => {
    const t = Array.from(String(s ?? ""), (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? " " : ch)).join("").trim().slice(0, 300);
    return t ? t.replace(/[\\`*_{}[\]()#+!|<>~]/g, (c) => `\\${c}`) : AGREE;
  };
  const amount = (s: unknown): number | null => {
    const t = String(s ?? "").replace(/[\s,]/g, "");
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
    const n = Math.round(Number(t) * 100);
    return n > 0 ? n : null;
  };
  const cur = /^[A-Z]{3}$/.test(String(a.currency ?? "")) ? String(a.currency) : "EUR";
  const money = (c: number | null): string => (c === null ? AGREE : `${cur} ${(c / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  const list = (ids: unknown): string[] => (Array.isArray(ids) ? ids.filter((x) => typeof x === "string" && x in LABELS).map((x) => `- ${LABELS[x as string]}`) : []);
  const per = amount(a.perPayment), month = amount(a.monthly);
  const w = /^\d{1,2}$/.test(String(a.weeks ?? "")) && Number(a.weeks) >= 1 && Number(a.weeks) <= 52 ? `${Number(a.weeks)} weeks` : AGREE;
  const start = /^\d{4}-\d{2}-\d{2}$/.test(String(a.start ?? "")) ? String(a.start) : AGREE;
  const flows = list(a.flows), rails = list(a.rails), success = list(a.success);
  const out = [
    "# Annex A: the pilot's scope",
    "",
    `Between the provider of Purser and **${text(a.company)}** (the company), under the pilot agreement. Test money only: no real funds move in this pilot.`,
    "",
    "## 1. What the pilot covers",
    "",
    ...(flows.length ? flows : [`- ${AGREE}`]),
    "",
    "## 2. Where payments run (test money only)",
    "",
    ...(rails.length ? rails : [`- ${AGREE}`]),
    "",
    "## 3. Limits the CFO signs",
    "",
    `- Above this amount, every payment needs the approver's passkey over its exact terms: **${money(per)}**`,
    `- Cap on all payments in a month: **${money(month)}**`,
    "- The sandbox pilot's own caps, set by Purser in euros: 5,000 a payment, 20,000 a day, 100,000 a month, 250,000 in all.",
    ...(per !== null && month !== null && month < per ? ["", "> Note: the monthly cap is lower than one payment's limit. Settle which one holds."] : []),
    "",
    "## 4. Who approves",
    "",
    `- ${text(a.approvers)}`,
    "- Each approver enrols their own passkey; the provider never approves for the company.",
    "",
    "## 5. How long",
    "",
    `- Start: ${start}`,
    `- Duration: ${w}`,
    "",
    "## 6. What success looks like (measured from Purser's own records)",
    "",
    ...(success.length ? success : [`- ${AGREE}`]),
    "",
    "## 7. Acceptance",
    "",
    "- Tests A1 to A7 of the pilot's acceptance (docs/pilot/acceptance-and-rollback.md), each run once on the company's sandbox and recorded in its audit log, before the sign-off.",
    "",
    "## 8. Ending the pilot",
    "",
    `- ${text(a.exit)}`,
    "- On ending, the company's data is exported to it and then deleted (the agreement's clause 9).",
    "",
  ];
  return out.join("\n");
}

// Under a bundler that keeps function names (tsx, esbuild's keepNames), the writer's text calls __name; the page has no
// such helper, so it gets one that does nothing.
const ANNEX_JS = `(function () {
  var __name = function (f) { return f; };
  var annexMarkdown = ${annexMarkdown.toString()};
  window.purserAnnex = annexMarkdown;
  var form = document.querySelector("#ps-form"), out = document.querySelector("#ps-out"), save = document.querySelector("#ps-save"), copy = document.querySelector("#ps-copy");
  if (!form || !out) return;
  function answers() {
    var f = new FormData(form), one = function (k) { return String(f.get(k) || ""); }, many = function (k) { return f.getAll(k).map(String); };
    return { company: one("company"), flows: many("flows"), rails: many("rails"), perPayment: one("perPayment"), monthly: one("monthly"), currency: one("currency"), approvers: one("approvers"), weeks: one("weeks"), start: one("start"), success: many("success"), exit: one("exit") };
  }
  function draw() { out.textContent = annexMarkdown(answers()); }
  form.addEventListener("input", draw); form.addEventListener("change", draw); form.addEventListener("submit", function (e) { e.preventDefault(); });
  if (save) save.addEventListener("click", function () {
    var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([out.textContent || ""], { type: "text/markdown" })); a.download = "purser-pilot-annex-a.md";
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  });
  if (copy && navigator.clipboard) copy.addEventListener("click", function () { navigator.clipboard.writeText(out.textContent || "").then(function () { copy.textContent = "Copied"; }); });
  draw();
})();`;

const box = (name: string, items: [string, string][]) => items.map(([v, l]) => `<label class="ps-c"><input type="checkbox" name="${name}" value="${esc(v)}"><span>${esc(l)}</span></label>`).join("");

const CSS = `${KIT_CSS}
.ps{padding: 0 0 40px;}
ol.ps-tl{list-style: none;margin: 0;padding: 0;display: grid;gap: 12px;grid-template-columns: repeat(auto-fit,minmax(min(100%,190px),1fr));position: relative;}
ol.ps-tl li{position: relative;display: grid;gap: 6px;align-content: start;padding: 18px;border-radius: 18px;background: var(--card);border: 1px solid var(--line);}
ol.ps-tl li b{font-size: 16px;color: var(--text);} ol.ps-tl li span:last-child{color: var(--muted);font-size: 14px;line-height: 1.45;}
.ps-n{display: grid;flex: none;place-items: center;width: 30px;height: 30px;border-radius: 50%;color: var(--muted);font-size: 14px;background: var(--card);border: 1px solid var(--line);}
@media (min-width:900px){ol.ps-tl::before{content: "";position: absolute;left: 24px;right: 24px;top: 33px;height: 1px;background: var(--line);z-index: -1;}}
.ps-ul{margin: 0;padding-left: 18px;display: grid;gap: 6px;color: var(--muted);font-size: 16px;line-height: 1.5;}
.ps a.sk-card code{font-size: 14px;color: var(--muted);}
ul.ps-sc{list-style: none;margin: 0;padding: 0;display: grid;gap: 10px;grid-template-columns: repeat(auto-fill,minmax(min(100%,300px),1fr));}
ul.ps-sc li{display: flex;align-items: center;gap: 12px;padding: 14px 16px;border-radius: 16px;font-size: 16px;color: var(--text);}
.ps-faq{padding: 4px 20px;border-radius: 20px;}.ps-faq details{border-top: 1px solid var(--line);}.ps-faq details:first-child{border-top: 0;}
.ps-faq summary{cursor: pointer;min-height: 52px;display: flex;align-items: center;justify-content: space-between;gap: 12px;font-size: 16px;color: var(--text);list-style: none;}
.ps-faq summary::-webkit-details-marker{display: none;}.ps-faq summary svg{flex: none;color: var(--muted);}
.ps-faq p{margin: 0 0 14px;color: var(--muted);line-height: 1.6;}
.ps-go{margin: 16px 0 0;}
.ps-g{display: grid;grid-template-columns: minmax(0,1.05fr) minmax(0,.95fr);gap: 32px;align-items: start;}
@media (max-width:920px){.ps-g{grid-template-columns: 1fr;}}
.ps form{display: grid;gap: 16px;min-width: 0;}
.ps fieldset{border: 1px solid var(--border);border-radius: 14px;padding: 16px;margin: 0;display: grid;gap: 8px;min-width: 0;}
.ps legend{padding: 0 6px;color: var(--faint);font-size: 14px;}
.ps label{display: grid;gap: 6px;font-size: 14px;color: var(--muted);min-width: 0;}
.ps input[type=text],.ps input[type=number],.ps input[type=date],.ps select,.ps textarea{width: 100%;box-sizing: border-box;min-width: 0;background: var(--sunken);border: 1px solid var(--border);border-radius: 10px;color: var(--text);padding: 10px 12px;font: inherit;font-size: 14px;}
.ps input:focus,.ps select:focus,.ps textarea:focus{border-color: color-mix(in srgb,var(--accent,var(--muted)) 60%,transparent);}
.ps input:focus-visible,.ps select:focus-visible,.ps textarea:focus-visible{outline: 3px solid var(--accent);outline-offset: 2px;}
.ps .ps-c{display: grid;grid-template-columns: 18px 1fr;gap: 12px;align-items: center;padding: 10px 12px;border: 1px solid var(--border);border-radius: 10px;color: var(--text);font-size: 14px;cursor: pointer;transition: border-color var(--dur) var(--ease),background var(--dur) var(--ease);}
.ps .ps-c:hover{border-color: color-mix(in srgb,var(--accent,var(--muted)) 35%,var(--border));}
.ps .ps-c:has(input:checked){border-color: color-mix(in srgb,var(--accent,var(--muted)) 55%,transparent);background: color-mix(in srgb,var(--accent,var(--muted)) 8%,transparent);}
.ps .ps-c input{width: 16px;height: 16px;margin: 0;accent-color: var(--accent,#3fd0bf);}
.ps .ps-row{display: grid;grid-template-columns: minmax(0,1fr) minmax(0,1fr) minmax(0,110px);gap: 10px;}
@media (max-width:520px){.ps .ps-row{grid-template-columns: minmax(0,1fr);}}
.ps-side{position: sticky;top: 88px;display: grid;gap: 12px;min-width: 0;}
.ps-side .ps-h{color: var(--faint);font-size: 14px;}
.ps pre{background: var(--sunken);border: 1px solid var(--border);border-radius: 14px;padding: 18px;white-space: pre-wrap;word-break: break-word;font-size: 14px;line-height: 1.6;min-height: 360px;max-height: 70vh;overflow: auto;margin: 0;}
.ps pre:empty::before{content: "Annex A appears here as you fill in the form.";color: var(--faint);}
.ps .ps-act{display: flex;gap: 8px;}.ps .ps-act .btn{padding: 9px 16px;font-size: 14px;border-radius: 10px;}
.ps .note{color: var(--faint);font-size: 14px;margin: 0;}
${PRINT_CSS}
/* On paper: the annex as it was filled in, not the form's empty boxes; every answer open. */
@media print { .ps .ps-g { display: block; } .ps #ps-form { display: none !important; } .ps #ps-out { max-height: none !important; overflow: visible !important; white-space: pre-wrap; overflow-wrap: anywhere; break-inside: auto; background: none !important; }
  .ps ol.ps-tl { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; } .ps ol.ps-tl li { padding: 10px; } .ps .sk-sec { margin-top: 26px !important; padding: 0 !important; } .ps #ps-out { font-size: 14px; line-height: 1.4; } .ps-faq p { font-size: 14.5px; line-height: 1.45; margin-bottom: 10px; } .ps-faq { padding: 0; border: 0 !important; }
  .ps-faq summary { min-height: 0; padding-top: 12px; font-weight: 600; } .ps-faq summary svg { display: none; } .ps-faq details::details-content { content-visibility: visible; display: block; } .ps-faq details { break-inside: avoid; } }`;

export function pilotScopePage(): string {
  const offer = pilotOffer();
  const steps = ["Ask", "Set up", "Passkey", "Invoices in", "Agents propose"];
  const purserDoes = ["Makes your company in Purser Cloud and sends a pilot key", "Agents read each invoice and propose the payment", "Purser's code checks every proposal against your limits", "Above your limit, nothing moves until the approver signs", "The Airwallex sandbox pays, with test money; a real IBAN is refused"];
  const faq = AGENT_QA.filter(([q]) => /real money|sign a company up|Who is it for/.test(q));
  const pilotFaq: [string, string][] = [
    ["What does the pilot cost?", `Nothing: ${offer.cost}.`],
    ["How long is it?", `${offer.length[0]!.toUpperCase()}${offer.length.slice(1)}.`],
    ["What are the limits?", `${offer.limits.per_payment} a payment, ${offer.limits.per_day} a day, ${offer.limits.per_month} a month and ${offer.limits.whole_pilot} for the whole pilot, up to ${offer.limits.invoices_per_month} invoices a month; ${offer.money}.`],
    ...faq,
  ];
  const body = `<main id="main" class="ps sk"><div class="wrap">
${heroHtml({ h1: "Your pilot, in a sandbox", lead: `${offer.length[0]!.toUpperCase()}${offer.length.slice(1)}, ${offer.cost}. Agents propose; your approver signs above the limit; ${offer.money}.`,
    actions: [{ href: "/business#pilot", label: "Start a pilot", primary: true, icon: "arrow-right" }, { href: "#scope", label: "Draft the scope", icon: "file-check" }] })}
<section class="sk-sec" id="timeline" aria-labelledby="timeline-h">${headHtml("From asking to paying", "", "timeline-h")}
<ol class="ps-tl">${offer.steps.map((t, i) => `<li><span class="ps-n">${i + 1}</span><b>${esc(steps[i] ?? "")}</b><span>${esc(t[0]!.toUpperCase() + t.slice(1))}</span></li>`).join("")}</ol></section>
<section class="sk-sec" id="who" aria-labelledby="who-h">${headHtml("Your part, and Purser's", "", "who-h")}
<div class="sk-grid g2"><article class="sk-card"><div class="sk-top"><span class="sk-ic">${icon("building-2", 20)}</span><h3>You bring</h3></div><ul class="ps-ul">${offer.you_bring.map((x) => `<li>${esc(x[0]!.toUpperCase() + x.slice(1))}</li>`).join("")}<li>A person decides: your approver signs above the limit with a passkey (Face ID)</li></ul></article>
<article class="sk-card"><div class="sk-top"><span class="sk-ic">${icon("agent", 20)}</span><h3>Purser does</h3></div><ul class="ps-ul">${purserDoes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></article></div></section>
<section class="sk-sec" id="guarantees" aria-labelledby="guarantees-h">${headHtml("Guarantees, each in code", "Each names who refuses and the test that holds it.", "guarantees-h")}
<div class="sk-grid">${GUARANTEES.filter((g) => g.id in G_ICON).map((g) => `<a class="sk-card" href="${esc(`${REPO_BLOB}${g.test}`)}"><span class="sk-ic">${icon(G_ICON[g.id] ?? "shield-check", 20)}</span><h3>${esc(g.promise)}</h3><p>${esc(g.by)} · <code>${esc(g.test)}</code></p></a>`).join("")}</div></section>
<section class="sk-sec" id="success" aria-labelledby="success-h">${headHtml("What you measure", "Pick yours in the scope below; each is written into Annex A.", "success-h")}
<ul class="ps-sc">${SUCCESS.map(([, l], i) => `<li class="card"><span class="ps-n">${i + 1}</span>${esc(l)}</li>`).join("")}</ul></section>
<section class="sk-sec" id="scope" aria-labelledby="scope-h">${headHtml("Draft your pilot's scope", "Answer what you know; leave the rest. The annex is written as you type, here in your browser: nothing is sent anywhere. Test money only.", "scope-h")}
<div class="ps-g">
<form id="ps-form" autocomplete="off">
  <label>Company<input type="text" name="company" maxlength="120"></label>
  <fieldset><legend>What the pilot covers</legend>${box("flows", FLOWS)}</fieldset>
  <fieldset><legend>Where payments run</legend>${box("rails", RAILS)}</fieldset>
  <fieldset><legend>Limits the CFO signs</legend><div class="ps-row">
    <label>Approval above<input type="text" inputmode="decimal" name="perPayment" maxlength="14"></label>
    <label>Monthly cap<input type="text" inputmode="decimal" name="monthly" maxlength="14"></label>
    <label>Currency<select name="currency"><option>EUR</option><option>USD</option><option>GBP</option></select></label>
  </div></fieldset>
  <label>Who approves (roles)<input type="text" name="approvers" maxlength="200"></label>
  <fieldset><legend>How long</legend><div class="ps-row">
    <label>Start<input type="date" name="start"></label><label>Weeks<input type="number" name="weeks" min="1" max="52"></label><span></span>
  </div></fieldset>
  <fieldset><legend>What success looks like</legend>${box("success", SUCCESS)}</fieldset>
  <label>Ending the pilot<textarea name="exit" rows="2" maxlength="300"></textarea></label>
</form>
<div class="ps-side"><div class="ps-h">Annex A · preview</div><pre id="ps-out" tabindex="0" role="region" aria-label="Annex A, preview"></pre>
<div class="ps-act"><button class="btn primary" id="ps-save" type="button">${icon("file-check", 16)}Save as Markdown</button><button class="btn" id="ps-copy" type="button">Copy</button></div>
<p class="note">The annex belongs to the pilot agreement (<a href="https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/compliance/templates/pilot-agreement.md">the template</a>). Fill it in together and sign it with the agreement.</p></div>
</div></section>
<section class="sk-sec" id="faq" aria-labelledby="faq-h">${headHtml("Before you start", "", "faq-h")}<div class="card ps-faq">${pilotFaq.map(([q, a]) => `<details><summary>${esc(q)}${icon("chevron-down", 16)}</summary><p>${esc(a)}</p></details>`).join("")}</div>
<p class="sk-acts ps-go"><a class="btn primary" href="/business#pilot">${icon("arrow-right", 18)}Start a pilot</a><a class="btn" href="/pilot.json">The offer as JSON</a></p></section>
</div></main>`;
  return page({ title: "Pilot scope", path: "/pilot-scope", tab: "business", description: "Draft your Purser pilot's Annex A in your browser: what it covers, where test payments run, the CFO's limits, who approves, how long and what success looks like. Nothing is sent.", css: CSS, body, stage: false, js: ANNEX_JS, invite: DEMO_PATH, source: "Source: cloud/src/pilot.ts (the limits), /pilot.json (src/redesign/forAgents.ts), src/redesign/guarantees.ts and docs/compliance/templates/pilot-agreement.md (Annex A)." });
}

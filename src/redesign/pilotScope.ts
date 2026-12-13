// /pilot-scope: the pilot's Annex A (docs/compliance/templates/pilot-agreement.md, P25-034), drafted in the browser.
// The company answers; the page writes the annex as Markdown to copy or save. Nothing leaves the page: its policy has
// connect-src 'none' and form-action 'none'. No figure is filled in for the company: a blank or unreadable answer stays
// "[to agree]", to settle together. Test money only, as the agreement says.
//
// annexMarkdown is one function, self-contained, used by the tests here and sent to the page as its own source, so the
// page and the tests write the same text (test/pilot-scope.test.ts).

import { esc, icon, page } from "./ui.js";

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

const ANNEX_JS = `(function () {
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

const CSS = `.ps{max-width:1180px;margin:0 auto;padding:48px 20px 80px}.ps h1{font-weight:380;font-size:clamp(30px,4vw,44px);margin:0 0 10px}
.ps .lede{color:var(--muted);max-width:62ch;margin:0 0 28px}
.ps-g{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:32px;align-items:start}
@media (max-width:920px){.ps-g{grid-template-columns:1fr}}
.ps form{display:grid;gap:16px;min-width:0}
.ps fieldset{border:1px solid var(--border);border-radius:14px;padding:16px;margin:0;display:grid;gap:8px;min-width:0}
.ps legend{padding:0 6px;color:var(--faint);font-size:11.5px;letter-spacing:.14em;text-transform:uppercase}
.ps label{display:grid;gap:6px;font-size:13px;color:var(--muted);min-width:0}
.ps input[type=text],.ps input[type=number],.ps input[type=date],.ps select,.ps textarea{width:100%;box-sizing:border-box;min-width:0;background:var(--sunken);border:1px solid var(--border);border-radius:10px;color:var(--text);padding:10px 12px;font:inherit;font-size:14px}
.ps input:focus,.ps select:focus,.ps textarea:focus{outline:none;border-color:color-mix(in srgb,var(--accent,#7cc4ff) 60%,transparent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent,#7cc4ff) 18%,transparent)}
.ps .ps-c{display:grid;grid-template-columns:18px 1fr;gap:12px;align-items:center;padding:10px 12px;border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:14px;cursor:pointer;transition:border-color .15s,background .15s}
.ps .ps-c:hover{border-color:color-mix(in srgb,var(--accent,#7cc4ff) 35%,var(--border))}
.ps .ps-c:has(input:checked){border-color:color-mix(in srgb,var(--accent,#7cc4ff) 55%,transparent);background:color-mix(in srgb,var(--accent,#7cc4ff) 8%,transparent)}
.ps .ps-c input{width:16px;height:16px;margin:0;accent-color:var(--accent,#7cc4ff)}
.ps .ps-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,110px);gap:10px}
.ps-side{position:sticky;top:88px;display:grid;gap:12px;min-width:0}
.ps-side .ps-h{color:var(--faint);font-size:11.5px;letter-spacing:.14em;text-transform:uppercase}
.ps pre{background:var(--sunken);border:1px solid var(--border);border-radius:14px;padding:18px;white-space:pre-wrap;word-break:break-word;font-size:12.5px;line-height:1.6;min-height:360px;max-height:70vh;overflow:auto;margin:0}
.ps pre:empty::before{content:"Annex A appears here as you fill in the form.";color:var(--faint)}
.ps .ps-act{display:flex;gap:8px}.ps .ps-act .btn{padding:9px 16px;font-size:14px;border-radius:10px}
.ps .note{color:var(--faint);font-size:12.5px;margin:0}`;

export function pilotScopePage(): string {
  const body = `<main id="main" class="ps">
<p class="eyebrow">${icon("file-check", 14)}Pilot · Annex A</p>
<h1>Draft your pilot's scope</h1>
<p class="lede">Answer what you know; leave the rest. The annex is written as you type, here in your browser: nothing is sent anywhere. Test money only.</p>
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
<div class="ps-side"><div class="ps-h">Annex A · preview</div><pre id="ps-out" aria-live="polite"></pre>
<div class="ps-act"><button class="btn primary" id="ps-save" type="button">${icon("file-check", 16)}Save as Markdown</button><button class="btn" id="ps-copy" type="button">Copy</button></div>
<p class="note">The annex belongs to the pilot agreement (<a href="https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/compliance/templates/pilot-agreement.md">the template</a>). Fill it in together and sign it with the agreement.</p></div>
</div></main>`;
  return page({ title: "Pilot scope", path: "/pilot-scope", tab: "business", description: "Draft your Purser pilot's Annex A in your browser: what it covers, where test payments run, the CFO's limits, who approves, how long and what success looks like. Nothing is sent.", css: CSS, body, stage: false, js: ANNEX_JS, flow: { invite: "business#pilot" }, source: "Source: docs/compliance/templates/pilot-agreement.md (Annex A)." });
}

// Home's "Every invoice, sorted by the agents" (22 Dec 2026, the owner: "the whole accounting process was really useful:
// every invoice gets sorted by all the agents"): one invoice of one recorded walk through /try, followed from left to
// right, each agent's decision in its own words as the run's log has them. The walk stops at Purser's own ledger, so
// T:0's part comes from T:0's own record and says it is another run. Test money, a test passkey, the Airwallex sandbox.
// Nothing is typed: when the record no longer shows a Claude decision for each step, the section is not drawn.
import { readFileSync } from "node:fs";
import { t0Rail, type T0Rail } from "./railFacts.js";
import { REPO_BLOB } from "./metalStory.js";
import { modelName } from "./partnerKit.js";
import { t0Name } from "../ui/railScenes.js";
import { esc } from "./ui.js";

/** One of the 50 recorded walks (docs/runs/2026-11-19-mega-run.md); in this one the log holds each agent's reason whole. */
export const INVOICE_RUN_FILE = "docs/runs/2026-11-19-mega-run/run-23.json";
/** The owner's division of the work, in three sentences. The code's check is no fallback: it runs on every proposal. */
export const WHO_DOES_WHAT = "AI does the work. Code checks the rules. You sign.";

export interface InvoiceRun { ok: boolean; started_at: string; answers: { path: string; body: { invoice?: { vendor?: string; invoice_no?: string; due_date?: string; total?: string; currency?: string } } | null }[]; events: { main: { event: string; subject: string | null; fields: Record<string, unknown> }[] } }
interface Said { model: string; words: string }
export interface OneInvoice {
  id: string; supplier: string; number: string; amount: string; due: string;
  reader: { model: string }; checker: Said & { asks: boolean }; coder: Said & { account: string; costCentre: string; /** The VAT rate the Coder found no code for: a person sets it. */ vatOpen: number | null }; payer: Said & { rail: string };
}

export const invoiceRun = (): InvoiceRun => JSON.parse(readFileSync(new URL(`../../${INVOICE_RUN_FILE}`, import.meta.url), "utf8")) as InvoiceRun;
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
const str = (x: unknown) => (typeof x === "string" ? x : "");

/** The invoice the CFO signed for in this run, with each agent's own decision; null when any of them is not Claude's own, or is cut short. */
export function oneInvoice(run: InvoiceRun = invoiceRun()): OneInvoice | null {
  const E = run.events.main, signed = E.find((e) => e.event === "proposal.approved" && e.fields.method === "passkey")?.subject;
  const id = E.find((e) => e.event === "ap.status" && e.fields.status === "waiting_cfo" && e.fields.proposal_id === signed)?.subject;
  if (!run.ok || !signed || !id) return null;
  const of = (event: string) => E.find((e) => e.event === event && e.subject === id)?.fields ?? {};
  const said = (f: Record<string, unknown>): Said | null => (f.source === "claude" && f.overridden !== true && str(f.model) && str(f.reason) && !str(f.reason).endsWith("…") ? { model: str(f.model), words: str(f.reason) } : null);
  const got = of("ap.received"), read = /^claude:(claude-[\w-]+)$/.exec(str(got.read_by))?.[1], c = of("ap.checker_decided"), k = of("ap.coded"), p = of("ap.payer_proposed");
  const checker = said(c), coder = said(k), payer = said(p), paid = E.some((e) => e.event === "airwallex.simulated" && e.subject === signed && e.fields.status === "PAID");
  const inv = run.answers.map((a) => a.body?.invoice).find((i) => i?.total === got.amount && i?.currency === got.currency && !!i?.due_date);
  const rail = { bank_swift: "SWIFT", bank_local: "local bank transfer" }[str(p.rail)];
  if (!read || !checker || !coder || !payer || !paid || !rail || !inv?.vendor || !inv.invoice_no || !str(k.account) || !str(k.cost_centre)) return null;
  return {
    id, supplier: inv.vendor, number: inv.invoice_no, amount: `${inv.currency} ${Number(inv.total).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`, due: day(inv.due_date!), reader: { model: read },
    checker: { ...checker, asks: c.action === "ask_cfo" }, coder: { ...coder, account: str(k.account), costCentre: str(k.cost_centre), vatOpen: typeof k.uncoded_vat_pct === "number" ? k.uncoded_vat_pct : null }, payer: { ...payer, rail },
  };
}

export function oneInvoiceHtml(f: OneInvoice | null = oneInvoice(), t0: T0Rail | null = t0Rail()): string {
  if (!f) return "";
  const step = (who: string, result: string, more = "") => `<li><h3>${esc(who)}</h3><p class="oi-got">${esc(result)}</p>${more}</li>`;
  const said = (who: string, s: Said) => `<div><dt>${esc(who)}</dt><dd>${esc(s.words)}</dd></div>`;
  return `<section class="part" id="agents" aria-labelledby="h-agents" data-rec="${esc(INVOICE_RUN_FILE)}"><div class="wrap"><h2 id="h-agents">Every invoice, sorted by the agents.</h2>
<p class="lead">One recorded invoice from ${esc(f.supplier)}, with test money.</p>
<ol class="oi">${[
    step("Reader", `${f.amount}, due ${f.due.replace(/ \d{4}$/, "")}`),
    step("Checker", f.checker.asks ? "Checks for fraud, asks you" : "Checks for fraud"),
    step("Coder", `Account ${f.coder.account}`, f.coder.vatOpen === null ? "" : "<p>VAT code: left for a person.</p>"),
    step("Payer", `Proposes ${f.payer.rail}`),
    step("You", "Sign with Face ID"),
    ...(t0 ? [`<li data-rec="${esc(t0.rec)}"><h3>${t0Name("T:0")}</h3><p class="oi-got">${t0.entries} entries, all equal</p><p>From another run.</p></li>`] : []),
  ].join("")}</ol>
<details class="fold oi-said"><summary>In their own words</summary><dl>${said("Checker", f.checker)}${said("Coder", f.coder)}${said("Payer", f.payer)}</dl>
<p>${esc(modelName(f.reader.model))} read the file.${f.coder.vatOpen === null ? "" : ` No VAT code fits the ${f.coder.vatOpen}% on this invoice, so a person sets it.`} The cost centre is ${esc(f.coder.costCentre)}. When no AI answers, Purser's code takes over and says so. A test passkey signed here, and Airwallex's sandbox marked it paid.${t0 ? ` ${t0Name("T:0")}'s entries come from another run: posted to its sandbox, read back, and every account agreed.` : ""} <a href="${esc(`${REPO_BLOB}${INVOICE_RUN_FILE}`)}" target="_blank" rel="noopener">The recorded run</a></p></details>
<div class="oi-end"><p class="oi-who">${esc(WHO_DOES_WHAT)}</p><p class="oi-links"><a href="/books">See the books</a><a href="/agents/treasury">Meet an agent</a></p></div></div></section>`;
}

export const ONE_INVOICE_CSS = `
.oi { list-style: none; margin: 96px 0 0; padding: 0; display: grid; grid-auto-columns: minmax(0, 1fr); grid-auto-flow: column; gap: 0 26px; position: relative; }
/* The invoice's way through: one line, a stop per step, the last two filled (your signature, the books). */
/* The invoice itself, a small sheet on that line: it passes the four agents as the page scrolls and stops at you. It goes no
   further, because the books' part is another run. Where a page can't tie a motion to the scroll, or for less motion, it stands at you. */
.oi::after { content: ""; position: absolute; left: calc((100% + 26px) / 6 * 4 + 22px); bottom: calc(100% - 7px); width: 30px; height: 40px; border-radius: 4px; background: linear-gradient(var(--text), var(--text)) 6px 8px / 12px 2px no-repeat, repeating-linear-gradient(var(--track) 0 2px, transparent 2px 6px) 6px 15px / 18px 14px no-repeat, linear-gradient(var(--teal), var(--teal)) 6px 32px / 18px 3px no-repeat, var(--card); box-shadow: 0 0 0 1px color-mix(in srgb, var(--muted) 50%, transparent), 7px 9px 10px -5px rgb(11 28 44 / .28); transform: perspective(240px) rotateY(-16deg) rotateX(4deg); transform-origin: 50% 100%; }
@supports (animation-timeline: view()) { @media (prefers-reduced-motion: no-preference) and (min-width: 1081px) { .oi::after { animation: oi-pass linear both; animation-timeline: view(); animation-range: entry 100% contain 62%; } } }
@keyframes oi-pass { from { left: 22px; } }
.oi::before { content: ""; position: absolute; left: 0; right: 0; top: 8px; border-top: 2px solid var(--text); }
.oi li { position: relative; padding-top: 42px; min-width: 0; font-size: 16px; line-height: 1.45; color: var(--muted); }
.oi li::before { content: ""; position: absolute; left: 0; top: 0; width: 14px; height: 14px; border: 2px solid var(--text); border-radius: 50%; background: var(--bg); } .oi li:nth-child(n + 5)::before { background: var(--teal); border-color: var(--teal); }
.oi h3 { font-size: 23px; color: var(--text); } .oi p { margin: 2px 0 0; } .oi .oi-got { margin: 10px 0 6px; font-weight: 640; font-size: 17px; line-height: 1.35; color: var(--text); }
.oi-said { margin-top: 44px; } .oi-said summary { width: fit-content; min-height: 44px; line-height: 44px; font-weight: 640; cursor: pointer; } .oi-said dl { margin: 6px 0 0; } .oi-said dl > div { display: grid; grid-template-columns: 7em minmax(0, 1fr); gap: 2px 20px; padding: 10px 0; } .oi-said dt { font-weight: 640; } .oi-said dd { margin: 0; max-width: 46em; overflow-wrap: anywhere; } .oi-said dd::before { content: "\\201C"; } .oi-said dd::after { content: "\\201D"; } .oi-said p a { color: var(--text); } .oi-said p { margin: 10px 0 0; color: var(--muted); max-width: 46em; }
.oi-end { display: grid; grid-template-columns: 5fr 7fr; gap: 8px 60px; align-items: baseline; margin-top: 56px; } .oi-end p { margin: 0; color: var(--muted); max-width: 36em; } .oi-end .oi-who { grid-row: 1 / 3; font-size: 30px; font-weight: 720; font-stretch: 108%; letter-spacing: -.03em; line-height: 1.15; text-wrap: balance; color: var(--text); max-width: 12em; }
.oi-links { display: flex; flex-wrap: wrap; gap: 0 26px; } .oi-links a { display: inline-flex; align-items: center; min-height: 44px; color: var(--text); text-underline-offset: 4px; }
@media (max-width: 1080px) { .oi::after { display: none; } .oi { grid-auto-flow: row; gap: 0; margin-top: 34px; } .oi::before { top: 8px; bottom: 24px; left: 8px; right: auto; border-top: 0; border-left: 2px solid var(--text); }
  .oi li { padding: 0 0 32px 36px; } .oi li::before { top: 6px; } .oi li:last-child { padding-bottom: 0; } .oi .oi-got { margin: 8px 0 4px; } .oi-said { margin-top: 26px; } .oi-said dl > div { grid-template-columns: minmax(0, 1fr); } .oi-end { grid-template-columns: minmax(0, 1fr); margin-top: 38px; } .oi-end .oi-who { grid-row: auto; font-size: 27px; max-width: none; } }
`;

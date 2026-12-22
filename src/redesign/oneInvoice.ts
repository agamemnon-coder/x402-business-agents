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
  const step = (who: string, does: string, result: string, more: string) => `<li><h3>${esc(who)}</h3><p class="oi-does">${esc(does)}</p><p class="oi-got">${esc(result)}</p>${more}</li>`;
  const quote = (s: Said) => `<blockquote>${esc(s.words)}</blockquote>`;
  return `<section class="part" id="agents" aria-labelledby="h-agents" data-rec="${esc(INVOICE_RUN_FILE)}"><div class="wrap"><h2 id="h-agents">Every invoice, sorted by the agents.</h2>
<p class="lead">One invoice from a recorded run, in the agents' own words: ${esc(f.supplier)}, ${esc(f.number)}, ${esc(f.amount)}. Test money.</p>
<ol class="oi">${[
    step("Reader", "Reads it", `${f.amount}, due ${f.due}`, `<p>${esc(modelName(f.reader.model))} read the file.</p>`),
    step("Checker", "Looks for fraud and doubles", f.checker.asks ? "Asks you" : "Fine to pay", quote(f.checker)),
    step("Coder", "Picks the account", `Account ${f.coder.account}, cost centre ${f.coder.costCentre}`, `${quote(f.coder)}${f.coder.vatOpen === null ? "" : `<p>VAT code: left for a person. No code fits the ${f.coder.vatOpen}% on this invoice.</p>`}`),
    step("Payer", "Proposes the payment", `By ${f.payer.rail}`, quote(f.payer)),
    step("You", "Sign with Face ID", "Signed, then paid", `<p>A test passkey signed here, and Airwallex's sandbox marked it paid.</p>`),
    ...(t0 ? [`<li data-rec="${esc(t0.rec)}"><h3>${t0Name("T:0")}</h3><p class="oi-does">Keeps the books</p><p class="oi-got">${t0.entries} entries, all equal</p><p>From another run: posted to ${t0Name("T:0")}'s sandbox, read back, and every account agreed.</p></li>`] : []),
  ].join("")}</ol>
<div class="oi-end"><p class="oi-who">${esc(WHO_DOES_WHAT)}</p><p>Purser's code takes over when no AI answers, and says so. It also checks every proposal against your limits before money moves.</p>
<p class="oi-links"><a href="/books">See the books</a><a href="/agents/treasury">Meet an agent</a><a href="${esc(`${REPO_BLOB}${INVOICE_RUN_FILE}`)}" target="_blank" rel="noopener">The recorded run</a></p></div></div></section>`;
}

export const ONE_INVOICE_CSS = `
.oi { list-style: none; margin: 64px 0 0; padding: 0; display: grid; grid-auto-columns: minmax(0, 1fr); grid-auto-flow: column; gap: 0 26px; position: relative; }
/* The invoice's way through: one line, a stop per step, the last two filled (your signature, the books). */
.oi::before { content: ""; position: absolute; left: 0; right: 0; top: 8px; border-top: 2px solid var(--text); }
.oi li { position: relative; padding-top: 42px; min-width: 0; font-size: 16px; line-height: 1.45; color: var(--muted); }
.oi li::before { content: ""; position: absolute; left: 0; top: 0; width: 14px; height: 14px; border: 2px solid var(--text); border-radius: 50%; background: var(--bg); } .oi li:nth-child(n + 5)::before { background: var(--teal); border-color: var(--teal); }
.oi h3 { font-size: 23px; color: var(--text); } .oi p { margin: 2px 0 0; } .oi .oi-got { margin: 18px 0 8px; font-weight: 640; font-size: 17px; line-height: 1.35; color: var(--text); }
.oi blockquote { margin: 0; overflow-wrap: anywhere; } .oi blockquote::before { content: "\\201C"; } .oi blockquote::after { content: "\\201D"; } .oi blockquote + p { margin-top: 10px; }
.oi-end { display: grid; grid-template-columns: 5fr 7fr; gap: 8px 60px; align-items: baseline; margin-top: 56px; } .oi-end p { margin: 0; color: var(--muted); max-width: 36em; } .oi-end .oi-who { grid-row: 1 / 3; font-size: 30px; font-weight: 720; font-stretch: 108%; letter-spacing: -.03em; line-height: 1.15; color: var(--text); max-width: 12em; }
.oi-links { display: flex; flex-wrap: wrap; gap: 0 26px; } .oi-links a { display: inline-flex; align-items: center; min-height: 44px; color: var(--text); text-underline-offset: 4px; }
@media (max-width: 1080px) { .oi { grid-auto-flow: row; gap: 0; margin-top: 34px; } .oi::before { top: 8px; bottom: 24px; left: 8px; right: auto; border-top: 0; border-left: 2px solid var(--text); }
  .oi li { padding: 0 0 32px 36px; } .oi li::before { top: 6px; } .oi li:last-child { padding-bottom: 0; } .oi .oi-got { margin: 8px 0 4px; } .oi-end { grid-template-columns: minmax(0, 1fr); margin-top: 38px; } .oi-end .oi-who { grid-row: auto; font-size: 27px; max-width: none; } }
`;

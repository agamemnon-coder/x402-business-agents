// Home's "Every invoice, sorted by the agents" (22 Dec 2026, the owner: "the whole accounting process was really useful:
// every invoice gets sorted by all the agents"): one invoice of one recorded walk through /try, as one large sheet of paper
// that stands still while the steps pass, each step leaving its mark on it, and unsigned at the end: that part is yours.
// Each agent's decision stands in its own words as the run's log has them. The walk stops at Purser's own ledger, so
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

/** The seal's empty rings, as src/ui/seal.ts draws them for a payment nobody signed: evenly spaced from .43 to .985 of its radius. */
const RINGS = Array.from({ length: 10 }, (_, i) => `<circle r="${(58 * (.43 + .555 * i / 9)).toFixed(1)}"/>`).join("");
/** An engraved ribbon, as on the note: many threads of one wave, each a step further on. */
const RIBBON = Array.from({ length: 12 }, (_, i) => `M${Array.from({ length: 49 }, (_, j) => { const u = j / 48, f = i / 12 * Math.PI * 2; return `${(u * 440).toFixed(0)} ${(15 * (.35 + .65 * Math.sin(u * 4.7 + .5) ** 2) * Math.sin(u * Math.PI * 6 + f) * Math.cos(f * .5 + u * 2.4)).toFixed(1)}`; }).join("L")}`).join("");
/** The invoice as an object: the sheet, and on it what each step left. A picture with a name; the same facts stand in the list beside it. */
function sheetHtml(f: OneInvoice): string {
  const due = f.due.replace(/ \d{4}$/, ""), t = (x: number, y: number, cls: string, s: string) => `<text x="${x}" y="${y}" class="${cls}">${esc(s)}</text>`;
  const label = `The invoice as a sheet of paper: ${f.supplier}, invoice ${f.number}, ${f.amount}, due ${due}. The Reader marked these. The Checker ticked it, the Coder put account ${f.coder.account} on it, the Payer clipped on a ${f.payer.rail} payment. The rings for your signature are still empty.`;
  return `<div class="oi-stage"><div class="oi-sheet" role="img" aria-label="${esc(label)}">
<svg class="oi-paper" viewBox="0 0 440 590" aria-hidden="true"><defs><linearGradient id="oi-inks" gradientUnits="userSpaceOnUse" x1="0" x2="440" y1="0" y2="0">${["#007f78", "#1f3fd6", "#7429cf", "#cc1f73"].map((c, i) => `<stop offset="${i / 3}" stop-color="${c}"/>`).join("")}</linearGradient></defs><g class="oi-m1"><rect x="34" y="44" width="286" height="40" rx="5"/><rect x="34" y="166" width="150" height="34" rx="5"/><rect x="34" y="372" width="300" height="60" rx="6"/></g>
${t(42, 73, "b", f.supplier)}${t(42, 106, "s", f.number)}<path class="oi-rib" transform="translate(0 136)" d="${RIBBON}"/>${t(42, 191, "d", `Due ${due}`)}
<path class="oi-row" d="M42 238H252M362 238H398M42 264H204M362 264H398M42 290H228M362 290H398"/><path class="oi-rule" d="M42 334H398"/>${t(42, 362, "s", "Total")}${t(42, 417, "a", f.amount)}
<g class="oi-m2"><circle cx="374" cy="64" r="23"/><path d="m363 65 8 9 15-19"/></g>
<g class="oi-ring" transform="translate(348 512)">${RINGS}</g><path class="oi-m5" d="M278 462v-20h20M398 442h20v20M418 562v20h-20M298 582h-20v-20"/></svg>
<span class="oi-tab oi-m3" aria-hidden="true"><b>${esc(f.coder.account)}</b>${f.coder.vatOpen === null ? "" : "<i>VAT</i>"}</span><span class="oi-slip oi-m4" aria-hidden="true"><b>${esc(f.payer.rail)}</b>${esc(f.amount)}</span></div></div>`;
}

export function oneInvoiceHtml(f: OneInvoice | null = oneInvoice(), t0: T0Rail | null = t0Rail()): string {
  if (!f) return "";
  const step = (who: string, result: string, more = "") => `<li><h3>${esc(who)}</h3><p class="oi-got">${esc(result)}</p>${more}</li>`;
  const said = (who: string, s: Said) => `<div><dt>${esc(who)}</dt><dd>${esc(s.words)}</dd></div>`;
  return `<section class="part" id="agents" aria-labelledby="h-agents" data-rec="${esc(INVOICE_RUN_FILE)}"><div class="wrap"><h2 id="h-agents">Every invoice, sorted by the agents.</h2>
<p class="lead">One recorded invoice from ${esc(f.supplier)}, with test money.</p>
<div class="oi-g">${sheetHtml(f)}<ol class="oi">${[
    step("Reader", `${f.amount}, due ${f.due.replace(/ \d{4}$/, "")}`),
    step("Checker", f.checker.asks ? "Checks for fraud, asks you" : "Checks for fraud"),
    step("Coder", `Account ${f.coder.account}`, f.coder.vatOpen === null ? "" : "<p>VAT code: left for a person.</p>"),
    step("Payer", `Proposes ${f.payer.rail}`),
    step("You", "Sign with Face ID"),
    ...(t0 ? [`<li data-rec="${esc(t0.rec)}"><h3>${t0Name("T:0")}</h3><p class="oi-got">${t0.entries} entries, all equal</p><p>From another run.</p></li>`] : []),
  ].join("")}</ol></div>
<details class="fold oi-said"><summary>In their own words</summary><dl>${said("Checker", f.checker)}${said("Coder", f.coder)}${said("Payer", f.payer)}</dl>
<p>${esc(modelName(f.reader.model))} read the file.${f.coder.vatOpen === null ? "" : ` No VAT code fits the ${f.coder.vatOpen}% on this invoice, so a person sets it.`} The cost centre is ${esc(f.coder.costCentre)}. When no AI answers, Purser's code takes over and says so. A test passkey signed here, and Airwallex's sandbox marked it paid.${t0 ? ` ${t0Name("T:0")}'s entries come from another run: posted to its sandbox, read back, and every account agreed.` : ""} <a href="${esc(`${REPO_BLOB}${INVOICE_RUN_FILE}`)}" target="_blank" rel="noopener">The recorded run</a></p></details>
<div class="oi-end"><p class="oi-who">${esc(WHO_DOES_WHAT)}</p><p class="oi-links"><a href="/books">See the books</a><a href="/agents/treasury">Meet an agent</a></p></div></div></section>`;
}

/** The marks in order, each tied to its own step in the list. */
const MARKS = [1, 2, 3, 4, 5] as const;
export const ONE_INVOICE_CSS = `
.oi-g { display: grid; grid-template-columns: minmax(0, 6fr) minmax(0, 5fr); gap: 0 7%; margin-top: 60px; timeline-scope: ${MARKS.map((n) => `--oi-${n}`).join(", ")}; }
${/* The sheet: paper by day and by night, lit from the upper left, with an edge you can see and a shadow on the ground. It stands
   still while the steps pass. Finished it is the picture for a page that can't tie a motion to the scroll, for less motion and for print. */ ""}
.oi-stage { position: sticky; top: max(92px, calc(50vh - 325px)); height: 640px; display: grid; place-items: center; perspective: 1500px; perspective-origin: 60% 30%; }
.oi-sheet { position: relative; width: 440px; aspect-ratio: 440 / 590; transform: rotateX(7deg) rotateY(-17deg) rotateZ(1.5deg); transform-style: preserve-3d; border-radius: 7px; color: #0b1c2c; background: linear-gradient(118deg, #fff 30%, #f1f6f7 68%, #dce6e9); box-shadow: 1px 1px 0 #d3dde0, 2px 2px 0 #c6d2d6, 3px 3px 0 #b9c7cc, 4px 4px 0 #acbbc1, 16px 22px 26px -6px rgb(11 28 44 / .20), 56px 84px 90px -22px rgb(11 28 44 / .38); }
.oi-paper { display: block; width: 100%; height: 100%; } .oi-paper text { font-family: var(--font); fill: #0b1c2c; } .oi-paper .b { font-size: 25px; font-weight: 720; letter-spacing: -.02em; } .oi-paper .s { font-size: 18px; fill: #46596a; } .oi-paper .d { font-size: 19px; font-weight: 600; } .oi-paper .a { font-size: 45px; font-weight: 760; font-stretch: 108%; letter-spacing: -.035em; }
.oi-row { stroke: #d5dfe2; stroke-width: 7; stroke-linecap: round; fill: none; } .oi-rule { stroke: #b4c3c8; } .oi-rib { fill: none; stroke: url(#oi-inks); stroke-width: .8; opacity: .55; } .oi-ring circle { fill: none; stroke: #7b909d; stroke-width: 1; }
.oi-m1 rect { fill: #bfe9e4; transform-box: fill-box; transform-origin: 0 50%; } .oi-m2 circle { fill: #007f78; } .oi-m2 path { fill: none; stroke: #fff; stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; } .oi-m2 { transform-box: fill-box; transform-origin: 50% 50%; } .oi-m5 { fill: none; stroke: #007f78; stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
.oi-tab, .oi-slip { position: absolute; font-size: 17px; line-height: 1.3; } .oi-tab b, .oi-slip b { display: block; font-size: 22px; font-weight: 720; letter-spacing: -.02em; }
${/* The Coder's tab sticks out over the edge; the VAT place on it is left open. The Payer's slip lies on top, clipped to the sheet. */ ""}
.oi-tab { right: -44px; top: 31%; width: 104px; padding: 9px 12px 11px; border-radius: 6px; background: linear-gradient(118deg, #0a8f87, #00706a); color: #fff; transform: translateZ(16px); box-shadow: -6px 9px 14px -4px rgb(11 28 44 / .34); } .oi-tab i { display: block; margin-top: 7px; padding: 1px 8px; border: 1.5px dashed rgb(255 255 255 / .85); border-radius: 4px; font-style: normal; font-size: 16px; }
.oi-slip { left: -34px; bottom: 32px; width: 232px; padding: 15px 18px 16px; border-radius: 6px; background: linear-gradient(118deg, #fff 40%, #e6eef0); color: #46596a; transform: translateZ(26px) rotateZ(-3deg); box-shadow: 1px 1px 0 #c6d2d6, 2px 2px 0 #b3c1c6, 14px 20px 24px -6px rgb(11 28 44 / .34); } .oi-slip b { color: #0b1c2c; } .oi-slip::before { content: ""; position: absolute; right: 22px; top: -13px; width: 15px; height: 40px; border: 3px solid #6d8290; border-radius: 8px; }
:root[data-theme="dark"] .oi-sheet { background: linear-gradient(118deg, #f4f8f9 26%, #dfe8eb 66%, #b9c8ce); box-shadow: 1px 1px 0 #9fb0b7, 2px 2px 0 #90a2aa, 3px 3px 0 #81949d, 4px 4px 0 #728690, 16px 22px 30px -6px rgb(0 0 0 / .5), 56px 84px 90px -18px rgb(0 0 0 / .75); }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .oi-sheet { background: linear-gradient(118deg, #f4f8f9 26%, #dfe8eb 66%, #b9c8ce); box-shadow: 1px 1px 0 #9fb0b7, 2px 2px 0 #90a2aa, 3px 3px 0 #81949d, 4px 4px 0 #728690, 16px 22px 30px -6px rgb(0 0 0 / .5), 56px 84px 90px -18px rgb(0 0 0 / .75); } }
${/* Each mark comes with its own step, and goes back when you scroll back: nothing runs by itself. */ ""}
@supports (timeline-scope: --a) and (animation-timeline: view()) { @media (prefers-reduced-motion: no-preference) and (min-width: 821px) and (min-height: 700px) {
  ${MARKS.map((n) => `.oi li:nth-child(${n}) { view-timeline-name: --oi-${n}; }`).join(" ")}
  .oi-m1 rect { animation: oi-read var(--ease-2) both; } .oi-m2 { animation: oi-press var(--ease-2) both; } .oi-m3 { animation: oi-stick var(--ease-2) both; } .oi-m4 { animation: oi-lay var(--ease-2) both; } .oi-m5 { stroke-dasharray: 40 400; animation: oi-frame var(--ease-2) both; }
  .oi-m1 rect { animation-timeline: --oi-1; animation-range: cover 26% cover 44%; } .oi-m1 rect:nth-child(2) { animation-range: cover 31% cover 49%; } .oi-m1 rect:nth-child(3) { animation-range: cover 36% cover 54%; } ${[2, 3, 4, 5].map((n) => `.oi-m${n} { animation-timeline: --oi-${n}; animation-range: cover 36% cover 54%; }`).join(" ")}
} }
@keyframes oi-read { from { transform: scaleX(0); } } @keyframes oi-press { from { opacity: 0; transform: scale(1.7); } } @keyframes oi-stick { from { opacity: 0; transform: translate3d(70px, -6px, 90px) rotateZ(8deg); } } @keyframes oi-lay { from { opacity: 0; transform: translate3d(-50px, 60px, 130px) rotateZ(-11deg); } } @keyframes oi-frame { from { opacity: 0; } }
@media print { .oi-g * { animation: none !important; } .oi-stage { position: static; } }
.oi { list-style: none; margin: 0; padding: 26px 0 0; position: relative; }
${/* The way through: one line, a stop per step, the last two filled (your signature, the books). */ ""}
.oi::before { content: ""; position: absolute; left: 8px; top: 36px; bottom: 60px; border-left: 2px solid var(--text); }
.oi li { position: relative; padding: 0 0 112px 48px; min-width: 0; font-size: 17px; line-height: 1.45; color: var(--muted); } .oi li:last-child { padding-bottom: 0; }
.oi li::before { content: ""; position: absolute; left: 0; top: 10px; width: 14px; height: 14px; border: 2px solid var(--text); border-radius: 50%; background: var(--bg); } .oi li:nth-child(n + 5)::before { background: var(--teal); border-color: var(--teal); }
.oi h3 { font-size: 30px; line-height: 1.2; color: var(--text); } .oi p { margin: 2px 0 0; } .oi .oi-got { margin: 8px 0 4px; font-weight: 600; font-size: 20px; line-height: 1.35; color: var(--text); }
.oi-said { margin-top: 56px; } .oi-said summary { width: fit-content; min-height: 44px; line-height: 44px; font-weight: 640; cursor: pointer; } .oi-said dl { margin: 6px 0 0; } .oi-said dl > div { display: grid; grid-template-columns: 7em minmax(0, 1fr); gap: 2px 20px; padding: 10px 0; } .oi-said dt { font-weight: 640; } .oi-said dd { margin: 0; max-width: 46em; overflow-wrap: anywhere; } .oi-said dd::before { content: "\\201C"; } .oi-said dd::after { content: "\\201D"; } .oi-said p a { color: var(--text); } .oi-said p { margin: 10px 0 0; color: var(--muted); max-width: 46em; }
.oi-end { display: grid; grid-template-columns: 5fr 7fr; gap: 8px 60px; align-items: baseline; margin-top: 56px; } .oi-end p { margin: 0; color: var(--muted); max-width: 36em; } .oi-end .oi-who { grid-row: 1 / 3; font-size: 30px; font-weight: 720; font-stretch: 108%; letter-spacing: -.03em; line-height: 1.15; text-wrap: balance; color: var(--text); max-width: 12em; }
.oi-links { display: flex; flex-wrap: wrap; gap: 0 26px; } .oi-links a { display: inline-flex; align-items: center; min-height: 44px; color: var(--text); text-underline-offset: 4px; }
@media (max-width: 1080px) { .oi-stage { height: 560px; } .oi-sheet { width: min(100%, 380px); zoom: .86; } }
${/* On a phone the finished sheet stands above the steps, as large as the page allows. */ ""}
@media (max-width: 820px) { .oi-g { grid-template-columns: minmax(0, 1fr); margin-top: 30px; } .oi-stage { position: static; height: auto; padding: 4px 0 74px; } .oi-sheet { width: 440px; zoom: var(--oi-z, .68); transform: rotateX(6deg) rotateY(-11deg) rotateZ(1deg); } .oi { padding-top: 0; } .oi::before { top: 8px; bottom: 24px; } .oi li { padding: 0 0 30px 36px; } .oi li::before { top: 6px; } .oi h3 { font-size: 23px; } .oi .oi-got { font-size: 17px; }
  .oi-said { margin-top: 26px; } .oi-said dl > div { grid-template-columns: minmax(0, 1fr); } .oi-end { grid-template-columns: minmax(0, 1fr); margin-top: 38px; } .oi-end .oi-who { grid-row: auto; font-size: 27px; max-width: none; } }
@media (max-width: 359px) { .oi-g { --oi-z: .58; } }
`;

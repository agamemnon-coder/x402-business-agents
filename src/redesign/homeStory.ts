// Home after the globe (13 Dec 2026, the owner after his reference video: "after the globe the page scrolls clean and
// rich"). A short story on a quiet dot grid, three chapters and one row of numbers, each chapter a small mono label, a
// thin heading (its last word the site's italic accent, src/ui/siteFlow.ts), two lines, and a live product panel:
//   01 The run: /try's sample invoice through Read and check → Sign → Paid, each bar as long as the step took in a
//      recorded run (walk 1 of docs/runs/2026-11-21-phone-try: WebKit, a software test passkey, the Airwallex sandbox).
//   02 The passport: the /try demo's own limits (cloud/src/try/agentsDemo.ts DEMO), a spend within them and one over
//      that asks the CFO. Its figures are the demo's configuration, said as such.
//   03 One cent: the same run's refusal, the signed hash beside the sent one, the transfers before and after.
//   The numbers: the hero's three figures from the evidence wall (./heroWave.ts heroStats), large.
// Every figure is read from its record here, never typed in; a record that lacks a piece drops that panel. The panels
// move with CSS only (opacity, transform, width), each under prefers-reduced-motion: no-preference; still, they show
// their last frame. Nothing here fetches.

import { readFileSync } from "node:fs";
import { DEMO } from "../../cloud/src/try/agentsDemo.js";
import { heroStats, workflowFacts, WORKFLOW_RECORD, type HeroStat } from "./heroWave.js";
import { REPO_BLOB } from "./metalStory.js";
import { opensSaid } from "./linkNames.js";
import { esc, icon, TRY_URL } from "./ui.js";

interface WalkRec { run?: number; ok?: boolean; browser?: string; passkey?: string; started_at?: string; approval?: { approval_sha256: string }; airwallex?: { amount: string; approval_sha256: string; path: { status: string }[] }[];
  refusal?: { outcome?: string; changed?: string[]; signed_sha256?: string; sent_sha256?: string; transfers_before?: number; transfers_after?: number }; steps_ms?: Record<string, number | null> }

/** One step of the run panel: its words, how long it took in the recorded walk (ms), its detail. */
export interface RunBar { key: "read" | "sign" | "paid"; label: string; ms: number; detail: string }
export interface StoryFacts {
  invoice: { supplier: string; number: string; amount: string };
  walk: { run: number; day: string; browser: string };
  bars: RunBar[];
  signed: string;
  cent: { signedAmount: string; sentAmount: string; signed: string; sent: string; before: number; after: number; ms: number } | null;
}

const readRec = (): { runs?: WalkRec[] } | null => { try { return JSON.parse(readFileSync(new URL(`../../${WORKFLOW_RECORD}`, import.meta.url), "utf8")) as { runs?: WalkRec[] }; } catch { return null; } };
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const plusCent = (amount: string) => { const m = /^([A-Z]{3}) ([\d,]+)\.(\d{2})$/.exec(amount); if (!m) return null; const c = Number(m[2]!.replace(/,/g, "")) * 100 + Number(m[3]) + 1; return `${m[1]} ${Math.floor(c / 100).toLocaleString("en-GB")}.${String(c % 100).padStart(2, "0")}`; };

/**
 * The run panel's facts: the walk ./heroWave.ts workflowFacts shows (the first that passed, approved and paid at
 * Airwallex), its timings as the recorder measured them (scripts/try-live-record.ts): read_1850_ms, from "Give it to the
 * AI agent" to the CFO's button; sign_ms, the passkey; sign_to_paid_on_screen_ms; refusal_ms. A missing piece: null.
 */
export function storyFacts(rec: { runs?: WalkRec[] } | null = readRec()): StoryFacts | null {
  const wf = workflowFacts(rec as never);
  const run = rec?.runs?.find((r) => r.ok && r.approval && r.airwallex?.length);
  const ms = run?.steps_ms ?? {};
  const read = ms.read_1850_ms, sign = ms.sign_ms, paid = ms.sign_to_paid_on_screen_ms;
  const signed = run?.airwallex?.find((t) => t.approval_sha256 === run.approval?.approval_sha256);
  if (!wf || !run || !signed || wf.steps.length !== 5 || typeof read !== "number" || typeof sign !== "number" || typeof paid !== "number" || typeof run.run !== "number" || !run.started_at) return null;
  const path = signed.path.map((p) => p.status).join(" → ");
  const r = run.refusal, centMs = ms.refusal_ms;
  const sentAmount = plusCent(wf.invoice.amount);
  const cent = r?.outcome === "refused" && r.changed?.length === 1 && r.changed[0] === "amount" && r.signed_sha256 === signed.approval_sha256 && r.sent_sha256 && typeof r.transfers_before === "number" && r.transfers_before === r.transfers_after && typeof centMs === "number" && sentAmount
    ? { signedAmount: wf.invoice.amount, sentAmount, signed: r.signed_sha256, sent: r.sent_sha256, before: r.transfers_before, after: r.transfers_after!, ms: centMs } : null;
  return {
    invoice: { supplier: wf.invoice.supplier, number: wf.invoice.number, amount: wf.invoice.amount },
    walk: { run: run.run, day: new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(run.started_at)), browser: run.browser === "webkit" ? "WebKit" : String(run.browser ?? "") },
    bars: [
      { key: "read", label: "Read and check", ms: read, detail: "Reader and Checker agents (Claude); code holds the limit" },
      { key: "sign", label: run.passkey === "software-passkey" ? "Signed · test passkey" : "Signed · passkey", ms: sign, detail: `Exact terms · sha256 ${signed.approval_sha256.slice(0, 8)}…` },
      { key: "paid", label: "Paid · Airwallex sandbox", ms: paid, detail: path },
    ],
    signed: signed.approval_sha256,
    cent,
  };
}

/** Where the passport panel's figures are set: the /try demo's own code. */
export const PASSPORT_SOURCE = "cloud/src/try/agentsDemo.ts";
/** The passport panel: the /try demo's own limits and its two spends (cloud/src/try/agentsDemo.ts), in cents. */
export const PASSPORT = { currency: DEMO.currency, per: DEMO.perPaymentCents, day: DEMO.perDayCents, month: DEMO.perMonthCents, within: DEMO.withinCents, over: DEMO.overCents } as const;
const money = (cents: number, cur: string = PASSPORT.currency) => `${cur} ${Math.floor(cents / 100).toLocaleString("en-GB")}.${String(cents % 100).padStart(2, "0")}`;

/** The recorder that walked the run: it changes the signed amount by one cent (its own words, 1850.01) and records the refusal. */
export const CENT_SCRIPT = "scripts/try-live-record.ts";
export const STORY_TRY = "Try it yourself";
export const STORY_CHAPTERS = [
  { id: "run", label: "The run", head: "Agents read. Code checks. You sign.", text: ["Claude agents read the invoice, then propose.", "Code holds the limit. Above it, you sign with Face ID."] },
  { id: "passport", label: "The passport", head: "Every agent carries its limits.", text: ["The CFO signs its limits once, with Face ID.", "Within them it pays. Over them, it asks."] },
  { id: "cent", label: "One cent", head: "One cent changed. Refused.", text: ["The signature covers the exact terms.", "Change one cent after it: nothing is paid."] },
] as const;
export const NUMBERS_HEAD = "Every figure, from its record.";
/** Under the numbers: /proof, where every figure and its badge live (test/browser/awx-proof.check.ts). */
const NUMBERS_ALL = "See every record";

const rec = (file: string, words: string) => `<a class="pn-rec" href="${esc(REPO_BLOB + file)}" target="_blank" rel="noopener" title="${esc(file)}">${esc(words)}${icon("external-link", 12)}<span class="vh">${esc(`: the recorded walk ${opensSaid(REPO_BLOB + file, true).trim()}`)}</span></a>`;

function runPanel(f: StoryFacts): string {
  const most = Math.max(...f.bars.map((b) => b.ms));
  const bar = (b: RunBar, i: number) => `<li class="rb rb-${b.key}" data-i="${i}"><span class="rb-h"><b>${esc(b.label)}</b><span class="rb-t">${esc(secs(b.ms))}</span></span><span class="rb-track"><span class="rb-fill rb-w${Math.max(1, Math.round((b.ms / most) * 20))}"></span></span><small>${esc(b.detail)}</small></li>`;
  return `<div class="pn pn-run" data-rec="${esc(WORKFLOW_RECORD)}">
  <div class="pn-top"><span class="pn-k">${icon("agent", 14)}Run</span><span class="pn-tag">Demo · recorded ${esc(f.walk.day)} · test money</span></div>
  <div class="pn-inv"><span class="pn-ii">${icon("file-text", 18)}</span><span><b>${esc(f.invoice.supplier)}</b><small>${esc(f.invoice.number)}</small></span><span class="pn-amt">${esc(f.invoice.amount)}</span></div>
  <ol class="rbs">${f.bars.map(bar).join("")}</ol>
  <p class="pn-foot"><span class="pn-dot"></span>${esc(`Walk ${f.walk.run} of the ${f.walk.day} phone record · ${f.walk.browser}, a software test passkey`)} ${rec(WORKFLOW_RECORD, "record")}</p>
</div>`;
}

/** labels: the three limits' names (/business: "Payment limit" and so on, so no limit reads as a price there). */
export function passportPanel(labels: readonly [string, string, string] = ["A payment", "A day", "A month"]): string {
  const p = PASSPORT;
  const fill = (cents: number) => `pp-w${Math.min(24, Math.max(1, Math.round((cents / p.per) * 10)))}`;
  return `<div class="pn pn-pass" data-rec="${esc(PASSPORT_SOURCE)}">
  <div class="pn-top"><span class="pn-k">${icon("agent", 14)}Agent passport</span><span class="pn-tag">The /try demo's limits · test money</span></div>
  <div class="pp-id"><span class="pp-mark">${icon("agent", 26)}</span><span><b>Demo agent</b><small>Signed once by the CFO · Ed25519 + ML-DSA-65</small></span></div>
  <dl class="pp-lim"><div><dt>${esc(labels[0])}</dt><dd>${esc(money(p.per))}</dd></div><div><dt>${esc(labels[1])}</dt><dd>${esc(money(p.day))}</dd></div><div><dt>${esc(labels[2])}</dt><dd>${esc(money(p.month))}</dd></div></dl>
  <ul class="pp-spend">
    <li class="pp-ok"><span class="pp-h"><b>${esc(money(p.within))}</b><span class="pp-v">${icon("circle-check", 14)}Within · it pays</span></span><span class="pp-track"><span class="pp-fill ${fill(p.within)}"></span><i class="pp-cap"></i></span></li>
    <li class="pp-ask"><span class="pp-h"><b>${esc(money(p.over))}</b><span class="pp-v">${icon("scan-face", 14)}Over · asks the CFO</span></span><span class="pp-track"><span class="pp-fill ${fill(p.over)}"></span><i class="pp-cap"></i></span></li>
  </ul>
</div>`;
}

function centPanel(c: NonNullable<StoryFacts["cent"]>): string {
  return `<div class="pn pn-cent" data-rec="${esc(`${WORKFLOW_RECORD} ${CENT_SCRIPT}`)}">
  <div class="pn-top"><span class="pn-k">${icon("shield-check", 14)}Execution guard</span><span class="pn-tag">Demo · recorded · test money</span></div>
  <div class="ct-row ct-signed"><small>Signed</small><b>${esc(c.signedAmount)}</b><code>sha256 ${esc(c.signed.slice(0, 16))}…</code></div>
  <div class="ct-row ct-sent"><small>Sent</small><b>${esc(c.sentAmount)}</b><code>sha256 ${esc(c.sent.slice(0, 16))}…</code></div>
  <div class="ct-no">${icon("ban", 18)}<span><b>Refused · nothing paid</b><small>${esc(`The hashes differ · transfers ${c.before} before, ${c.after} after · ${secs(c.ms)}`)}</small></span></div>
  <p class="pn-foot"><span class="pn-dot"></span>${esc("The same recorded walk, one cent added after signing")} ${rec(WORKFLOW_RECORD, "record")}</p>
</div>`;
}

function numbersHtml(stats: HeroStat[]): string {
  if (!stats.length) return "";
  return `<section class="st st-nums" aria-labelledby="h-nums"><div class="wrap">
  <p class="st-n">The numbers</p>
  <h2 class="st-h" id="h-nums">${esc(NUMBERS_HEAD)}</h2>
  <ul class="bign">${stats.map((s) => `<li data-rec="${esc(s.rec)}"><a href="${esc(s.href)}" title="${esc(s.source)}"><b>${esc(s.value)}</b><span>${esc(s.words)}</span></a></li>`).join("")}</ul>
  <a class="st-go" href="proof">${esc(NUMBERS_ALL)}${icon("arrow-right", 16)}</a>
</div></section>`;
}

/** The story's markup, after the hero; a chapter whose record lacks a piece is left out. */
export function storyHtml(f: StoryFacts | null = storyFacts(), stats: HeroStat[] = heroStats()): string {
  const panels: Record<string, string> = { run: f ? runPanel(f) : "", passport: passportPanel(), cent: f?.cent ? centPanel(f.cent) : "" };
  const chapter = (c: (typeof STORY_CHAPTERS)[number]) => panels[c.id] ? `<section class="st st-${c.id}" id="${c.id}" aria-labelledby="h-${c.id}"><div class="wrap st-g">
  <div class="st-copy"><p class="st-n">${esc(c.label)}</p><h2 class="st-h" id="h-${c.id}">${esc(c.head)}</h2><p class="st-p">${c.text.map(esc).join("<br>")}</p>${c.id !== "cent" ? `<a class="st-go" href="${TRY_URL}">${esc(STORY_TRY)}${icon("arrow-right", 16)}</a>` : ""}</div>
  ${panels[c.id]}
</div></section>` : "";
  return `${STORY_CHAPTERS.map(chapter).join("\n")}\n${numbersHtml(stats)}`;
}

const STEP = 3.2, LOOP = 12;
export const STORY_CSS = `
/* The story after the globe (./homeStory.ts): a dot grid, mono labels, thin headings, two lines, a live panel each. */
main.ent section.st { position: relative; padding: clamp(72px, 11vw, 136px) 0; background-image: none; }
main.ent section.st::before { content: ""; position: absolute; inset: 0; z-index: -1; pointer-events: none;
  background-image: radial-gradient(circle, color-mix(in srgb, var(--accent) 22%, transparent) 1px, transparent 1.3px); background-size: 24px 24px;
  -webkit-mask-image: radial-gradient(70% 60% at 60% 50%, #000, transparent 75%); mask-image: radial-gradient(70% 60% at 60% 50%, #000, transparent 75%); opacity: .55; }
.st-g { display: grid; gap: 40px; align-items: center; }
@media (min-width: 960px) { .st-g { grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); gap: 72px; } }
.st-n { margin: 0 0 18px; display: flex; align-items: center; gap: 12px; font: 500 12px/1 var(--mono); letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
/* The chapter's number is drawn by CSS (01, 02 …): a label, not a figure of any record. */
main.ent { counter-reset: st; }
.st-n::before { counter-increment: st; content: counter(st, decimal-leading-zero); padding-right: 40px; color: var(--accent); background: linear-gradient(color-mix(in srgb, var(--accent) 60%, transparent), color-mix(in srgb, var(--accent) 60%, transparent)) no-repeat right center / 28px 1px; }
h2.st-h { margin: 0; font-size: clamp(32px, 4.4vw, 54px); line-height: 1.06; letter-spacing: -.035em; text-wrap: balance; }
.st-p { margin: 20px 0 0; max-width: 34em; font-size: clamp(16px, 1.35vw, 18px); line-height: 1.6; font-weight: 300; color: var(--muted); }
a.st-go { margin-top: 22px; display: inline-flex; align-items: center; gap: 8px; min-height: 44px; color: var(--accent); font-weight: 500; text-decoration: none; }
a.st-go:hover { text-decoration: underline; text-underline-offset: 4px; }
/* A panel: glass, a hairline, a soft light at its top edge. */
.pn { position: relative; min-width: 0; padding: 18px; border-radius: 22px; border: 1px solid var(--glass-line); background: linear-gradient(165deg, color-mix(in srgb, var(--surface) 78%, transparent), color-mix(in srgb, var(--bg) 70%, transparent));
  box-shadow: var(--hi), 0 50px 100px -50px var(--glow), 0 24px 60px -36px rgba(0, 0, 0, .6); }
/* No backdrop blur on the panels (13 Dec 2026, "keep 120 fps"): over the moving silk a blur is redone every frame; a
   denser glass instead. */
:root[data-theme="dark"] .pn, .pn { background: linear-gradient(165deg, color-mix(in srgb, var(--surface) 90%, transparent), color-mix(in srgb, var(--bg) 86%, transparent)); }
.pn::before { content: ""; position: absolute; left: 12%; right: 12%; top: -1px; height: 1px; background: linear-gradient(90deg, transparent, #a8c6ff, transparent); }
.pn-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 14px; }
.pn-k { display: inline-flex; align-items: center; gap: 7px; font: 500 12px/1 var(--mono); letter-spacing: .12em; text-transform: uppercase; color: var(--accent); }
.pn-tag { padding: 4px 10px; border-radius: 999px; border: 1px solid var(--glass-line); font-size: 11.5px; color: var(--muted); white-space: nowrap; }
.pn-foot { margin: 14px 0 0; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; font-size: 12px; color: var(--faint); }
.pn-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 10px var(--glow); }
a.pn-rec { display: inline-flex; align-items: center; gap: 4px; min-height: 44px; color: var(--accent); text-decoration: none; }
a.pn-rec:hover { text-decoration: underline; }
.pn code { font: 12px/1.4 var(--mono); color: var(--muted); overflow-wrap: anywhere; }
/* 01 The run: the invoice, then three bars as long as each step took. */
.pn-inv { display: grid; grid-template-columns: 36px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 10px 12px; border-radius: 14px; border: 1px solid var(--glass-line); background: color-mix(in srgb, var(--text) 3%, transparent); }
.pn-ii { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; color: var(--accent); background: var(--accent-soft); }
.pn-inv > span:nth-child(2) { display: grid; min-width: 0; } .pn-inv b { font-weight: 500; font-size: 14.5px; } .pn-inv small { color: var(--muted); font: 12px/1.4 var(--mono); }
.pn-amt { font-size: 18px; font-weight: 400; letter-spacing: -.01em; font-variant-numeric: tabular-nums; white-space: nowrap; }
ol.rbs { list-style: none; margin: 14px 0 0; padding: 0; display: grid; gap: 12px; }
.rb { display: grid; gap: 6px; }
.rb-h { display: flex; justify-content: space-between; gap: 10px; font-size: 13.5px; } .rb-h b { font-weight: 500; }
.rb-t { font: 12.5px/1.3 var(--mono); color: var(--accent); font-variant-numeric: tabular-nums; }
.rb-track { position: relative; height: 6px; border-radius: 6px; background: color-mix(in srgb, var(--text) 7%, transparent); overflow: hidden; }
.rb-fill { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 6px; background: linear-gradient(90deg, #1e3a6e, #6ea0ff 60%, #a8c6ff); box-shadow: 0 0 14px rgba(110, 160, 255, .5); transform-origin: left; }
${Array.from({ length: 20 }, (_, i) => `.rb-w${i + 1} { width: ${(i + 1) * 5}%; }`).join(" ")}
.rb small { font-size: 12px; color: var(--muted); overflow-wrap: anywhere; }
/* 02 The passport: the agent, its three limits, a spend within and one over. */
.pp-id { display: flex; align-items: center; gap: 12px; }
.pp-mark { width: 48px; height: 48px; border-radius: 14px; display: grid; place-items: center; color: #a8c6ff; background: radial-gradient(circle at 30% 25%, #1e3a6e, var(--bg)); border: 1px solid var(--glass-line); box-shadow: 0 0 30px -6px var(--glow); }
.pp-id > span:last-child { display: grid; gap: 2px; } .pp-id b { font-weight: 500; } .pp-id small { font-size: 12px; color: var(--muted); }
dl.pp-lim { margin: 16px 0 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
dl.pp-lim div { padding: 10px 12px; border-radius: 12px; border: 1px solid var(--glass-line); background: color-mix(in srgb, var(--text) 3%, transparent); min-width: 0; }
dl.pp-lim dt { font: 500 11px/1.3 var(--mono); letter-spacing: .08em; text-transform: uppercase; color: var(--faint); }
dl.pp-lim dd { margin: 4px 0 0; font-size: 15px; font-variant-numeric: tabular-nums; white-space: nowrap; }
ul.pp-spend { list-style: none; margin: 16px 0 0; padding: 0; display: grid; gap: 12px; }
.pp-h { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 6px; } .pp-h b { font-weight: 400; font-variant-numeric: tabular-nums; }
.pp-v { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--muted); }
.pp-ok .pp-v { color: var(--accent); } .pp-ask .pp-v { color: #a8c6ff; }
.pp-track { position: relative; display: block; height: 8px; border-radius: 8px; background: color-mix(in srgb, var(--text) 7%, transparent); }
.pp-fill { position: absolute; left: 0; top: 0; bottom: 0; max-width: 100%; border-radius: 8px; background: linear-gradient(90deg, #1e3a6e, #6ea0ff); transform-origin: left; }
.pp-ask .pp-fill { background: linear-gradient(90deg, #1e3a6e, #6ea0ff 40%, #a8c6ff); box-shadow: 0 0 18px rgba(168, 198, 255, .55); }
.pp-cap { position: absolute; top: -4px; bottom: -4px; left: calc(41.6667% - 1px); width: 2px; border-radius: 2px; background: var(--text); opacity: .55; }
${Array.from({ length: 24 }, (_, i) => `.pp-w${i + 1} { width: ${((i + 1) * 100 / 24).toFixed(3)}%; }`).join(" ")}
/* 03 One cent: signed and sent, the hashes, the refusal. */
.ct-row { display: grid; grid-template-columns: 4.5em auto minmax(0, 1fr); gap: 12px; align-items: baseline; padding: 12px 0; border-bottom: 1px solid var(--glass-line); }
.ct-row small { font: 500 11px/1.3 var(--mono); letter-spacing: .08em; text-transform: uppercase; color: var(--faint); }
.ct-row b { font-size: 20px; font-weight: 300; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ct-sent b { color: #a8c6ff; }
.ct-no { margin-top: 14px; display: grid; grid-template-columns: 36px minmax(0, 1fr); gap: 12px; align-items: center; padding: 12px; border-radius: 14px; border: 1px solid color-mix(in srgb, var(--bad) 45%, transparent); background: color-mix(in srgb, var(--bad) 9%, transparent); color: var(--bad); }
.ct-no > svg { justify-self: center; }
.ct-no span { display: grid; gap: 3px; } .ct-no b { font-weight: 500; } .ct-no small { font-size: 12.5px; color: var(--muted); }
@media (max-width: 520px) { .ct-row { grid-template-columns: 1fr auto; } .ct-row code { grid-column: 1 / -1; } dl.pp-lim dd { font-size: 13.5px; } .pn { padding: 14px; } .pn-tag { white-space: normal; text-align: right; } }
/* 04 The numbers: three, large and thin, each a link to its tile on /proof. */
ul.bign { list-style: none; margin: 48px 0 0; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border-top: 1px solid var(--glass-line); }
ul.bign li { border-left: 1px solid var(--glass-line); } ul.bign li:first-child { border-left: 0; }
ul.bign a { display: grid; gap: 10px; padding: 32px 24px 8px; color: inherit; text-decoration: none; }
ul.bign li:first-child a { padding-left: 0; }
ul.bign b { font-size: clamp(56px, 9vw, 120px); line-height: .9; font-weight: 200; letter-spacing: -.05em; font-variant-numeric: tabular-nums; background: linear-gradient(180deg, var(--text), #6ea0ff); -webkit-background-clip: text; background-clip: text; color: transparent; }
ul.bign span { max-width: 16em; font-size: 14.5px; line-height: 1.45; color: var(--muted); }
ul.bign a:hover span { color: var(--text); text-decoration: underline; text-underline-offset: 3px; }
@media (max-width: 700px) { ul.bign { grid-template-columns: 1fr; } ul.bign li { border-left: 0; border-bottom: 1px solid var(--glass-line); } ul.bign a { padding: 22px 0; } }
/* The panels play on a loop: the run's bars fill in turn, the passport's spends fill to the cap and past it, the cent's
   sent row and refusal come in. Under reduced motion each shows its last frame. */
@media (prefers-reduced-motion: no-preference) {
  .rb-fill { animation: st-fill ${LOOP}s cubic-bezier(.4, 0, .2, 1) infinite both; }
  .rb[data-i="1"] .rb-fill { animation-name: st-fill1; } .rb[data-i="2"] .rb-fill { animation-name: st-fill2; }
  .pp-ok .pp-fill { animation: st-fill ${LOOP}s cubic-bezier(.4, 0, .2, 1) infinite both; }
  .pp-ask .pp-fill { animation: st-fill1 ${LOOP}s cubic-bezier(.4, 0, .2, 1) infinite both; }
  .pp-ask .pp-v, .ct-sent, .ct-no { animation: st-in2 ${LOOP}s ease-out infinite both; }
  .pp-mark::after, .pn-dot::after { animation: st-glow 3.2s ease-in-out infinite; }
}
/* The panels' glow breathes on the compositor: the opacity of a halo, never a box-shadow that repaints each frame. */
.pp-mark, .pn-dot { position: relative; }
.pp-mark::after, .pn-dot::after { content: ""; position: absolute; inset: -6px; border-radius: inherit; pointer-events: none; box-shadow: 0 0 26px -2px var(--glow); opacity: .5; }
@keyframes st-fill { 0% { transform: scaleX(0); } ${(STEP / LOOP * 100).toFixed(0)}%, 92% { transform: scaleX(1); } 100% { transform: scaleX(0); } }
@keyframes st-fill1 { 0%, ${(STEP / LOOP * 100).toFixed(0)}% { transform: scaleX(0); } ${(2 * STEP / LOOP * 100).toFixed(0)}%, 92% { transform: scaleX(1); } 100% { transform: scaleX(0); } }
@keyframes st-fill2 { 0%, ${(2 * STEP / LOOP * 100).toFixed(0)}% { transform: scaleX(0); } ${(3 * STEP / LOOP * 100).toFixed(0)}%, 92% { transform: scaleX(1); } 100% { transform: scaleX(0); } }
@keyframes st-in2 { 0%, ${(STEP / LOOP * 100).toFixed(0)}% { opacity: .4; transform: translateY(4px); } ${(2 * STEP / LOOP * 100).toFixed(0)}%, 92% { opacity: 1; transform: none; } 100% { opacity: .4; transform: translateY(4px); } }
@keyframes st-glow { 0%, 100% { opacity: .3; } 50% { opacity: 1; } }
/* The scroll (13 Dec 2026, the owner: "really fix the scrolling", his reference video: clean numbered sections, the
   strands flowing on behind them, live panels that play as they enter, big thin numbers). Everything here is transform
   and opacity on the compositor; no scroll listener does layout. Content is visible without script and in a full-page
   screenshot: never hidden; a chapter still below the screen after the reader's first scroll (sf-wait, src/ui/siteFlow.ts)
   only holds its panel's loop, which starts from its first frame as the chapter comes in (sf-in). */
main.ent section.st.sf-in { animation: none; }
@media (prefers-reduced-motion: no-preference) {
  main.ent section.st.sf-wait .pn * { animation: none !important; }
  main.ent section.st.sf-in .st-copy > * { animation: st-up .9s cubic-bezier(.2, .7, .2, 1) both; }
  main.ent section.st.sf-in .st-copy > :nth-child(2) { animation-delay: .08s; } main.ent section.st.sf-in .st-copy > :nth-child(3) { animation-delay: .16s; } main.ent section.st.sf-in .st-copy > :nth-child(4) { animation-delay: .24s; }
  main.ent section.st.sf-in .pn { animation: st-panel 1.1s cubic-bezier(.2, .7, .2, 1) .12s both; }
  main.ent section.st.sf-in ul.bign li { animation: st-up 1s cubic-bezier(.2, .7, .2, 1) both; }
  main.ent section.st.sf-in ul.bign li:nth-child(2) { animation-delay: .12s; } main.ent section.st.sf-in ul.bign li:nth-child(3) { animation-delay: .24s; }
  main.ent section.st.sf-in ul.bign li::before { animation: st-line 1.4s cubic-bezier(.2, .7, .2, 1) .3s both; }
}
@keyframes st-up { from { opacity: 0; transform: translateY(28px); } to { opacity: 1; transform: none; } }
@keyframes st-panel { from { opacity: 0; transform: translateY(48px) scale(.97); } to { opacity: 1; transform: none; } }
@keyframes st-line { from { transform: scaleX(0); } to { transform: scaleX(1); } }
/* A light along the top of each big number, drawn as it comes in. */
ul.bign li { position: relative; }
ul.bign li::before { content: ""; position: absolute; left: 0; right: 0; top: -1px; height: 1px; background: linear-gradient(90deg, #6ea0ff, #a8c6ff 40%, transparent); transform-origin: left; }
/* Each chapter's big, thin number behind it (CSS counters: a label, not a figure), drifting against the scroll where the
   browser runs scroll-driven animations; elsewhere it stands still. */
main.ent section.st:not(.st-nums) { counter-increment: stbig; }
main.ent { counter-reset: st stbig; }
main.ent section.st:not(.st-nums)::after { content: counter(stbig, decimal-leading-zero); position: absolute; right: max(2vw, calc(50% - 600px)); top: 6%; z-index: -1; pointer-events: none;
  font: 200 clamp(120px, 20vw, 280px)/1 Inter, system-ui, sans-serif; letter-spacing: -.06em; color: transparent; -webkit-text-stroke: 1px color-mix(in srgb, #6ea0ff 26%, transparent); opacity: .7; }
@media (max-width: 959px) { main.ent section.st:not(.st-nums)::after { top: 2%; right: 12px; font-size: 120px; opacity: .45; } }
@supports (animation-timeline: view()) {
  @media (prefers-reduced-motion: no-preference) {
    main.ent section.st:not(.st-nums)::after { animation: st-drift linear both; animation-timeline: view(); animation-range: cover; }
  }
}
@keyframes st-drift { from { transform: translateY(70px); } to { transform: translateY(-70px); } }
`;

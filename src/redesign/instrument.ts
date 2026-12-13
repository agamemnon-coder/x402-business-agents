// Home's instrument and its money path (13 Dec 2026, Max: "it needs to look like a finance security layer, trustworthy
// ... we built incredible things"; his references: a strand torus with HUD telemetry, a decision tree on a timeline rail).
//
//   1. The hero's instrument: the strand torus (src/ui/torus.ts) inside a HUD frame. Its readouts and its verification
//      log are one recorded /try walk's own values (walk 1 of docs/runs/2026-11-21-phone-try/summary.json, the walk
//      Home's story shows): the terms' hash the passkey signed, the signature's algorithm (the recorder's software test
//      passkey, ES256), the request id Purser sent Airwallex, the proof's checks, and each step's time as the
//      recorder measured it. Nothing is typed in; a record that lacks a piece drops the instrument.
//   2. The money path: proposal → policy → passkey → guard → rail → proof, a rail of six gates, the stops branching off
//      in red, each stop from its record (the walk's hold and refusal, the evidence wall's attacks, the Alta and Visa
//      refusals of ./home.ts proofRows), each linked to it.
// Motion is CSS (transform, opacity) under prefers-reduced-motion: no-preference; the torus draws one still frame under
// reduce. Nothing here fetches.

import { readFileSync } from "node:fs";
import { WORKFLOW_RECORD } from "./heroWave.js";
import { REPO_BLOB } from "./metalStory.js";
import { opensSaid } from "./linkNames.js";
import { esc, icon } from "./ui.js";

interface WalkRec {
  run?: number; ok?: boolean; passkey?: string; started_at?: string;
  approval?: { approval_sha256?: string; equals_transfer_metadata?: boolean; approved?: string };
  airwallex?: { amount: string; airwallex_request_id?: string; approval_sha256: string; path: { status: string; at?: string }[]; scheduled_to_paid_ms?: number }[];
  refusal?: { outcome?: string; changed?: string[]; signed_sha256?: string; sent_sha256?: string; transfers_before?: number; transfers_after?: number };
  held?: { outcome?: string; rule?: string; decided_by?: string };
  bundle?: { paid?: { repo_verifier?: { ok?: boolean; checks?: number; failed?: string[] } } | null };
  steps_ms?: Record<string, number | null>;
  claude?: { entries?: number; models?: string[] };
}

/** One recorded walk, as the instrument shows it. Every value is the record's. */
export interface WalkFacts {
  run: number; day: string;
  amount: string; sentAmount: string;
  terms: string; sent: string; requestId: string;
  /** The recorder's software test passkey: an ES256 key (test/browser/support/softPasskey.ts). */
  alg: "ES256";
  checks: number;
  ms: { read: number; sign: number; railPaid: number; refusal: number; verify: number };
  transfers: { before: number; after: number };
  claude: { calls: number; model: string };
  hold: string | null;
}

const readRec = (): { runs?: WalkRec[] } | null => { try { return JSON.parse(readFileSync(new URL(`../../${WORKFLOW_RECORD}`, import.meta.url), "utf8")) as { runs?: WalkRec[] }; } catch { return null; } };
const isMs = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const euro = (a: string) => { const m = /^([A-Z]{3}) (\d+)\.(\d{2})$/.exec(a); return m ? `${m[1]} ${Number(m[2]).toLocaleString("en-GB")}.${m[3]}` : null; };
const plusCent = (a: string) => { const m = /^([A-Z]{3}) ([\d,]+)\.(\d{2})$/.exec(a); if (!m) return null; const c = Number(m[2]!.replace(/,/g, "")) * 100 + Number(m[3]) + 1; return `${m[1]} ${Math.floor(c / 100).toLocaleString("en-GB")}.${String(c % 100).padStart(2, "0")}`; };

/**
 * The walk's facts: the first walk that passed, approved and was paid at Airwallex with the signed hash in Airwallex's
 * record (as ./heroWave.ts workflowFacts picks it), its refusal of the one-cent change, its paid proof's checks (the
 * repository's own verifier, all passing) and its timings. Any piece missing: null, and Home shows no instrument.
 */
export function walkFacts(rec: { runs?: WalkRec[] } | null = readRec()): WalkFacts | null {
  const run = rec?.runs?.find((r) => r.ok && r.approval?.approval_sha256 && r.airwallex?.length);
  if (!run || typeof run.run !== "number" || !run.started_at || run.passkey !== "software-passkey") return null;
  const terms = run.approval!.approval_sha256!;
  const paid = run.airwallex!.find((t) => t.approval_sha256 === terms);
  const amount = paid ? euro(paid.amount) : null;
  const status = paid?.path.map((p) => p.status) ?? [];
  const r = run.refusal, ms = run.steps_ms ?? {}, v = run.bundle?.paid?.repo_verifier;
  const sentAmount = amount ? plusCent(amount) : null;
  if (!paid || !amount || !sentAmount || !run.approval!.equals_transfer_metadata || status[status.length - 1] !== "PAID" || !paid.airwallex_request_id || !isMs(paid.scheduled_to_paid_ms)) return null;
  if (r?.outcome !== "refused" || r.changed?.join() !== "amount" || r.signed_sha256 !== terms || !r.sent_sha256 || r.sent_sha256 === terms || typeof r.transfers_before !== "number" || r.transfers_before !== r.transfers_after) return null;
  if (!v?.ok || !v.checks || v.failed?.length) return null;
  const read = ms.read_1850_ms, sign = ms.sign_ms, refusal = ms.refusal_ms, verify = ms.verify_ms;
  if (!isMs(read) || !isMs(sign) || !isMs(refusal) || !isMs(verify)) return null;
  return {
    run: run.run,
    day: new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(run.started_at)),
    amount, sentAmount, terms, sent: r.sent_sha256, requestId: paid.airwallex_request_id, alg: "ES256", checks: v.checks,
    ms: { read, sign, railPaid: paid.scheduled_to_paid_ms, refusal, verify },
    transfers: { before: r.transfers_before, after: r.transfers_after! },
    claude: { calls: run.claude?.entries ?? 0, model: run.claude?.models?.[0] ?? "" },
    hold: run.held?.outcome === "hold" && run.held.decided_by === "code" && run.held.rule ? run.held.rule : null,
  };
}

const head = (h: string, n = 8) => `${h.slice(0, n)}…${h.slice(-6)}`;
const opens = (rec: string) => opensSaid(REPO_BLOB + rec, true).trim();
const recLink = (rec: string, words: string, what: string, cls = "in-rec") => `<a class="${cls}" href="${esc(REPO_BLOB + rec)}" target="_blank" rel="noopener" title="${esc(rec)}">${esc(words)}${icon("external-link", 12)}<span class="vh">${esc(`: ${what} ${opens(rec)}`)}</span></a>`;

/** The log's rows: step, check, result, time. The result's class is its colour (blue checks, red refusal). */
export interface LogRow { step: string; check: string; result: string; tone: "pass" | "held" | "signed" | "paid" | "refused"; ms: number | null }
export function walkLog(f: WalkFacts): LogRow[] {
  return [
    { step: "Read", check: f.amount, result: "Proposed", tone: "pass", ms: f.ms.read },
    { step: "Policy", check: "Over the limit", result: "Held", tone: "held", ms: null },
    { step: "Passkey", check: `${f.alg} · ${f.terms.slice(0, 8)}`, result: "Signed", tone: "signed", ms: f.ms.sign },
    { step: "Rail", check: `Airwallex · ${f.requestId.slice(0, 8)}`, result: "Paid", tone: "paid", ms: f.ms.railPaid },
    { step: "Tamper", check: `+${f.sentAmount.split(" ")[0]} 0.01 · ${f.sent.slice(0, 8)}≠${f.terms.slice(0, 8)}`, result: "Refused", tone: "refused", ms: f.ms.refusal },
    { step: "Proof", check: `all ${f.checks} checks`, result: "Valid", tone: "pass", ms: f.ms.verify },
  ];
}

/** A time's bar, on a log scale (100 ms to 10 s), in twentieths: lg-w1 … lg-w20. */
const logW = (ms: number) => Math.max(1, Math.min(20, Math.round(((Math.log10(Math.max(ms, 100)) - 2) / 2) * 20)));

/** The hero's instrument: the readouts, the torus, two side readings and the log. */
export function heroInstrumentHtml(f: WalkFacts | null = walkFacts()): string {
  if (!f) return "";
  const rows = walkLog(f);
  const read = (k: string, v: string, title?: string) => `<div><dt>${esc(k)}</dt><dd${title ? ` title="${esc(title)}"` : ""}>${esc(v)}</dd></div>`;
  const bars = [["read", f.ms.read], ["sign", f.ms.sign], ["rail", f.ms.railPaid], ["guard", f.ms.refusal], ["proof", f.ms.verify]] as const;
  return `<figure class="e-inst" aria-labelledby="in-k" data-rec="${esc(WORKFLOW_RECORD)}">
  <div class="in-top"><p class="in-k" id="in-k"><span class="in-dot"></span>${esc(`Execution guard · walk ${f.run}, ${f.day}`)}</p><span class="in-tag">Recorded · test money</span></div>
  <dl class="in-read">${read("terms_sha256", head(f.terms), f.terms)}${read("signature", `${f.alg} · test key`)}${read("request_id", `${f.requestId.slice(0, 13)}…`, f.requestId)}${read("proof", `all ${f.checks} checks pass`)}</dl>
  <div class="in-stage"><canvas class="h-torus" aria-hidden="true"></canvas>
    <div class="in-side in-a" aria-hidden="true"><span class="in-sk">A / step time · ms</span><ul class="in-bars">${bars.map(([k, ms]) => `<li><i class="lg-h${logW(ms)}"></i><span>${esc(k)}</span></li>`).join("")}</ul></div>
    <div class="in-side in-b" aria-hidden="true"><span class="in-sk">B / challenge</span><code>sha256(v1‖terms)</code></div>
  </div>
  <table class="vlog"><caption class="vh">${esc(`Verification log of walk ${f.run}`)}</caption><thead><tr><th scope="col">#</th><th scope="col">Step</th><th scope="col">Check</th><th scope="col">Result</th><th scope="col">ms</th></tr></thead>
  <tbody>${rows.map((r, i) => `<tr class="vl-${r.tone}"><td>${String(i + 1).padStart(3, "0")}</td><th scope="row">${esc(r.step)}</th><td class="vl-c">${esc(r.check)}</td><td><span class="vl-r">${esc(r.result)}</span></td><td class="vl-ms">${r.ms === null ? "·" : `${r.ms}<i class="lg-w${logW(r.ms)}"></i>`}</td></tr>`).join("")}</tbody></table>
  <figcaption class="in-foot">${esc("Software test passkey · Airwallex sandbox")} ${recLink(WORKFLOW_RECORD, "record", `walk ${f.run}`)}</figcaption>
</figure>`;
}

/** A stop on the money path: what stopped, and the record that shows it. */
export interface PathStop { what: string; code: string; rec: string; href?: string; external?: boolean }
/** The money path's gates; a gate's stops hang under it in red. */
export interface Gate { key: string; title: string; text: string; stops: PathStop[] }

export const MONEY_PATH_LABEL = "The money path";
export const MONEY_PATH_HEAD = "Six gates between an agent and the bank.";

/** Where the attacks on the payment path are recorded, each with the layer that stopped it (npm run zero-trust). */
export const ZERO_TRUST_REPORT = "docs/zero-trust/report.json";
interface ZtReport { attacks?: { stopped_by?: { layer?: string; name?: string } }[]; attacks_where_money_moved?: number }
const readZt = (): ZtReport | null => { try { return JSON.parse(readFileSync(new URL(`../../${ZERO_TRUST_REPORT}`, import.meta.url), "utf8")) as ZtReport; } catch { return null; } };
/** The attacks each layer stopped, as the report counts them: { L2: { n: 16, name: "Purser's own checks" }, … }. */
export function attacksByLayer(r: ZtReport | null = readZt()): Record<string, { n: number; name: string }> {
  const out: Record<string, { n: number; name: string }> = {};
  if (!r?.attacks || r.attacks_where_money_moved !== 0) return out;
  for (const a of r.attacks) { const l = a.stopped_by?.layer, name = a.stopped_by?.name; if (!l || !name) continue; (out[l] ??= { n: 0, name }).n++; }
  return out;
}

/**
 * The six gates, as the code runs them, and the stops each recorded: the attacks on the payment path by the layer that
 * stopped them (the zero-trust report), the walk's hold (code's cash floor) and its one-cent refusal, and Alta's on-chain
 * refusal (passed in from ./home.ts proofRows, with its record).
 */
export function moneyPathGates(f: WalkFacts | null, partner: { alta?: PathStop | null } = {}, layers: Record<string, { n: number; name: string }> = attacksByLayer()): Gate[] {
  // Each count says whose it is (the zero-trust harness's attacks); L4's control is said as it works, a second person.
  const name = (l: string) => (l === "L4" ? "a second person's passkey" : layers[l]!.name);
  const zt = (l: string): PathStop[] => (layers[l] ? [{ what: `${layers[l].n} zero-trust attacks stopped`, code: `${l} · ${name(l)}`, rec: ZERO_TRUST_REPORT }] : []);
  return [
    { key: "propose", title: "Propose", text: "Claude reads the invoice", stops: [] },
    { key: "policy", title: "Policy", text: "Code holds the limit", stops: [...zt("L2"), ...(f?.hold ? [{ what: "Below the cash floor", code: f.hold, rec: WORKFLOW_RECORD }] : [])] },
    { key: "passkey", title: "Passkey", text: "The CFO signs terms_sha256", stops: [...zt("L3"), ...zt("L4")] },
    { key: "guard", title: "Guard", text: "Every term re-checked", stops: f ? [{ what: `+${f.sentAmount.split(" ")[0]} 0.01 after signing`, code: `${f.sent.slice(0, 6)} ≠ ${f.terms.slice(0, 6)}`, rec: WORKFLOW_RECORD }] : [] },
    { key: "rail", title: "Rail", text: "One request id per bill", stops: [...zt("L5"), ...(partner.alta ? [partner.alta] : [])] },
    { key: "proof", title: "Proof", text: "Anyone can re-run it", stops: zt("L6") },
  ];
}

export function moneyPathHtml(gates: Gate[]): string {
  const stop = (s: PathStop) => {
    const href = s.href ?? REPO_BLOB + s.rec, ext = s.href ? !!s.external : true;
    return `<li class="mp-stop" data-rec="${esc(s.rec)}"><a href="${esc(href)}"${ext ? ' target="_blank" rel="noopener"' : ""} title="${esc(s.rec)}"><span class="mp-x">${icon("ban", 14)}</span><span><b>${esc(s.what)}</b><code>${esc(s.code)}</code></span>${ext ? `<span class="vh">${esc(` ${opens(s.rec)}`)}</span>` : ""}</a></li>`;
  };
  return `<section class="mp" id="money-path" aria-labelledby="h-mp"><div class="wrap">
  <p class="mp-n">${esc(MONEY_PATH_LABEL)}</p>
  <h2 class="st-h" id="h-mp">${esc(MONEY_PATH_HEAD)}</h2>
  <div class="mp-tree"><span class="mp-scale" aria-hidden="true"></span><span class="mp-pkt" aria-hidden="true"></span>
  <ol class="mp-rail">${gates.map((g, i) => `<li class="mp-g mp-${g.key}"><span class="mp-node" aria-hidden="true"></span><span class="mp-k">${String(i + 1).padStart(2, "0")} · ${esc(g.title)}</span><span class="mp-t">${esc(g.text)}</span>${g.stops.length ? `<ul class="mp-stops">${g.stops.map(stop).join("")}</ul>` : ""}</li>`).join("")}</ol>
  </div>
</div></section>`;
}

const LOG_STEPS = 20;
export const INSTRUMENT_CSS = `
/* The instrument (./instrument.ts): a HUD frame with corner ticks, mono readouts, the torus, the log. */
.e-inst { position: relative; margin: 0; padding: 14px; min-width: 0; border: 1px solid var(--hud-line); border-radius: 6px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--surface) 70%, transparent), color-mix(in srgb, var(--bg) 78%, transparent)); box-shadow: 0 60px 120px -60px var(--glow); }
.e-inst::before { content: ""; position: absolute; inset: -1px; pointer-events: none; border-radius: 6px; background: var(--hud-corners); }
.in-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.in-tag { flex: none; padding: 3px 8px; border-radius: 3px; font: 500 10px/1.3 var(--mono); letter-spacing: .12em; text-transform: uppercase; white-space: nowrap; }
p.in-k { margin: 0; display: inline-flex; align-items: center; gap: 8px; font: 500 11px/1.3 var(--mono); letter-spacing: .16em; text-transform: uppercase; color: var(--accent); }
.in-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent); }
dl.in-read { margin: 12px 0 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border-top: 1px solid var(--hud-line); }
dl.in-read div { padding: 8px 10px 8px 0; border-bottom: 1px solid var(--hud-line); min-width: 0; }
dl.in-read div:nth-child(2n) { padding-left: 12px; border-left: 1px solid var(--hud-line); }
dl.in-read dt { font: 500 10px/1.3 var(--mono); letter-spacing: .14em; text-transform: uppercase; color: var(--faint); }
dl.in-read dd { margin: 3px 0 0; font: 400 13px/1.3 var(--mono); color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.in-stage { position: relative; height: clamp(260px, 25vw, 300px); margin: 4px -6px 0; }
canvas.h-torus { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.in-side { position: absolute; display: grid; gap: 6px; padding: 8px 0; font: 400 10.5px/1.3 var(--mono); color: var(--faint); }
.in-sk { letter-spacing: .12em; text-transform: uppercase; }
.in-a { left: 6px; top: 4px; } .in-b { right: 6px; top: 8px; max-width: 12em; text-align: right; }
.in-b code { font: inherit; color: var(--muted); }
ul.in-bars { list-style: none; margin: 0; padding: 0; display: flex; align-items: flex-end; gap: 7px; height: 48px; }
ul.in-bars li { display: grid; justify-items: center; align-content: end; gap: 4px; height: 100%; }
ul.in-bars i { display: block; width: 6px; border-radius: 1px; background: linear-gradient(180deg, var(--ice), var(--elec)); }
ul.in-bars span { font-size: 9.5px; letter-spacing: .06em; text-transform: uppercase; }
${Array.from({ length: LOG_STEPS }, (_, i) => `.lg-h${i + 1} { height: ${Math.round(((i + 1) / LOG_STEPS) * 34)}px; }`).join(" ")}
table.vlog { width: 100%; margin: 6px 0 0; border-collapse: collapse; font: 400 11.5px/1.35 var(--mono); font-variant-numeric: tabular-nums; table-layout: fixed; }
table.vlog th, table.vlog td { padding: 6px 6px 6px 0; border-top: 1px solid var(--hud-line); text-align: left; font-weight: 400; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
table.vlog thead th { font-size: 10px; letter-spacing: .14em; text-transform: uppercase; color: var(--faint); border-top: 0; }
table.vlog thead th:nth-child(1) { width: 3.4em; } table.vlog thead th:nth-child(2) { width: 5.6em; } table.vlog thead th:nth-child(4) { width: 7.8em; } table.vlog thead th:nth-child(5) { width: 6.4em; text-align: right; }
table.vlog td:first-child { color: var(--faint); } table.vlog tbody th { color: var(--text); } td.vl-c { color: var(--muted); }
td.vl-ms { text-align: right; color: var(--muted); } td.vl-ms i { display: inline-block; height: 4px; margin-left: 6px; vertical-align: middle; border-radius: 1px; background: color-mix(in srgb, var(--accent) 60%, transparent); }
${Array.from({ length: LOG_STEPS }, (_, i) => `.lg-w${i + 1} { width: ${Math.round(((i + 1) / LOG_STEPS) * 18)}px; }`).join(" ")}
.vl-r { display: inline-block; padding: 1px 6px; border: 1px solid; border-radius: 3px; font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; }
.vl-pass .vl-r { color: var(--sky); border-color: color-mix(in srgb, var(--sky) 40%, transparent); }
.vl-held .vl-r { color: var(--peri); border-color: color-mix(in srgb, var(--peri) 45%, transparent); }
.vl-signed .vl-r { color: var(--ice); border-color: color-mix(in srgb, var(--ice) 45%, transparent); }
.vl-paid .vl-r { color: var(--elec); border-color: color-mix(in srgb, var(--elec) 50%, transparent); }
.vl-refused .vl-r { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 50%, transparent); background: color-mix(in srgb, var(--bad) 10%, transparent); }
.vl-refused th, .vl-refused td.vl-c { color: var(--bad); }
.in-foot { margin: 6px 0 0; display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; font-size: 11.5px; color: var(--faint); }
a.in-rec { display: inline-flex; align-items: center; gap: 4px; min-height: 44px; color: var(--accent); text-decoration: none; }
a.in-rec:hover { text-decoration: underline; }
@media (max-width: 520px) { dl.in-read dd { font-size: 12px; } table.vlog { font-size: 10.5px; } table.vlog thead th:nth-child(1), table.vlog td:first-child { display: none; } .in-b { display: none; } }
@media (prefers-reduced-motion: no-preference) {
  .in-dot { animation: in-blink 2.4s ease-in-out infinite; }
  table.vlog tbody tr { animation: vl-in .5s cubic-bezier(.2, .7, .2, 1) both; }
${Array.from({ length: 6 }, (_, i) => `  table.vlog tbody tr:nth-child(${i + 1}) { animation-delay: ${(0.35 + i * 0.12).toFixed(2)}s; }`).join("\n")}
}
@keyframes in-blink { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
@keyframes vl-in { from { opacity: 0; transform: translateX(-6px); } to { opacity: 1; transform: none; } }

/* The money path: six gates on a rail with a tick scale; a packet runs along it; the stops hang under in red. */
main.ent section.mp { position: relative; padding: clamp(72px, 10vw, 128px) 0 clamp(56px, 8vw, 96px); }
.mp-n { margin: 0 0 18px; display: flex; align-items: center; gap: 12px; font: 500 12px/1 var(--mono); letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
.mp-n::before { content: ""; width: 28px; height: 1px; background: color-mix(in srgb, var(--accent) 60%, transparent); }
.mp-tree { position: relative; margin-top: 48px; }
ol.mp-rail { position: relative; list-style: none; margin: 0; padding: 0; display: grid; gap: 0; }
.mp-g { position: relative; min-width: 0; }
.mp-node { display: block; width: 13px; height: 13px; border-radius: 50%; border: 1px solid var(--ice); background: var(--bg); box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 12%, transparent); }
.mp-k { display: block; font: 500 11px/1.3 var(--mono); letter-spacing: .14em; text-transform: uppercase; color: var(--accent); }
.mp-t { display: block; margin-top: 6px; font-size: 14.5px; font-weight: 300; line-height: 1.4; color: var(--text); }
ul.mp-stops { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.mp-stop a { position: relative; display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 8px; align-items: center; min-height: 44px; color: inherit; text-decoration: none; }
.mp-stop a:hover b { text-decoration: underline; text-underline-offset: 3px; }
.mp-x { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; color: var(--bad); border: 1px dashed color-mix(in srgb, var(--bad) 70%, transparent); background: var(--bg); }
.mp-stop b { display: block; font-size: 13px; font-weight: 400; color: color-mix(in srgb, var(--bad) 80%, var(--text)); }
.mp-stop code { font: 10.5px/1.3 var(--mono); letter-spacing: .04em; color: var(--faint); }
/* A phone: the rail runs down the left; each gate's stops branch to the right of it. */
ol.mp-rail::before { content: ""; position: absolute; left: 6px; top: 6px; bottom: 6px; width: 1px; background: linear-gradient(180deg, var(--ice), color-mix(in srgb, var(--accent) 30%, transparent)); }
.mp-g { display: grid; grid-template-columns: 13px minmax(0, 1fr); column-gap: 16px; padding-bottom: 26px; }
.mp-g .mp-node { grid-row: 1 / span 3; margin-top: 2px; }
ul.mp-stops { margin-top: 8px; padding-left: 14px; border-left: 1px dashed color-mix(in srgb, var(--bad) 55%, transparent); }
.mp-scale, .mp-pkt { display: none; }
@media (min-width: 900px) {
  ol.mp-rail { grid-template-columns: repeat(6, minmax(0, 1fr)); padding-top: 30px; }
  ol.mp-rail::before { left: 6px; right: 0; top: 36px; bottom: auto; width: auto; height: 1px; background: linear-gradient(90deg, var(--ice), color-mix(in srgb, var(--accent) 40%, transparent) 85%, transparent); }
  .mp-g { display: block; padding: 0 18px 0 0; }
  .mp-g .mp-node { margin: 0 0 18px; }
  ul.mp-stops { position: relative; margin-top: 30px; padding: 22px 0 0; border-left: 0; }
  ul.mp-stops::before { content: ""; position: absolute; left: 6px; top: -110px; height: 128px; width: 1px; background: repeating-linear-gradient(180deg, color-mix(in srgb, var(--bad) 70%, transparent) 0 4px, transparent 4px 8px); }
  .mp-stop a::before { content: ""; position: absolute; left: 6px; top: 50%; width: 0; }
  .mp-scale { display: block; position: absolute; left: 0; right: 0; top: 0; height: 14px; opacity: .6;
    background: repeating-linear-gradient(90deg, color-mix(in srgb, var(--accent) 55%, transparent) 0 1px, transparent 1px 12px) bottom / 100% 6px no-repeat,
      repeating-linear-gradient(90deg, color-mix(in srgb, var(--accent) 75%, transparent) 0 1px, transparent 1px 120px) bottom / 100% 14px no-repeat; }
  .mp-pkt { display: block; position: absolute; left: 0; top: 33px; width: 7px; height: 7px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 30%, transparent), 0 0 14px 2px var(--accent); opacity: 0; }
}
@media (prefers-reduced-motion: no-preference) {
  .mp-pkt { animation: mp-run 7s cubic-bezier(.45, 0, .2, 1) infinite; }
${Array.from({ length: 6 }, (_, i) => `  .mp-g:nth-child(${i + 1}) .mp-node { animation: mp-lit 7s ease-in-out ${(i * 0.95).toFixed(2)}s infinite; }`).join("\n")}
}
@keyframes mp-run { 0% { transform: translateX(0); opacity: 0; } 6% { opacity: 1; } 88% { opacity: 1; } 100% { transform: translateX(min(1060px, calc(100vw - 80px))); opacity: 0; } }
@keyframes mp-lit { 0%, 18%, 100% { box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 12%, transparent); background: var(--bg); } 6% { box-shadow: 0 0 0 6px color-mix(in srgb, var(--accent) 30%, transparent), 0 0 18px var(--accent); background: var(--ice); } }
`;

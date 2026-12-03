// /proof, the owner's "the proof is what we need" (13 Nov): what ran live, when, and how to check each one yourself.
// Three blocks, every value read from the run list /runs keeps (src/redesign/runs.ts liveRuns, isLive):
//   1. The proof chain, drawn in inline SVG: signed terms → Face ID or passkey → the rail → the books.
//   2. One row per live run, grouped by partner: its day, a chip that says live (and what was simulated in it), its key
//      id or transaction, and how to verify it: the explorer for an Alta transaction, the run's own record otherwise,
//      and the offline command where one exists.
//   3. The receipt anyone can check offline: `npm run verify-approval` (package.json), the owner's real passkey approval.
// No figure is typed here; no "n of n" fraction is shown.

import { readdirSync, readFileSync } from "node:fs";
import { REPO_BLOB } from "./metalStory.js";
import { isLive, liveRuns, partnerNamesOf, type RunId, type RunRow } from "./runs.js";
import { esc, icon } from "./ui.js";
import { PROOF_SAMPLES, proofSamplePath } from "../proof/bundle.js";
import { VISA_TAP_ID } from "./visaOverview.js";

const ROOT = new URL("../../", import.meta.url);
const pkgScripts = (JSON.parse(readFileSync(new URL("package.json", ROOT), "utf8")) as { scripts: Record<string, string> }).scripts;

/** A link the run list writes relative to docs/runs/README.md, opened at the repository's address. */
const siteHref = (href: string) => (href.startsWith("../../") ? `${REPO_BLOB}${href.slice("../../".length)}` : href);
const dayOf = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(iso));

// ── 1. The proof chain ──────────────────────────────────────────────────────────────────────────────────────────────
export interface ChainStep { icon: string; title: string; text: string }
export const PROOF_CHAIN: readonly ChainStep[] = [
  { icon: "file-check", title: "Signed terms", text: "Amount, payee and account, hashed with SHA-256." },
  { icon: "scan-face", title: "Face ID or passkey", text: "Above a limit the CFO signs that hash; one changed cent fails." },
  { icon: "landmark", title: "The rail", text: "Airwallex, Alta and Visa via Airi apply their own controls." },
  { icon: "database", title: "The books", text: "Booked to the ledger; every step in a hash-chained log." },
];

/** The chain: four steps with an arrow between each, across on a wide screen and down on a phone (CSS only). */
export function proofChainHtml(steps: readonly ChainStep[] = PROOF_CHAIN): string {
  const arrow = `<svg class="pc-arr" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`;
  return `<ol class="pchain" aria-label="${esc("The proof chain")}">${steps.map((s, i) => `<li><span class="pc-ic">${icon(s.icon, 20)}</span><b>${esc(s.title)}</b><small>${esc(s.text)}</small>${i < steps.length - 1 ? arrow : ""}</li>`).join("")}</ol>`;
}

// ── 2. The live runs, by partner ────────────────────────────────────────────────────────────────────────────────────
export type ProofGroup = "The main run" | "Airwallex" | "Visa via Airwallex's Airi" | "Alta" | "The books";
export const PROOF_GROUPS: readonly ProofGroup[] = ["The main run", "Airwallex", "Visa via Airwallex's Airi", "Alta", "The books"];

/** Which group a run belongs to: one group each, by what it shows first. */
export function groupOf(r: RunRow): ProofGroup {
  const words = `${r.name ?? ""} ${r.title} ${r.rails}`;
  if (r.kind === "both") return "The main run";
  if (r.partners?.includes("Visa") || /\bAiri\b|Visa/.test(words)) return "Visa via Airwallex's Airi";
  if (/Moneybird|T:0/.test(words)) return "The books";
  if (r.kind === "testnet" || (r.partners?.length === 1 && r.partners[0] === "Alta")) return "Alta";
  return "Airwallex";
}

/** The chip: live on what, and what in it was simulated, in the run's own words. */
export function chipOf(r: RunRow): { live: string; simulated: string | null } {
  const live = r.kind === "testnet" ? "Live · testnet" : r.kind === "both" ? "Live · sandbox and testnet" : "Live · sandbox";
  const text = `${r.line ?? ""} ${r.what} ${r.checks} ${r.money}`;
  const simulated = /settlement simulated|simulated settlement/i.test(text) ? "settlement simulated" : /simulat|stand-in/i.test(text) ? "partly simulated" : null;
  return { live, simulated };
}

/** The one id that proves the run: a transaction with its explorer link first, then the run's first id. */
export const keyIdOf = (r: RunRow): RunId | null => r.ids.find((i) => i.href) ?? r.ids[0] ?? null;

/** The offline commands, where the repository has one for that run (package.json names them; none is typed if absent). */
// Only verify-approval: it runs from a fresh clone with no keys (README); `npm run verify` needs the run's own ledger.
const COMMANDS: Record<string, string> = { "awx-1": "verify-approval" };
export const commandOf = (r: RunRow): string | null => {
  const name = COMMANDS[r.key];
  return name && pkgScripts[name] ? `npm run ${name}` : null;
};

/** The run's record: its log when it has one, else its first file. */
export function recordOf(r: RunRow): { label: string; href: string } | null {
  const log = r.files.find((f) => /\.md(#|$)/.test(f.href)) ?? r.files[0];
  return log ? { label: "Run record", href: siteHref(log.href) } : null;
}

/** How to verify it yourself: the explorer for a transaction, else the run's record. */
export function verifyOf(r: RunRow): { label: string; href: string } | null {
  const id = keyIdOf(r);
  if (id?.href && /explorer|testnet\.metalntwx/.test(id.href)) return { label: "Explorer", href: id.href };
  return recordOf(r);
}

export const PROOF_RUNS_ID = "live-runs";
const NOT_ON_PROOF = new Set(["tap-1"]);

/** How many rows /proof lists: the strip's run count is this number (the orchestrator, 13 Nov: a judge who counts the rows gets the strip's figure). */
export const proofRunCount = (groups = proofRuns()) => groups.reduce((n, g) => n + g.runs.length, 0);

/** The live runs told elsewhere: the TAP run, on /visa only; one link under the list says where. */
export const elsewhereRuns = (rows: RunRow[] = liveRuns()) => rows.filter((r) => isLive(r) && NOT_ON_PROOF.has(r.key));
export const TAP_LINK = "Visa TAP run → /visa";

/** The live runs, newest first inside each group, groups in a fixed order. */
export function proofRuns(rows: RunRow[] = liveRuns()): { group: ProofGroup; runs: RunRow[] }[] {
  // The TAP run of 2 Nov is told on /visa only, in its own fold (Max, 5 Nov; jury panel, 12 Nov).
  const live = rows.filter((r) => isLive(r) && !NOT_ON_PROOF.has(r.key));
  return PROOF_GROUPS.map((group) => ({ group, runs: live.filter((r) => groupOf(r) === group).sort((a, b) => b.iso.localeCompare(a.iso)) })).filter((g) => g.runs.length);
}

// ── 2a. The strip: one tile per partner (Max, 14 Nov: "more visuals and polish") ───────────────────────────────────
export interface PartnerTile { name: string; runs: number; latest: RunRow; badge: string; href: string; /** The runs the tile counts. */ rows: RunRow[] }
/** The partners the strip shows, each with the runs it took part in: the run's own partner chips (src/redesign/runs.ts),
 *  Moneybird by its name in the run's words (it has no chip). Visa is Visa via Airwallex's Airi on this page. */
// The review of 14 Nov: the badge is the partner's own rail (a sandbox, or Alta's testnet), never the run's mix; each tile
// opens its partner's own group of the timeline.
const STRIP: readonly { name: string; label?: string; rail: "sandbox" | "testnet"; group: ProofGroup; has: (r: RunRow) => boolean }[] = [
  { name: "Airwallex", rail: "sandbox", group: "Airwallex", has: (r) => partnerNamesOf(r).includes("Airwallex") },
  { name: "Visa", label: "Visa via Airi", rail: "sandbox", group: "Visa via Airwallex's Airi", has: (r) => partnerNamesOf(r).includes("Visa") },
  { name: "Alta", rail: "testnet", group: "Alta", has: (r) => partnerNamesOf(r).includes("Alta") },
  { name: "T:0", rail: "sandbox", group: "The books", has: (r) => partnerNamesOf(r).includes("T:0") },
  { name: "Moneybird", rail: "sandbox", group: "The books", has: (r) => /Moneybird/.test(`${r.name ?? ""} ${r.title} ${r.rails}`) },
];
/** A group's anchor in the timeline. */
export const groupId = (g: ProofGroup) => `pg-${g.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
/** Per partner: the runs listed in its own group of the timeline below (judge scan, 14 Nov: one source, so a tile's
 *  count is the count its group's "Show all" opens), the latest one, and what kind of live it was. The books' group
 *  holds T:0's and Moneybird's runs, each tile counting its own. A partner with no live run gets no tile. */
export function partnerTiles(groups = proofRuns()): PartnerTile[] {
  return STRIP.map((p) => {
    const mine = (groups.find((g) => g.group === p.group)?.runs ?? []).filter(p.has).sort((a, b) => b.iso.localeCompare(a.iso));
    return mine.length ? { name: p.label ?? p.name, runs: mine.length, latest: mine[0]!, badge: `Live · ${p.rail}`, href: `#${groupId(p.group)}`, rows: mine } : null;
  }).filter((t): t is PartnerTile => !!t);
}
/** The strip, with one line saying how it counts: `runs`, the site's one live-run count (src/redesign/runs.ts). */
/** The records a set of runs names (each row's files, as repository paths): what a count of those runs is read from. */
export const recordsOf = (rows: readonly RunRow[]) => [...new Set(rows.flatMap((r) => r.files.map((f) => siteHref(f.href)).filter((h) => h.startsWith(REPO_BLOB)).map((h) => h.slice(REPO_BLOB.length))))].join(" ");

export function partnerStripHtml(tiles = partnerTiles(), runs?: number, listed = proofRuns().reduce((n, g) => n + g.runs.length, 0)): string {
  if (!tiles.length) return "";
  // One source (judge scan, 14 Nov): the tiles and the timeline count the same rows; the TAP run is told on /visa only.
  // Jury scan, 14 Nov: the tiles add up to fewer than the list when it holds a run of no partner's own (the main run).
  const byPartner = tiles.reduce((n, t) => n + t.runs, 0), other = listed - byPartner;
  // Live measurement, 15 Nov: one plain line ("25 live runs: 23 by partner in the tiles, the main run, and 1 on /visa").
  const parts = [`${byPartner} by partner in the tiles`, ...(other > 0 ? [other === 1 ? "the main run" : `${other} more`] : []), ...(runs !== undefined && runs > listed ? [`${runs - listed} on /visa`] : [])];
  const note = runs === undefined ? "" : `${runs} live runs: ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]}.`;
  // The note counts every run on /runs (liveRuns), the tiles their partner's runs: each names the runs' records (data-rec).
  return `${note ? `<p class="ptnote" data-rec="${esc(recordsOf(liveRuns().filter(isLive)))}">${esc(note)}</p>` : ""}<ul class="ptiles" aria-label="${esc("Live runs by partner")}">${tiles.map((t) => `<li data-rec="${esc(recordsOf(t.rows))}"><a href="${esc(t.href)}"><span class="pt-n">${esc(t.name)}</span><b class="pt-c">${t.runs}</b><small>${esc(`live ${t.runs === 1 ? "run" : "runs"} · latest ${dayOf(t.latest.iso)}`)}</small><span class="chip live">${esc(t.badge)}</span></a></li>`).join("")}</ul>`;
}

/** A long id, short in sight: its start and end; the whole id on hover and in the copy button. */
export const shortId = (v: string) => (v.length > 18 ? `${v.slice(0, 8)}…${v.slice(-6)}` : v);
const copyBtn = (v: string, label: string) => `<button type="button" class="cp" data-copy="${esc(v)}" aria-label="${esc(`Copy ${label} ${shortId(v)}`)}" hidden>${icon("copy", 14)}</button>`;
/** The first rows of a group in sight; the rest behind "Show all" (Max, 14 Nov). */
export const PROOF_RUNS_SHOWN = 3;

const ext = (href: string) => /^https?:/.test(href);
const a = (href: string, label: string) => `<a href="${esc(href)}"${ext(href) ? ' target="_blank" rel="noopener"' : ""}>${esc(label)}${ext(href) ? " ↗" : ""}</a>`;

export function proofRunsHtml(groups = proofRuns()): string {
  if (!groups.length) return "";
  const row = (r: RunRow) => {
    const chip = chipOf(r), id = keyIdOf(r), v = verifyOf(r), recLink = recordOf(r), cmd = commandOf(r);
    const rec = r.files.map((f) => siteHref(f.href).replace(REPO_BLOB, "")).join(" ");
    return `<li id="run-${esc(r.key)}" data-rec="${esc(rec)}"><span class="pr-d">${esc(dayOf(r.iso))}</span><span class="pr-n">${esc(r.name ?? r.title)}</span>`
      + `<span class="pr-c"><span class="chip live">${esc(chip.live)}</span>${chip.simulated ? `<span class="chip sim">${esc(chip.simulated)}</span>` : ""}</span>`
      + `<span class="pr-id">${id ? `<span class="k">${esc(id.label.replace(/ · 0x[0-9a-fA-F]+…[0-9a-fA-F]+$/, "").replace(/ \([A-Z_]+\)$/, ""))}</span> ${id.href ? `<a class="mono" href="${esc(id.href)}" title="${esc(id.value)}" target="_blank" rel="noopener">${esc(shortId(id.value))}&nbsp;↗</a>` : `<code title="${esc(id.value)}">${esc(shortId(id.value))}</code>`}${copyBtn(id.value, id.label.replace(/ · 0x[0-9a-fA-F]+…[0-9a-fA-F]+$/, "").replace(/ \([A-Z_]+\)$/, "").toLowerCase())}` : ""}</span>`
      + `<span class="pr-v">${v ? a(v.href, v.label) : ""}${v && recLink && recLink.href !== v.href ? ` ${a(recLink.href, "Record")}` : ""}${cmd ? ` <code class="cmd">${esc(cmd)}</code>` : ""}</span></li>`;
  };
  return `<section class="pruns" id="${PROOF_RUNS_ID}" data-rec="docs/runs" aria-labelledby="h-pruns"><h2 id="h-pruns">${icon("calendar-range", 19)} ${esc("What ran live, by partner")}</h2>
<p class="pr-note">${esc("Test money throughout. Each run: the id to look up, how to check it. Rehearsals, control tests and partial runs: /runs.")}</p>
${groups.map((g) => `<h3 id="${groupId(g.group)}">${esc(g.group)}</h3><ul class="prl">${g.runs.slice(0, PROOF_RUNS_SHOWN).map(row).join("")}</ul>${g.runs.length > PROOF_RUNS_SHOWN ? `<details class="prall"><summary>${esc(`Show all ${g.runs.length}`)}</summary><ul class="prl">${g.runs.slice(PROOF_RUNS_SHOWN).map(row).join("")}</ul></details>` : ""}`).join("\n")}${elsewhereRuns().length ? `\n<p class="pr-more"><a href="visa#${VISA_TAP_ID}">${esc(TAP_LINK)}</a></p>` : ""}</section>`;
}

// ── 3. The receipt you check offline ───────────────────────────────────────────────────────────────────────────────
export const VERIFY_COMMAND = "npm run verify-approval";
/** The receipt the command checks, as package.json names it. */
export const RECEIPT = /\s(docs\/\S+\.json)$/.exec(pkgScripts["verify-approval"] ?? "")?.[1] ?? "";
export function verifyCalloutHtml(): string {
  if (!pkgScripts["verify-approval"]) return "";
  return `<section class="pverify" aria-labelledby="h-pverify">${icon("shield-check", 22)}<div><h2 id="h-pverify">${esc("Check a real approval yourself, offline")}</h2>
<p data-rec="${esc(RECEIPT)}">${esc("The owner's own passkey approval of 7 Nov, published on 12 Nov: the passkey signed exactly those terms. Change one cent and it says NOT VALID. No network, no keys.")}</p>
<p class="cmdl"><code>${esc(VERIFY_COMMAND)}</code> ${a(`${REPO_BLOB}README.md#verify-it-yourself-in-3-commands`, "How to run it")}</p>
<p class="vbundle"><a href="verify">${esc("Verify a /try payment yourself")}</a>${esc(": drop its proof file and your browser checks the signature, with no server call. No file yet? ")}<a href="${proofSamplePath("paid").slice(1)}" download="${PROOF_SAMPLES.paid}">${esc("A paid sample")}</a>${esc(" · ")}<a href="${proofSamplePath("refused").slice(1)}" download="${PROOF_SAMPLES.refused}">${esc("the refused sample")}</a></p>${verifiedLiveHtml()}</div></section>`;
}

/**
 * The newest verification report (npm run verify-all writes docs/evidence/verification-<day>.json, one per day it ran),
 * by the date in its name: what /proof's verify-all tile and the README's proof strip show. Null when there is none.
 */
export function latestVerificationReport(): string | null {
  let names: string[];
  try { names = readdirSync(new URL("docs/evidence/", ROOT)); } catch { return null; }
  const NAME = /^verification-(\d{4})-(\d{2})-(\d{2})\.json$/;
  const last = names.filter((f) => NAME.test(f)).sort().at(-1);
  if (!last) return null;
  // Rebuilt from the date's digits, so only digits from the listing reach a page (as src/airwallex/soakRecords.ts does).
  const [y, m, d] = NAME.exec(last)!.slice(1).map(Number) as [number, number, number];
  return `docs/evidence/verification-${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}.json`;
}
/**
 * The newest verification report's counts, its file (without .json) and its day ("20 Nov", from the file's name). Jury
 * pass, 20 Nov: /proof's line read the 15 Nov report (189 checks) while the wall's tile read the newest (262).
 */
export function verifiedLive(file: string | null = latestVerificationReport()): { passed: number; failed: number; report: string; day: string } | null {
  const date = file ? /(\d{4})-(\d{2})-(\d{2})\.json$/.exec(file) : null;
  if (!file || !date) return null;
  try {
    const r = JSON.parse(readFileSync(new URL(file, ROOT), "utf8")) as { counts?: { passed?: unknown; failed?: unknown } };
    const passed = r.counts?.passed, failed = r.counts?.failed;
    const day = new Date(Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]))).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    return typeof passed === "number" && typeof failed === "number" ? { passed, failed, report: file.replace(/\.json$/, ""), day } : null;
  } catch { return null; }
}
/** One line by the evidence links, from the newest report; none when there is no report or a check failed. */
export function verifiedLiveHtml(v = verifiedLive()): string {
  if (!v || v.failed > 0 || !pkgScripts["verify-all"]) return "";
  return `<p class="vall" data-rec="${esc(`${v.report}.json`)}">${a(`${REPO_BLOB}${v.report}.md`, `Verified live on ${v.day}: ${v.passed.toLocaleString("en-GB")} checks passed`)}${esc(" (how to re-run: ")}<code>npm run verify-all</code>${esc(")")}</p>`;
}

/** The chain's own rules, shared with /docs' diagram (14 Nov). */
export const PROOF_CHAIN_CSS = `
/* The proof chain (the owner, 13 Nov). */
ol.pchain { list-style: none; margin: 4px 0 24px; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
ol.pchain li { position: relative; display: flex; flex-direction: column; gap: 6px; padding: 16px 16px 14px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); }
ol.pchain .pc-ic { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; background: var(--accent-soft); color: var(--accent); }
ol.pchain b { font-size: 15.5px; font-weight: 680; }
ol.pchain small { font-size: 13.5px; line-height: 1.45; color: var(--muted); }
ol.pchain .pc-arr { position: absolute; right: -16px; top: 24px; z-index: 1; color: var(--faint); background: var(--bg); border-radius: 50%; }
@media (max-width: 760px) { ol.pchain { grid-template-columns: 1fr; gap: 16px; } ol.pchain li { display: grid; grid-template-columns: auto 1fr; column-gap: 12px; row-gap: 2px; align-items: center; padding: 12px 14px; } ol.pchain .pc-ic { grid-row: 1 / span 2; width: 32px; height: 32px; } ol.pchain small { grid-column: 2; } ol.pchain .pc-arr { right: auto; left: 24px; top: auto; bottom: -19px; transform: rotate(90deg); } }
`;

export const PROOF_RUNS_CSS = `${PROOF_CHAIN_CSS}
/* The strip: one tile per partner (14 Nov). */
ul.ptiles { list-style: none; margin: 0 0 24px; padding: 0; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; }
@media (max-width: 900px) { ul.ptiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } ul.ptiles li:last-child:nth-child(odd) { grid-column: 1 / -1; } }
ul.ptiles a { display: grid; gap: 2px; align-content: start; height: 100%; padding: 14px 16px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); color: var(--text); text-decoration: none; }
ul.ptiles a:hover { border-color: var(--accent); }
ul.ptiles .pt-n { font-size: 14px; font-weight: 700; color: var(--muted); }
ul.ptiles .pt-c { font-size: 30px; font-weight: 760; letter-spacing: -.02em; line-height: 1.1; font-variant-numeric: tabular-nums; }
ul.ptiles small { font-size: 13px; color: var(--muted); }
.ptnote { margin: 0 0 8px; font-size: 13.5px; color: var(--muted); }
ul.ptiles .chip { justify-self: start; width: fit-content; max-width: 100%; margin-top: 6px; padding: 1px 8px; border-radius: 999px; font-size: 12px; font-weight: 650; line-height: 1.6; background: var(--ok-soft); color: var(--ok); }
/* The timeline: a rail with a dot per run; ids short with a copy button; the rest of a group behind "Show all". */
ul.prl li { position: relative; }
ul.prl li::before { content: ""; position: absolute; left: 7px; top: 0; bottom: 0; width: 2px; background: var(--border); }
ul.prl li::after { content: ""; position: absolute; left: 3px; top: 18px; width: 10px; height: 10px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 0 3px var(--surface); }
ul.prl li:first-child::before { top: 18px; } ul.prl li:last-child::before { bottom: auto; height: 18px; }
section.pruns .cp { flex: none; width: 32px; height: 32px; margin: -6px 0; vertical-align: middle; border: 0; background: transparent; color: var(--muted); cursor: pointer; border-radius: 8px; display: inline-grid; place-items: center; }
section.pruns .cp:hover { color: var(--text); } section.pruns .cp.ok { color: var(--ok); } section.pruns .cp[hidden] { display: none; }
@media (max-width: 520px) { section.pruns .cp { width: 44px; height: 44px; margin: 0 -6px; } }
details.prall { margin: 6px 0 0; } details.prall > summary { cursor: pointer; list-style: none; display: inline-flex; align-items: center; min-height: 44px; font-size: 14px; font-weight: 650; color: var(--accent); }
details.prall > summary::-webkit-details-marker { display: none; } details.prall > summary::after { content: "▾"; margin-left: 6px; } details.prall[open] > summary::after { content: "▴"; }
details.prall > ul.prl { margin-top: 4px; }
/* The receipt anyone can check offline. */
section.pverify { display: flex; gap: 14px; align-items: flex-start; margin: 0 0 28px; padding: 16px 18px; border: 1px solid var(--accent); border-radius: 14px; background: var(--accent-soft); }
section.pverify > svg { flex: none; color: var(--accent); margin-top: 2px; }
section.pverify h2 { margin: 0 0 4px; font-size: 16.5px; font-weight: 700; }
section.pverify p { margin: 0; font-size: 14.5px; line-height: 1.5; color: var(--text); }
section.pverify .cmdl { margin-top: 8px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; }
section.pverify code { font: 600 14px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; padding: 4px 10px; border-radius: 8px; background: var(--surface); border: 1px solid var(--border); }
section.pverify a { color: var(--accent); font-weight: 650; text-decoration: none; display: inline-flex; align-items: center; min-height: 44px; }
/* What ran live, by partner. */
section.pruns { margin: 0 0 28px; }
section.pruns h2 { display: flex; align-items: center; gap: 8px; margin: 0 0 4px; font-size: 20px; font-weight: 720; letter-spacing: -.01em; }
section.pruns h2 svg { color: var(--muted); }
.pr-note { margin: 0 0 12px; font-size: 13.5px; color: var(--muted); }
.pr-more { margin: 10px 0 0; font-size: 14px; } .pr-more a { color: var(--accent); font-weight: 650; text-decoration: none; display: inline-flex; align-items: center; min-height: 44px; }
section.pruns h3 { margin: 18px 0 8px; font-size: 13px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: var(--faint); }
ul.prl { list-style: none; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); overflow: hidden; }
ul.prl li { display: grid; grid-template-columns: 64px minmax(0, 1fr) 200px minmax(0, 220px) 200px; column-gap: 14px; align-items: baseline; padding: 12px 16px; border-top: 1px solid var(--border); font-size: 14px; line-height: 1.45; }
ul.prl li:first-child { border-top: 0; }
.pr-d { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.pr-n { font-weight: 600; }
.pr-c { display: flex; flex-wrap: wrap; gap: 4px; }
.pr-c .chip { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; font-weight: 650; line-height: 1.6; white-space: nowrap; }
.pr-c .chip.live { background: var(--ok-soft); color: var(--ok); }
.pr-c .chip.sim { background: var(--sunken); color: var(--muted); border: 1px solid var(--border); }
.pr-id { min-width: 0; color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.pr-id .k { display: block; }
.pr-id code, .pr-id .mono { font: 500 12.5px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--text); }
.pr-id a.mono { color: var(--accent); text-decoration: none; }
.pr-v a { color: var(--accent); font-weight: 650; text-decoration: none; white-space: nowrap; display: inline-block; padding: 4px 0; }
.pr-v code.cmd { display: inline-block; margin-top: 4px; white-space: nowrap; font: 500 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; padding: 1px 6px; border-radius: 6px; background: var(--sunken); border: 1px solid var(--border); }
@media (max-width: 1000px) { ul.prl li { grid-template-columns: 64px minmax(0, 1fr); row-gap: 4px; } .pr-c, .pr-id, .pr-v { grid-column: 2; } }
@media (max-width: 520px) {
  ul.prl li { grid-template-columns: 1fr; padding: 12px 14px; }
  .pr-d, .pr-n, .pr-c, .pr-id, .pr-v { grid-column: 1; }
  .pr-id a.mono, .pr-v a { display: inline-flex; align-items: center; min-height: 44px; }
}
ul.prl li { padding-left: 32px; }
`;

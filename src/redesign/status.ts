// /status (12 Nov): a calm status page. The live part is the site's own /health (worker/src/core.ts, the relay), read by
// the visitor's browser with one small script and said in plain words: the site is up, whether a live run is going on
// ("no live run in progress" is the normal quiet state, not an error), the runner's last sync, the alarm codes.
//
// The page can never show a false "all good": its HTML is neutral ("not read yet"), and only an answer in /health's own
// shape, with a status that fits it, turns a line positive. A failed request, an answer that is no JSON or any other
// shape says "The status could not be read just now" and nothing else; the link to /health is in the HTML, so a
// reader without JavaScript has it too. Text only is written from the answer, and nothing beyond what /health publishes.
//
// Below it, static: the five newest live runs of /runs' own list (src/redesign/runs.ts), each linked to its record.
//
// "offline": the copy `npm run judge` serves. That server has no /health and no runner, so its copy says so, carries no
// script and links to the hosted page instead of an address that would not answer.

import { RUNNER_DOWN_AFTER_MS, RUNNER_RETIRED_DAY } from "../ops/publicHealth.js";
import { CHECKS_END, CHECKS_START } from "../ops/syntheticChecks.js";
import { SITE_URL } from "../ui/meta.js";
import { REPO_BLOB } from "./metalStory.js";
import { labelPill, outLink, productPage, repoHref, siteLink } from "./productPage.js";
import { KIT_CSS, headHtml, heroHtml } from "./siteKit.js";
import { RUNS_TITLE, RUNS_URL, liveRuns, partnerNamesOf, recordPaths, type RunRow } from "./runs.js";
import { esc, icon } from "./ui.js";

export type StatusMode = "hosted" | "offline";
/** How many runs the page lists. */
export const STATUS_RUNS = 5;

export interface LatestRun { key: string; iso: string; day: string; title: string; short: string; href: string }

/** A run's record in the repository: its run log when /runs names one, else its first file; always a GitHub address. */
export function recordHref(r: RunRow): string {
  const f = r.files.find((x) => x.label === "run log") ?? r.files[0];
  if (!f) throw new Error(`the run ${r.key} names no record`);
  // Some rows name their log relative to docs/runs/README.md ("../../docs/runs/…"): the same file, by its address.
  const href = f.href.startsWith("../") ? repoHref(f.href.replace(/^(?:\.\.\/)+/, "")) : f.href;
  if (!href.startsWith(REPO_BLOB)) throw new Error(`the run ${r.key}'s record is not a file of the repository: ${f.href}`);
  return href;
}

/** The newest runs of /runs' list (it is sorted newest first): the day without the year, and the title up to its first colon or bracket. */
export function latestRuns(rows: RunRow[] = liveRuns().filter((r) => !r.partial), n = STATUS_RUNS): LatestRun[] {
  return rows.slice(0, n).map((r) => ({ key: r.key, iso: r.iso, day: r.date.replace(/ \d{4}$/, ""), title: r.title, short: r.title.split(/: | \(/)[0]!, href: recordHref(r) }));
}

/**
 * How the list is labelled (review, 12 Nov): one pill only when every run shares its label; otherwise each label heads
 * the runs it belongs to, so no run's label reads as if it applied to the others, and each is said once.
 */
export function runLabels(rows: { money: string }[]): { pill: string | null; groups: boolean } {
  const labels = [...new Set(rows.map((r) => r.money))];
  return labels.length === 1 ? { pill: labels[0]!, groups: false } : { pill: null, groups: true };
}

const minutes = (ms: number) => `${ms / 60_000} minute${ms === 60_000 ? "" : "s"}`;

/**
 * The page's one script. It asks for "health" (the site's own /health, relative to the page; the page's policy allows
 * no other address) and writes text only. Every state it can end in is listed here; anything that is not /health's own
 * shape ends in `unread`.
 */
export const STATUS_JS = `(function () {
  var card = document.getElementById("now");
  if (!card) return;
  var DOWN = ${JSON.stringify(minutes(RUNNER_DOWN_AFTER_MS))};
  var RETIRED = ${JSON.stringify(`Retired ${RUNNER_RETIRED_DAY}`)};
  var CODE = /^[a-z0-9_]{1,40}$/;
  function put(id, text, cls) { var e = document.getElementById(id); if (e) { e.textContent = text; e.className = cls || ""; } }
  function agents(text) { var row = document.getElementById("st-agents-row"); if (row) row.hidden = text === null; if (text !== null) put("st-agents", text); }
  function when(iso) {
    var d = typeof iso === "string" ? new Date(iso) : null;
    if (!d || isNaN(d.getTime())) return null;
    return d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }) + " UTC";
  }
  function comp(id, text, state) { var e = document.getElementById(id); if (e) { e.textContent = text; e.className = "st-chip " + state; } }
  function unread() {
    card.setAttribute("data-tone", "unread");
    comp("st-c-site", "Not read", "unknown"); comp("st-c-relay", "Not read", "unknown");
    put("st-head", "The status could not be read just now");
    put("st-site", "Not read"); put("st-runner", "Not read"); put("st-sync", "Not read"); put("st-alarms", "Not read");
    agents(null);
  }
  function show(http, b) {
    if (!b || typeof b !== "object" || !Array.isArray(b.alerts)) return unread();
    for (var i = 0; i < b.alerts.length; i++) if (typeof b.alerts[i] !== "string" || !CODE.test(b.alerts[i])) return unread();
    var n = b.alerts.length, codes = b.alerts.join(", ");
    var quiet = http === 200 && b.status === "recorded_demo" && b.runner === "off";
    var ok = http === 200 && b.status === "ok" && b.runner === "up" && n === 0;
    var alarm = http === 503 && b.status === "alert" && (b.runner === "up" || b.runner === "down" || b.runner === "unknown");
    // No runner expected (the demo runner retired, 14 Nov 2026): calm while no security alarm stands, else an alarm.
    var retired = b.runner === "retired" && ((http === 200 && b.status === "ok" && n === 0) || (http === 503 && b.status === "alert" && n > 0));
    if (!quiet && !ok && !alarm && !retired) return unread();
    var last = b.last_sync == null ? null : when(b.last_sync);
    if ((quiet || retired) && b.last_sync != null && !last) return unread();
    var before = retired && Array.isArray(b.alerts_at_last_sync) ? b.alerts_at_last_sync : [];
    for (var j = 0; j < before.length; j++) if (typeof before[j] !== "string" || !CODE.test(before[j])) return unread();
    put("st-site", "Up", "good");
    comp("st-c-site", "Up", "up");
    if (retired) {
      comp("st-c-relay", "Runner retired", "unknown");
      card.setAttribute("data-tone", n ? "alarm" : "quiet");
      put("st-head", n ? "Site up, with a security alarm in the last 24 hours" : "Site up; the demo runner is retired, its runs are recorded");
      put("st-runner", RETIRED);
      put("st-sync", last ? "Last synced " + last + " (a dated record, not live)" : "None on record");
      put("st-alarms", n ? codes : before.length ? "None now; " + before.join(", ") + " at the runner's last sync" : "None", n ? "bad" : before.length ? "" : "good");
      return agentsOf(b);
    }
    comp("st-c-relay", b.runner === "up" ? "Syncing" : b.runner === "off" ? "Off between runs" : b.runner === "down" ? "Not syncing" : "No sync on record", b.runner === "up" ? "up" : b.runner === "down" ? "down" : "unknown");
    if (quiet) {
      card.setAttribute("data-tone", "quiet");
      put("st-head", "Site up, no live run right now");
      put("st-runner", "Off between runs");
      // The runner is off: its last sync is an old record, said as one, never as if it were live (production review, 3 Dec).
      put("st-sync", last ? "Runner off; last synced " + last + " (a dated record, not live)" : "Runner off; none on record");
      put("st-alarms", n ? codes + " (at last sync)" : b.checked_at == null ? "No report on record" : "None at last sync", n ? "bad" : "");
    } else if (ok) {
      card.setAttribute("data-tone", "ok");
      put("st-head", "A live run is in progress");
      put("st-runner", "Syncing", "good");
      put("st-sync", "In the last " + DOWN);
      put("st-alarms", "None", "good");
    } else {
      card.setAttribute("data-tone", "alarm");
      put("st-head", b.runner === "down" ? "Live run expected, but the runner stopped syncing" : b.runner === "unknown" ? "Live run declared, but the runner has not synced" : "A live run is in progress, with an alarm");
      put("st-runner", b.runner === "up" ? "Syncing" : b.runner === "down" ? "Not syncing" : "No sync on record", b.runner === "up" ? "good" : "bad");
      put("st-sync", b.runner === "up" ? "In the last " + DOWN : b.runner === "down" ? "Over " + DOWN + " ago" : "None on record");
      put("st-alarms", n ? codes : "No health report from the runner", "bad");
    }
    agentsOf(b);
  }
  function agentsOf(b) {
    var a = b.live_agents_today;
    agents(a && typeof a === "object" && typeof a.usd === "number" && typeof a.budget_usd === "number" && isFinite(a.usd) && isFinite(a.budget_usd) && a.usd >= 0 && a.budget_usd > 0 ? "$" + a.usd.toFixed(2) + " of $" + a.budget_usd.toFixed(2) : null);
  }
  try {
    fetch("health", { cache: "no-store", credentials: "omit" })
      .then(function (r) { return r.json().then(function (b) { show(r.status, b); }); })
      .catch(unread);
  } catch (e) { unread(); }
})();`;

/** The page's own few rules: the status lines (label left, value right) and the runs' days; the design system's tokens only. */
const STATUS_CSS = `${KIT_CSS}
/* 13 Dec 2026 (the owner: an enterprise status page): up is Purser's blue, down red, not known grey; thin type. */
main.sp.sk { --st-up: #6ea0ff; --st-down: #ff5d6c; --st-unknown: #8494b8; }
#now { padding: clamp(20px, 3vw, 32px); border-radius: 24px; }
#now h2 { font-size: clamp(22px, 2.4vw, 30px); letter-spacing: -.02em; align-items: center; }
#now h2 .ic { width: 46px; height: 46px; border-radius: 50%; position: relative; color: var(--st-unknown); background: rgba(132, 148, 184, .14); }
#now[data-tone="ok"] h2 .ic, #now[data-tone="quiet"] h2 .ic { color: var(--st-up) !important; background: rgba(110, 160, 255, .16); box-shadow: 0 0 0 6px rgba(110, 160, 255, .08), 0 0 30px rgba(110, 160, 255, .35); }
#now[data-tone="alarm"] h2 .ic { color: var(--st-down) !important; background: rgba(255, 93, 108, .14); box-shadow: 0 0 0 6px rgba(255, 93, 108, .08); }
@media (prefers-reduced-motion: no-preference) { #now[data-tone="ok"] h2 .ic, #now[data-tone="quiet"] h2 .ic { animation: st-pulse 3.2s ease-in-out infinite; } }
@keyframes st-pulse { 50% { box-shadow: 0 0 0 12px rgba(110, 160, 255, 0), 0 0 40px rgba(110, 160, 255, .45); } }
.kv dd.good { color: var(--st-up) !important; } .kv dd.bad { color: var(--st-down) !important; }
.st-comps { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr)); }
.st-comps > li { display: grid; gap: 6px; align-content: start; padding: 16px 18px; border-radius: 18px; min-width: 0; }
.st-comps .st-top { display: flex; align-items: center; gap: 10px; }
.st-comps .sk-ic { width: 36px; height: 36px; border-radius: 11px; }
.st-comps b { font-size: 16px; color: var(--text); }
.st-comps small { color: var(--muted); font-size: 13.5px; line-height: 1.45; overflow-wrap: anywhere; }
.st-comps small a { color: var(--sk-pale); }
.st-chip { justify-self: start; display: inline-flex; align-items: center; gap: 7px; font-size: 13px; padding: 3px 10px 3px 8px; border-radius: 999px; border: 1px solid rgba(132, 148, 184, .35); color: #b9c3d9; }
.st-chip::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--st-unknown); }
.st-chip.up { border-color: rgba(110, 160, 255, .45); color: #cfe0ff; } .st-chip.up::before { background: var(--st-up); box-shadow: 0 0 10px var(--st-up); }
.st-chip.down { border-color: rgba(255, 93, 108, .45); color: #ffc2c8; } .st-chip.down::before { background: var(--st-down); }
.st-legend { display: flex; flex-wrap: wrap; gap: 8px 16px; margin: 0; color: var(--muted); font-size: 14px; }
ul.ck-groups { list-style: none; margin: 0 0 14px; padding: 0; display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr)); }
li.ck-g { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 10px; align-items: center; padding: 12px 14px; border-radius: 14px; border: 1px solid var(--sk-line, var(--border)); }
li.ck-g .ck-dot { width: 10px; height: 10px; border-radius: 50%; background: #8494b8; grid-row: span 3; align-self: start; margin-top: 6px; }
li.ck-g.up .ck-dot { background: #6ea0ff; box-shadow: 0 0 10px #6ea0ff; } li.ck-g.down .ck-dot { background: #ff5d6c; }
li.ck-g b { font-size: 15px; } li.ck-g span { font-size: 14px; color: var(--muted); } li.ck-g.down span { color: #ff8f9a; } li.ck-g small { font-size: 13px; color: var(--muted); }
/* The latest runs as a timeline: a dot per run on one line. */
#runs ul.pl { position: relative; list-style: none; padding-left: 20px; }
#runs ul.pl::before { content: ""; position: absolute; left: 5px; top: 8px; bottom: 8px; width: 1px; background: linear-gradient(180deg, rgba(110, 160, 255, .6), rgba(110, 160, 255, .1)); }
#runs ul.pl li:not(.grp) { position: relative; border-left: 0; }
#runs ul.pl li:not(.grp)::before { content: ""; position: absolute; left: -19px; top: .55em; width: 9px; height: 9px; border-radius: 50%; background: #0b1730; border: 1.5px solid #6ea0ff; }
.kv { margin: 0; }
.kv > div { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; padding: 9px 0; border-top: 1px solid var(--border); font-size: 16px; line-height: 1.4; }
.kv > div[hidden] { display: none; }
.kv dt { color: var(--muted); flex: none; }
.kv dd { margin: 0; text-align: right; overflow-wrap: anywhere; min-width: 0; }
#st-head { flex: 1 1 0; min-width: 0; }
#now[data-tone="unread"] .kv dd { color: var(--muted); }
ul.pl time { color: var(--muted); font-variant-numeric: tabular-nums; margin-right: 4px; white-space: nowrap; }
ul.pl li.grp { border-left: 0; padding-left: 0; color: var(--muted); font-weight: 600; }
#checks { margin-top: 16px; } .cols > #checks { margin-top: 0; }
#checks .muted { color: var(--muted); font-weight: 400; }
.ck-wrap { overflow-x: auto; max-width: 100%; }
table.ck { border-collapse: collapse; width: 100%; font-size: 14px; line-height: 1.35; font-variant-numeric: tabular-nums; }
table.ck th, table.ck td { text-align: left; padding: 8px 10px 8px 0; border-top: 1px solid var(--border); vertical-align: top; }
table.ck thead th { color: var(--muted); font-weight: 600; border-top: 0; }
.pill.live { color: var(--ok); }
/* On a phone the checks' table stacks (site audit, 2 Dec: its last column was cut off): one block per address, each
   value on its own line under its column's name (the cell's data-label). */
@media (max-width: 640px) {
  table.ck thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  table.ck, table.ck tbody, table.ck tr, table.ck th, table.ck td { display: block; width: auto; }
  table.ck tr { border-top: 1px solid var(--border); padding: 8px 0; }
  table.ck th, table.ck td { border-top: 0; padding: 3px 0; }
  table.ck th[scope="row"] { font-size: 15px; }
  table.ck td { position: relative; padding-left: 8.5em; }
  table.ck td::before { content: attr(data-label); position: absolute; left: 0; top: 3px; width: 8em; color: var(--muted); font-weight: 600; }
  table.ck td br { display: none; }
}`;

/**
 * What is live and what is a dated record (site audit, 2 Dec: "Last sync 14 Nov" read as a stalled site): the runner
 * syncs only during a live run, so between runs its last sync is the record of the last one, and says so.
 */
export const STATUS_LEAD = "Live: whether the site is up, read when you open this page, and the hourly checks. Dated: the latest live runs and the runner's last sync, each from its record.";
const LIVE_PILL = `<span class="pill live">Live</span>`;

const line = (label: string, id: string, rowId = "") => `<div${rowId ? ` id="${rowId}" hidden` : ""}><dt>${esc(label)}</dt><dd id="${id}">—</dd></div>`;

/**
 * The hourly synthetic checks (src/ops/syntheticChecks.ts). Hosted, the Worker fills in what is between the markers
 * from its own store when it serves the page (worker/src/index.ts); as built, and in any copy without the Worker, it
 * says there are no results here. Never a number the page did not get from the checks.
 */
/** The checks' numbers are live, not a committed record (owner, 20 Nov: every figure says where it can be checked): the link says so. */
export const CHECKS_LINK = "Live numbers: /status.json";

function checksCard(mode: StatusMode): string {
  const inner = mode === "hosted"
    ? `<p>No check results in this copy: the hosted site fills this in from its hourly checks.</p>`
    : `<p>No hourly checks in this offline copy.</p>`;
  const link = mode === "hosted" ? siteLink("status.json", CHECKS_LINK) : outLink(`${SITE_URL}/status`, "The hosted status page");
  return `<article class="pc card" id="checks"><h2><span class="ic">${icon("clock", 19)}</span>Hourly checks of the public addresses${mode === "hosted" ? LIVE_PILL : ""}</h2>
    ${CHECKS_START}${inner}${CHECKS_END}
    <div class="links">${link}</div></article>`;
}

/** A component the status covers, and what its state comes from. */
interface Comp { key: string; icon: string; name: string; from: string; chip: { id?: string; text: string }; run?: RunRow | undefined }

/** The newest run with this partner in /runs' list: a dated record, never a live state. */
const newestWith = (rows: RunRow[], partner: string) => [...rows].filter((r) => partnerNamesOf(r).includes(partner)).sort((a, b) => b.iso.localeCompare(a.iso))[0];

/**
 * The components (13 Dec 2026, the owner: an enterprise status page), each from what checks it today and nothing else:
 * the site and the relay from /health, read by this page; Purser Cloud and the MCP server from the hourly checks (their
 * state is in that card); Airwallex's sandbox, Alta's testnet and Claude are not checked live, so they say so, with the
 * newest run on record; A2A is not checked either.
 */
function componentsHtml(): string {
  const all = liveRuns().filter((r) => !r.partial);
  const notLive = { text: "Not checked live" };
  const comps: Comp[] = [
    { key: "site", icon: "globe", name: "Site", from: "This site's /health, read as the page opens", chip: { id: "st-c-site", text: "Not read yet" } },
    { key: "relay", icon: "arrow-left-right", name: "Relay and runner", from: "/health: whether the live runner syncs", chip: { id: "st-c-relay", text: "Not read yet" } },
    { key: "cloud", icon: "database", name: "Purser Cloud", from: "app.purseragent.com and the demo deployment: log-in, API health and the /try API, checked hourly", chip: { text: "Hourly checks" } },
    { key: "mcp", icon: "link-2", name: "MCP server", from: "MCP initialize on Purser Cloud, checked hourly", chip: { text: "Hourly checks" } },
    { key: "airwallex", icon: "landmark", name: "Airwallex sandbox", from: "Newest run on record:", chip: notLive, run: newestWith(all, "Airwallex") },
    { key: "alta", icon: "landmark", name: "Alta testnet", from: "Newest run on record:", chip: notLive, run: newestWith(all, "Alta") },
    { key: "claude", icon: "agent", name: "Claude", from: "Newest run on record:", chip: notLive, run: newestWith(all, "Claude") },
    { key: "a2a", icon: "users", name: "A2A", from: "Agent to agent on Purser Cloud; described in the agent card", chip: notLive },
  ];
  const li = (c: Comp) => `<li class="card" data-comp="${esc(c.key)}"><span class="st-top"><span class="sk-ic">${icon(c.icon, 18)}</span><b>${esc(c.name)}</b></span><span${c.chip.id ? ` id="${c.chip.id}"` : ""} class="st-chip unknown">${esc(c.chip.text)}</span><small>${esc(c.from)}${c.run ? ` <a href="${esc(recordHref(c.run))}" target="_blank" rel="noopener">${esc(c.run.date.replace(/ \d{4}$/, ""))}, ${esc(c.run.title.split(/: | \(/)[0]!)}</a>` : c.key === "cloud" || c.key === "mcp" ? ` <a href="#checks">See the checks</a>` : c.key === "a2a" ? ` <a href="/.well-known/agent-card.json">The agent card</a>` : ""}</small></li>`;
  return `<section class="sk-sec" id="components" aria-labelledby="components-h">${headHtml("Components", "What runs, and what checks it", "", "components-h")}
<p class="st-legend"><span class="st-chip up">Answering</span><span class="st-chip down">Failing</span><span class="st-chip unknown">Not known</span></p>
<ul class="st-comps">${comps.map(li).join("")}</ul></section>`;
}

export function statusPage(mode: StatusMode = "hosted"): string {
  // A partial run (runs.ts PARTIAL_RUNS) is not a live run here either.
  const rows = liveRuns().filter((r) => !r.partial).slice(0, STATUS_RUNS), runs = latestRuns(rows), { pill, groups } = runLabels(rows);
  const now = mode === "hosted"
    ? `<article class="pc card" id="now" aria-live="polite"><h2><span class="ic">${icon("circle-dot", 19)}</span><span id="st-head">Live status not read yet</span>${LIVE_PILL}</h2>
    <dl class="kv">${line("Site", "st-site")}${line("Runner", "st-runner")}${line("Last runner sync", "st-sync")}${line("Alarms", "st-alarms")}${line("Try agents today", "st-agents", "st-agents-row")}</dl>
    <div class="links">${siteLink("health", "The raw answer: /health")}</div></article>`
    : `<article class="pc card" id="now"><h2><span class="ic">${icon("circle-dot", 19)}</span>No live status in this copy</h2>
    <p>It runs on your computer, with no runner behind it.</p>
    <div class="links">${outLink(`${SITE_URL}/status`, "The hosted status page")}</div></article>`;
  const comps = mode === "hosted" ? componentsHtml() : "";
  const body = `${now}
${comps}
<div class="cols c2">
  <article class="pc card" id="runs"><h2><span class="ic">${icon("calendar-range", 19)}</span>Latest live runs<span class="pill dated">Dated records</span>${pill === null ? "" : `<span class="pill">${esc(pill)}</span>`}</h2>
    <ul class="pl">${runs.map((r, i) => `${groups && (i === 0 || rows[i]!.money !== rows[i - 1]!.money) ? `<li class="grp">${esc(rows[i]!.money)}</li>` : ""}<li data-rec="${esc(recordPaths(rows[i]!))}"><time datetime="${esc(r.iso)}">${esc(r.day)}</time> <a class="pf" href="${esc(r.href)}" target="_blank" rel="noopener" title="${esc(r.title)}">${esc(r.short)} ↗</a></li>`).join("")}</ul>
    <div class="links">${siteLink(RUNS_URL, RUNS_TITLE)}</div></article>
${checksCard(mode)}
</div>`;
  const lead = mode === "hosted" ? STATUS_LEAD : "An offline copy, with no live status.";
  return productPage({
    key: "status", title: "Status", h1: "Status", label: "Sandbox and testnet only", lead,
    // The offline copy (npm run judge) keeps the plain head and no script: no silk light there.
    ...(mode === "hosted" ? { hero: heroHtml({ eyebrow: "Live, and from the records", pill: labelPill("Sandbox and testnet only"), h1: "Status", lead }), flow: { invite: false } } : {}),
    description: "Purser's status in plain words: whether the site is up and a live run is in progress, the runner's last sync and alarms, and the five latest live runs. Sandbox and testnet only.",
    body, css: STATUS_CSS, ...(mode === "hosted" ? { js: STATUS_JS } : {}),
    source: "Source: this site's own /health (worker/src/core.ts) and each run's record, as /runs lists them (src/redesign/runs.ts).",
    real: mode === "hosted" ? [
      "Sandbox and testnet only: Airwallex's sandbox, Alta's testnet, test money.",
      "The live part is this site's own /health, read by your browser when the page opens.",
      "No live run in progress is the normal state: the hosted pages replay the recorded run.",
    ] : [
      "Sandbox and testnet only: Airwallex's sandbox, Alta's testnet, test money.",
      "This offline copy has no runner and no /health, so it shows no live status.",
    ],
  });
}

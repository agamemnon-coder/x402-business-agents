// The partner pages in the site kit's style. Two parts:
//
//   CALM_CSS    scoped to <main class="... sk">: the partner pages' own colour names, on the site's neutral ones; held
//               or refused stays --warn.
//   modelName   a model id from config as a person reads it ("claude-haiku-5-5" → "Claude Haiku 5.5").
//
//   runsTimelineHtml  the live runs of /runs' list with one partner, as a timeline: each its day, its name, its label
//               and a link to its record (dated records, never a live state).
//
// No figure here: each page keeps its own, read from its records.

import { liveRuns, partnerNamesOf, recordPaths, type RunRow } from "./runs.js";
import { recordHref } from "./status.js";
import { esc, icon } from "./ui.js";

/** Purser's colours for the partner pages, over the design system's tokens. */
export const CALM_CSS = `
main.sk { --visa: var(--text); --warn-soft: var(--raise); --cv-code: var(--track); --cv-claude: var(--muted); --cv-face: var(--text); --amb: var(--warn); --held: var(--warn); --vwarn: var(--warn); --vwarn-soft: var(--raise); }
/* A partner's runs as a timeline: across on a wide screen, down on a phone. */
ol.pk-tl { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr)); position: relative; }
@media (min-width: 900px) { ol.pk-tl::before { content: ""; position: absolute; left: 20px; right: 20px; top: 27px; height: 1px; background: var(--line); } }
ol.pk-tl li { position: relative; display: grid; gap: 6px; align-content: start; padding: 16px 18px; border-radius: 18px; min-width: 0; }
ol.pk-tl .pk-dot { width: 11px; height: 11px; border-radius: 50%; background: var(--raise); border: 1.5px solid var(--muted); }
ol.pk-tl time { color: var(--muted); font-size: 14px; }
ol.pk-tl b { font-size: 16px; line-height: 1.35; color: var(--text); }
ol.pk-tl small { color: var(--muted); font-size: 14px; }
ol.pk-tl a { color: var(--muted); font-size: 14px; min-height: 32px; display: inline-flex; align-items: center; gap: 4px; }
`;

/** The live runs with this partner, oldest first: a timeline, each run linked to its record. */
export function runsTimelineHtml(partner: string | null, o: { label: string; rows?: RunRow[]; max?: number; /** The title up to its colon, no money label (the page carries it). */ brief?: boolean }): string {
  const rows = (o.rows ?? liveRuns().filter((r) => !r.partial && (partner === null || partnerNamesOf(r).includes(partner)))).slice().sort((a, b) => a.iso.localeCompare(b.iso)).slice(-(o.max ?? 6));
  if (!rows.length) return "";
  return `<ol class="pk-tl" aria-label="${esc(o.label)}">${rows.map((r) => `<li class="card" data-run="${esc(r.key)}" data-rec="${esc(recordPaths(r))}"><span class="pk-dot" aria-hidden="true"></span><time datetime="${esc(r.iso)}">${esc(r.date.replace(/ \d{4}$/, ""))}</time><b>${esc(o.brief ? r.title.split(/: | \(/)[0]! : (r.name ?? r.title.split(/: | \(/)[0]!))}</b>${o.brief ? "" : `<small>${esc(r.money)}</small>`}<a href="${esc(recordHref(r))}" target="_blank" rel="noopener" aria-label="${esc(`Record of ${r.title.split(/: | \(/)[0]!}, ${r.date} (${/\.json$/.test(recordHref(r)) ? "JSON, GitHub, new tab" : "GitHub, new tab"})`)}">${esc("Record")} ${icon("external-link", 13)}</a></li>`).join("")}</ol>`;
}

/** A model id as a person reads it: "claude-haiku-5-5" → "Claude Haiku 5.5". */
export function modelName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id);
  return m ? `Claude ${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}.${m[3]}` : id;
}

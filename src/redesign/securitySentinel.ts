// Purser Sentinel's layers on /security (11 Dec 2026, the owner: "the 15 layers on the site"): read from the committed
// public summary (security/record/public-summary.json, npm run purser-security -- --record), never typed in. Each layer
// with its score as a thin bar, its status and the day it was checked; the overall is the weakest layer's score, as the
// rule says; a layer that measured nothing is "not measured", never a number.

import { readFileSync } from "node:fs";
import { esc, icon } from "./ui.js";

export const SENTINEL_SUMMARY = "security/record/public-summary.json";

interface Layer { id: string; name: string; score: number | null; status: string; checked?: string; evidence?: string; sensors?: string }
interface Summary { as_of: string; overall: { score: number; status?: string; weakest: string }; layers: Layer[] }

const read = (): Summary => JSON.parse(readFileSync(new URL(`../../${SENTINEL_SUMMARY}`, import.meta.url), "utf8")) as Summary;
const WORD: Record<string, string> = { ok: "ok", watch: "watch", attention: "attention", critical: "critical", unmeasured: "not measured" };

export function sentinelHtml(s: Summary = read()): string {
  const weakest = s.layers.find((l) => l.id === s.overall.weakest);
  const rows = s.layers.map((l) => {
    const n = typeof l.score === "number" && Number.isFinite(l.score) ? Math.max(0, Math.min(100, Math.round(l.score))) : null;
    const status = /^[a-z-]+$/.test(l.status) ? l.status : "unmeasured";
    return `<li class="sn-l" data-layer="${esc(l.id)}" data-status="${esc(status)}"${n === null ? "" : ` data-s="${n}"`}><span class="sn-n">${esc(l.name)}</span><span class="sn-b" aria-hidden="true"></span><span class="sn-v">${n === null ? esc(WORD.unmeasured!) : `${n}<small> · ${esc(WORD[status] ?? status)}</small>`}</span></li>`;
  }).join("");
  return `<section class="card sn" id="sentinel-layers" aria-labelledby="sn-h">
<p class="eyebrow">${icon("shield-check", 14)}Purser Sentinel · scored by code, ${esc(s.as_of)}</p>
<h2 id="sn-h">${esc(`${s.layers.length} defence layers, each measured`)}</h2>
<p class="sn-lede">Overall <b class="sn-o">${esc(String(s.overall.score))}</b>: the weakest layer${weakest ? `, ${esc(weakest.name)}` : ""}. One rule for every layer; a model may explain the scores, never set them. <a href="https://github.com/agamemnon-coder/x402-business-agents/blob/main/security/layers.md">Each layer, the code that enforces it and its refusal tests</a>.</p>
<ol class="sn-ls">${rows}</ol>
</section>`;
}

/** The bars' widths, one rule per score the record holds: no style attribute (the page's CSP allows hashed styles only). */
export const sentinelCss = (s: Summary = read()): string => `${SENTINEL_BASE_CSS}\n${[...new Set(s.layers.map((l) => l.score).filter((n): n is number => typeof n === "number" && Number.isFinite(n)).map((n) => Math.max(0, Math.min(100, Math.round(n)))))].sort((a, b) => a - b).map((n) => `.sn-l[data-s="${n}"]{--s:${n}}`).join("")}`;

const SENTINEL_BASE_CSS = `.sn{padding:clamp(20px,3vw,36px)}.sn .eyebrow{display:flex;align-items:center;gap:8px}.sn .sn-lede{color:var(--muted);max-width:68ch}.sn .sn-o{font-weight:500;color:var(--text)}
.sn-ls{list-style:none;margin:18px 0 0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:4px 28px}
.sn-l{display:grid;grid-template-columns:1fr 64px auto;align-items:center;gap:12px;padding:9px 0;border-bottom:1px solid var(--border);font-size:14px}
.sn-n{color:var(--text);font-weight:400}
.sn-b{height:3px;border-radius:3px;background:linear-gradient(90deg,var(--c,var(--accent)) calc(var(--s,0)*1%),var(--border) 0)}
.sn-v{font-variant-numeric:tabular-nums;color:var(--text);min-width:5.5em;text-align:right}.sn-v small{color:var(--faint)}
.sn-l[data-status="ok"]{--c:var(--ok)}.sn-l[data-status="watch"]{--c:var(--accent)}.sn-l[data-status="attention"]{--c:#f5b544}.sn-l[data-status="critical"]{--c:#ff5d6c}
.sn-l[data-status="unmeasured"] .sn-v{color:var(--faint)}`;

// Purser Sentinel's layers on /security (11 Dec 2026, the owner: "the 15 layers on the site"): read from the committed
// public summary (security/record/public-summary.json, npm run purser-security -- --record), never typed in. Each layer
// with its score as a thin bar, its status and the day it was checked; the overall is the weakest layer's score, as the
// rule says; a layer that measured nothing is "not measured", never a number.

import { readFileSync } from "node:fs";
import { esc } from "./ui.js";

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
  return `<section class="sn" id="sentinel-layers" aria-labelledby="sn-h">
<h2 id="sn-h">${esc(`${s.layers.length} defence layers, each measured`)}</h2>
<p class="sn-lede">Overall <b class="sn-o">${esc(String(s.overall.score))}</b>: the weakest layer${weakest ? `, ${esc(weakest.name)}` : ""}. Code sets every score; a model may only explain them. Measured on ${esc(s.as_of.slice(0, 10))}. <a href="https://github.com/agamemnon-coder/x402-business-agents/blob/main/security/layers.md">Each layer and its tests</a>.</p>
<ol class="sn-ls">${rows}</ol>
</section>`;
}

/** The bars' widths, one rule per score the record holds: no style attribute (the page's CSP allows hashed styles only). */
export const sentinelCss = (s: Summary = read()): string => `${[...new Set(s.layers.map((l) => l.score).filter((n): n is number => typeof n === "number" && Number.isFinite(n)).map((n) => Math.max(0, Math.min(100, Math.round(n)))))].sort((a, b) => a - b).map((n) => `.sn-l[data-s="${n}"]{--s:${n}}`).join("")}`;

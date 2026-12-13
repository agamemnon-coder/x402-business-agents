// /airwallex and /airwallex/calls in the site kit's style (13 Dec 2026, the owner: the partner pages at the level of the
// new Home). /airwallex: the path a payout takes, drawn (checks, Face ID, the SUBMITTING row, the transfer, the webhook's
// HMAC, the bank's own object, PAID), each step with the file that holds it; the files that hold each step.
// /airwallex/calls: the calls per endpoint family as bars and the runs as a timeline of calls, both from the trail the
// page already reads (src/airwallex/apiTrail.ts). No figure typed in; every shape an SVG element with attributes.

import { existsSync } from "node:fs";
import { FAMILIES, FAMILY_LABEL, type Trail } from "../airwallex/apiTrail.js";
import { REPO_BLOB } from "./metalStory.js";
import { column, diagramHtml, headHtml, type Layout } from "./siteKit.js";
import { esc, icon } from "./ui.js";

/** Each step of the payout path and the file that holds it. */
export const PAYOUT_PATH: readonly { id: string; icon: string; title: string; sub: string; file: string }[] = [
  { id: "checks", icon: "sliders-horizontal", title: "Purser's checks", sub: "limits, duplicates, payee", file: "src/policy/approvals.ts" },
  { id: "face", icon: "scan-face", title: "CFO's Face ID", sub: "over terms_sha256", file: "src/policy/signedApproval.ts" },
  { id: "row", icon: "database", title: "SUBMITTING row", sub: "written before the call", file: "src/payouts/requestId.ts" },
  { id: "transfer", icon: "landmark", title: "Transfer", sub: "Airwallex sandbox", file: "src/airwallex/port.ts" },
  { id: "hook", icon: "zap", title: "Webhook", sub: "HMAC verified first", file: "src/policy/cardHooks.ts" },
  { id: "read", icon: "file-check", title: "Read the bank's object", sub: "status never from the body", file: "src/airwallex/port.ts" },
  { id: "paid", icon: "circle-check", title: "PAID", sub: "booked to the ledger", file: "src/ap/books.ts" },
];

export function payoutPathHtml(): string {
  for (const s of PAYOUT_PATH) if (!existsSync(new URL(`../../${s.file}`, import.meta.url))) throw new Error(`/airwallex names ${s.file}, which is not in the repository`);
  const by = Object.fromEntries(PAYOUT_PATH.map((s) => [s.id, s]));
  const n = (id: string, x: number, y: number, tone?: "key" | "guard" | "rail") => ({ id, x, y, w: 240, h: 72, icon: by[id]!.icon, title: by[id]!.title, sub: by[id]!.sub, ...(tone ? { tone } : {}) });
  const wide: Layout = { w: 1080, h: 230, nodes: [n("checks", 10, 20, "guard"), n("face", 280, 20, "key"), n("row", 550, 20, "guard"), n("transfer", 820, 20, "rail"), n("hook", 820, 140, "rail"), n("read", 550, 140, "guard"), n("paid", 280, 140, "key")],
    links: [{ a: "checks", b: "face" }, { a: "face", b: "row" }, { a: "row", b: "transfer" }, { a: "transfer", b: "hook", from: "b", to: "t" }, { a: "hook", b: "read" }, { a: "read", b: "paid" }] };
  const narrow: Layout = { w: 320, h: 6 + 7 * 94, nodes: column(PAYOUT_PATH.map((s) => ({ id: s.id, icon: s.icon, title: s.title, sub: s.sub, ...(s.id === "face" || s.id === "paid" ? { tone: "key" as const } : s.id === "transfer" || s.id === "hook" ? { tone: "rail" as const } : { tone: "guard" as const }) })), { w: 300, h: 64 }),
    links: PAYOUT_PATH.slice(1).map((s, i) => ({ a: PAYOUT_PATH[i]!.id, b: s.id })) };
  const files = [...new Set(PAYOUT_PATH.map((s) => s.file))];
  return `<section class="sk-sec" id="payout-path" aria-labelledby="payout-path-h">${headHtml("The payout path", "Checked, signed, written, then paid", "A webhook only asks: Purser verifies its HMAC, then reads Airwallex's own object.", "payout-path-h")}
${diagramHtml({ id: "payout-d", label: "The path of one payout: Purser's checks, the CFO's Face ID over terms_sha256, the payout row written SUBMITTING before the call, the transfer on the Airwallex sandbox, the webhook verified by its HMAC, Airwallex's own object read back, then PAID and booked (animated).", wide, narrow })}
<p class="aw-files">${files.map((f) => `<a href="${esc(REPO_BLOB + f)}" target="_blank" rel="noopener"><code>${esc(f.split("/").at(-1)!)}</code> ${icon("external-link", 13)}</a>`).join("")}</p>
</section>`;
}

/** /airwallex/calls: the calls per family as bars, the runs as a timeline of calls. */
export function trailVisualHtml(t: Trail): string {
  const fams = FAMILIES.filter((f) => t.byFamily[f]);
  const max = Math.max(...fams.map((f) => t.byFamily[f]!));
  const W = 1000, rowH = 50, lab = 400;
  const bars = fams.map((f, i) => { const v = t.byFamily[f]!, w = Math.max(3, Math.round(((W - lab - 70) * v) / max)), y = i * rowH;
    return `<text class="tb-l" x="${lab - 14}" y="${y + 32}" text-anchor="end">${esc(FAMILY_LABEL[f])}</text><rect class="tb-b" x="${lab}" y="${y + 12}" width="${w}" height="26" rx="13"/><text class="tb-v" x="${lab + w + 12}" y="${y + 33}">${v}</text>`; }).join("");
  const runs = [...t.runs].sort((a, b) => a.iso.localeCompare(b.iso));
  const t0 = Date.parse(runs[0]!.iso), t1 = Date.parse(runs.at(-1)!.iso), span = Math.max(1, t1 - t0);
  const counts = runs.map((r) => r.calls.reduce((s, c) => s + c.count, 0)), cmax = Math.max(...counts);
  const days = [...new Set(runs.map((r) => r.iso.slice(0, 10)))];
  const dayLabel = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(iso));
  const x = (iso: string) => Math.round(40 + ((W - 80) * (Date.parse(iso) - t0)) / span);
  const dots = runs.map((r, i) => `<circle class="tl-d" cx="${x(r.iso)}" cy="70" r="${(4 + 18 * Math.sqrt(counts[i]! / cmax)).toFixed(1)}"><title>${esc(`${dayLabel(r.iso)} · ${r.title} · ${counts[i]} calls`)}</title></circle>`).join("");
  // A day's label only where it does not run into the one before it.
  let last = -1e9;
  const ticks = days.map((d) => ({ d, at: Math.max(60, Math.min(W - 60, x(`${d}T00:00:00Z`) < 40 ? 40 : x(`${d}T00:00:00Z`))) })).filter((k) => { if (k.at - last < 110) return false; last = k.at; return true; })
    .map((k) => `<text class="tl-t" x="${k.at}" y="134" text-anchor="middle">${esc(dayLabel(`${k.d}T12:00:00Z`))}</text>`).join("");
  return `<section class="sk-sec" id="trail-visual" aria-labelledby="trail-visual-h">${headHtml("The trail", "Calls by family, runs by day", "", "trail-visual-h")}
<div class="sk-grid g2 tv"><figure class="card tv-f"><svg class="tv-s" viewBox="0 0 ${W} ${fams.length * rowH + 6}" role="img" aria-label="${esc(`Calls per endpoint family: ${fams.map((f) => `${FAMILY_LABEL[f]} ${t.byFamily[f]}`).join(", ")}`)}">${bars}</svg><figcaption>${esc(`${t.calls} calls, by endpoint family`)}</figcaption></figure>
<figure class="card tv-f"><svg class="tv-s" viewBox="0 0 ${W} 150" role="img" aria-label="${esc(`${runs.length} run records from ${dayLabel(runs[0]!.iso)} to ${dayLabel(runs.at(-1)!.iso)}, each a dot sized by its calls`)}"><line class="tl-a" x1="40" y1="70" x2="${W - 40}" y2="70"/>${dots}${ticks}</svg><figcaption>${esc(`${runs.length} run records over time, each dot sized by its calls`)}</figcaption></figure></div></section>`;
}

export const AWX_KIT_CSS = `
.aw-files { display: flex; flex-wrap: wrap; gap: 4px 18px; margin: 12px 0 0; }
.aw-files a { color: #a8c6ff; min-height: 44px; display: inline-flex; align-items: center; gap: 4px; } .aw-files code { font-size: 13px; }
h3.aw-tlh { margin: 18px 0 0; font-size: 17px; color: var(--text); }
main.sk .awc-get { color: #6ea0ff !important; } main.sk .awc-post { color: #a8c6ff !important; }
main.sk .awc .big { font-weight: 300 !important; font-size: clamp(22px, 2.4vw, 30px); letter-spacing: -.02em; }
main.sk .awc h1 { font-size: clamp(36px, 5vw, 64px); line-height: 1.05; letter-spacing: -.04em; margin-top: clamp(12px, 3vw, 32px); }
main.sk .awc .sum li, main.sk .awc .hashes { background: var(--sk-glass); border-color: var(--sk-line); }
.tv { align-items: stretch; } .tv-f { margin: 0; padding: 18px 20px; border-radius: 20px; display: grid; gap: 10px; align-content: start; min-width: 0; }
.tv-f figcaption { color: var(--muted); font-size: 14px; }
svg.tv-s { display: block; width: 100%; height: auto; overflow: visible; }
.tb-l { fill: #c6d3ec; font-size: 26px; } .tb-v { fill: #fff; font-size: 26px; }
.tb-b { fill: #5996f9; filter: drop-shadow(0 0 8px rgba(89, 150, 249, .6)); }
.tl-a { stroke: rgba(110, 160, 255, .4); stroke-width: 1.5; }
.tl-d { fill: rgba(110, 160, 255, .28); stroke: #a8c6ff; stroke-width: 1.2; }
.tl-t { fill: #c6d3ec; font-size: 24px; }
@media (prefers-reduced-motion: no-preference) { .tb-b { transform-box: fill-box; transform-origin: left; animation: tb-grow 1.1s cubic-bezier(.2, .7, .2, 1) both; } .tl-d { animation: tl-pop .8s ease-out both; } }
@keyframes tb-grow { from { transform: scaleX(0); } } @keyframes tl-pop { from { opacity: 0; } }
`;

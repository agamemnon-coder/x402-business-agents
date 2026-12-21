// The page's parts (21 Dec 2026, the owner's new design), shared by Home, /business, /for-agents and the kit's pages: a
// heading with one plain line on the left and a card of rows on the right. A row is a label and its explanation, and at
// most one value or one way on. No icons as decoration, no label above a heading, no figure without its record.
import { esc } from "./ui.js";

export interface Row {
  title: string; text: string; href?: string; external?: boolean;
  /** A value at the right: an amount, a word. */ value?: string;
  /** The record the row is read from (docs/claims.md). */ rec?: string;
}
export interface Part { id: string; head: string; sub?: string; rows: readonly Row[]; /** Numbered, when the order matters. */ numbered?: boolean; /** Markup under the line at the left. */ extra?: string }

export function rowsHtml(rows: readonly Row[], numbered = false): string {
  return `<div class="card rows">${rows.map((r, i) => {
    const inner = `${numbered ? `<span class="n" aria-hidden="true">${i + 1}</span>` : ""}<span class="t"><b>${esc(r.title)}</b><span>${esc(r.text)}</span></span>${r.value ? `<span class="amt">${esc(r.value)}</span>` : ""}`;
    const rec = r.rec ? ` data-rec="${esc(r.rec)}"` : "";
    return r.href ? `<a class="row" href="${esc(r.href)}"${r.external ? ' target="_blank" rel="noopener"' : ""}${rec}>${inner}</a>` : `<div class="row"${rec}>${inner}</div>`;
  }).join("")}</div>`;
}

export function partHtml(p: Part): string {
  return `<section class="two" id="${esc(p.id)}" aria-labelledby="h-${esc(p.id)}"><div class="two-h"><h2 id="h-${esc(p.id)}">${esc(p.head)}</h2>${p.sub ? `<p>${esc(p.sub)}</p>` : ""}${p.extra ?? ""}</div>
${rowsHtml(p.rows, p.numbered)}</section>`;
}

/** The parts' style; a page adds it once. */
export const PARTS_CSS = `
main.plain { max-width: 1200px; margin: 0 auto; padding: 0 var(--gut); }
.hero { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.32fr); gap: 56px; align-items: start; padding: 56px 0 96px; }
.hero-t { padding-top: 64px; }
.hero-t .l { margin: 22px 0 30px; max-width: 27em; font-size: 18px; color: var(--muted); }
.acts { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 18px; }
.acts span.s { font-size: 14px; color: var(--muted); }
.quiet { margin: 28px 0 0; font-size: 14px; }
.quiet a { display: inline-flex; align-items: center; min-height: 44px; color: var(--muted); text-decoration: underline; text-decoration-color: var(--line); text-underline-offset: 4px; }
.quiet a:hover { color: var(--text); text-decoration-color: currentColor; }
.two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.32fr); gap: 56px; align-items: start; padding: 0 0 88px; scroll-margin-top: 24px; }
.two-h p { margin: 14px 0 0; max-width: 27em; color: var(--muted); }
.rows a.row { color: inherit; text-decoration: none; }
.rows a.row:hover b { text-decoration: underline; text-underline-offset: 3px; }
.rows a.row::after { content: ""; flex: none; width: 8px; height: 8px; margin-right: 4px; border: solid var(--muted); border-width: 1.5px 1.5px 0 0; transform: rotate(45deg); }
.rows .n { flex: none; align-self: flex-start; width: 26px; height: 26px; border-radius: 13px; background: var(--raise); display: grid; place-items: center; font-size: 14px; font-weight: 600; }
@media (max-width: 1080px) { .hero, .two { grid-template-columns: minmax(0, 1fr); gap: 28px; } .hero { gap: 40px; padding-top: 32px; } .hero-t { padding-top: 0; } }
@media (max-width: 760px) {
  .hero { gap: 36px; padding: 20px 0 64px; } .hero-t .l { margin: 16px 0 22px; } .quiet { margin-top: 8px; }
  .two { padding-bottom: 64px; } .two .rows > .row { flex-wrap: nowrap; min-height: 0; }
}`;

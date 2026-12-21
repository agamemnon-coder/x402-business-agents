// The page's parts (21 Dec 2026, the owner's new design), shared by Home, /business, /for-agents and the kit's pages: a
// heading with one plain line on the left and rows with thin rules on the right. A row is a label and its explanation, and at
// most one value or one way on. No icons as decoration, no label above a heading, no figure without its record.
import { esc } from "./ui.js";

export interface Row {
  title: string; text: string; href?: string; external?: boolean;
  /** A value at the right: an amount, a word. */ value?: string;
  /** The record the row is read from (docs/claims.md). */ rec?: string;
}
export interface Part { id: string; head: string; sub?: string; rows: readonly Row[]; /** Numbered, when the order matters. */ numbered?: boolean; /** Markup under the line at the left. */ extra?: string }

export function rowsHtml(rows: readonly Row[], numbered = false): string {
  return `<div class="rows">${rows.map((r, i) => {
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
main.plain { max-width: 1320px; margin: 0 auto; padding: 0 var(--gut); }
.two { display: grid; grid-template-columns: 5fr 7fr; gap: 60px; align-items: start; padding: 56px 0 104px; border-top: 2px solid var(--text); scroll-margin-top: 24px; }
.two-h p { margin: 18px 0 0; max-width: 24em; color: var(--muted); }
.two .rows { margin-top: -20px; }
.two .rows > .row b { font-size: 21px; line-height: 1.3; letter-spacing: -.02em; }
.rows a.row { color: inherit; text-decoration: none; }
.rows a.row:hover b { text-decoration: underline; text-underline-offset: 3px; }
.rows a.row::after { content: ""; flex: none; width: 8px; height: 8px; margin-right: 4px; border: solid var(--muted); border-width: 1.5px 1.5px 0 0; transform: rotate(45deg); }
.rows .n { flex: none; align-self: flex-start; width: 1.6em; font-size: 21px; line-height: 1.3; font-weight: 700; color: var(--muted); }
@media (max-width: 820px) { .two { grid-template-columns: minmax(0, 1fr); gap: 34px; padding: 40px 0 72px; } .two .rows > .row { flex-wrap: nowrap; min-height: 0; } }`;

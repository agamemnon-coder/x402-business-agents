// The trial's invitation (/pilot, on the visitor's own invoices): the last part of a page (21 Dec 2026, the owner's new design), one flat card with one line and
// one button. The light behind the page, the accent words and the sections' fades that lived here are gone.
import { PILOT_LABEL, PILOT_PATH } from "./more.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export const PILOT_HREF = PILOT_PATH;
export const PILOT_HEAD = "See it on three of your own invoices";
export const PILOT_LINE = "Sign in, drop the PDFs, and read what Purser would have paid, held and asked you about.";
export const PILOT_BUTTON = PILOT_LABEL;

export function pilotInviteHtml(href = PILOT_HREF): string {
  return `<section class="invite" aria-labelledby="h-invite"><div class="card go"><div><h2 id="h-invite">${esc(PILOT_HEAD)}</h2><p>${esc(PILOT_LINE)}</p></div><a class="btn big primary" href="${esc(href)}">${esc(PILOT_BUTTON)}</a></div></section>`;
}

export const INVITE_CSS = `main > section.invite { max-width: 1200px; margin: 0 auto; padding: 0 var(--gut) 88px; }
main.plain > section.invite { padding-left: 0; padding-right: 0; }
main .wrap > section.invite { padding: 56px 0 72px; }
.invite .go { display: flex; align-items: center; justify-content: space-between; gap: 32px; padding: 36px 40px; }
.invite .go h2 { margin: 0 0 6px; } .invite .go p { margin: 0; color: var(--muted); }
.invite .go .btn { flex: none; }
@media (max-width: 760px) { main > section.invite { padding-bottom: 64px; } .invite .go { flex-direction: column; align-items: flex-start; padding: 24px; } }`;

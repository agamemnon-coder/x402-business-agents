// The way on, at the end of a page (21 Dec 2026, the owner's banknote design): one night band across the page, one line
// and one button, to the working demo (24 Dec 2026). On Home a detail of the demo payment's seal lies in it.
import { DEMO_LABEL, DEMO_PATH } from "./more.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export const PILOT_HREF = DEMO_PATH;
export const PILOT_HEAD = "Pay a test invoice with your Face ID.";
export const PILOT_BUTTON = DEMO_LABEL;

export function pilotInviteHtml(href = PILOT_HREF, /** Home: the canvas its script draws the seal's detail in. */ seal = false, /** Home closes on its own line; the invitation then stands under it. */ head = ""): string {
  return `<section class="end" aria-labelledby="h-end">${seal ? '<canvas id="end-band" aria-hidden="true"></canvas>' : ""}<div class="wrap">${head ? `<div><h2 id="h-end">${esc(head)}</h2><p>${esc(PILOT_HEAD)}</p></div>` : `<h2 id="h-end">${esc(PILOT_HEAD)}</h2>`}<a class="btn" href="${esc(href)}">${esc(PILOT_BUTTON)}</a></div></section>`;
}

export const INVITE_CSS = `.end { position: relative; overflow: hidden; background: var(--end); color: var(--on-night); }
.end canvas { position: absolute; inset: 0; width: 100%; height: 100%; opacity: .2; }
.end .wrap { position: relative; display: flex; align-items: end; justify-content: space-between; gap: 40px; padding-top: 112px; padding-bottom: 112px; }
.end h2 { font-size: 84px; line-height: .96; max-width: 8.4em; }
.end p { font-size: 22px; margin: 22px 0 0; }
.end .btn { flex: none; height: 62px; padding: 0 32px; font-size: 19px; background: var(--on-night); color: var(--end); box-shadow: none; } .end :focus-visible { outline-color: var(--on-night); }
@media (max-width: 1080px) { .end h2 { font-size: 64px; } }
@media (max-width: 820px) { .end .wrap { flex-direction: column; align-items: flex-start; gap: 30px; padding-top: 72px; padding-bottom: 72px; } .end h2 { font-size: 52px; } }`;

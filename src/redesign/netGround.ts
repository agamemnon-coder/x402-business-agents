// The network ground for a page's header (20 Dec 2026, the owner approved the site's netGlobe look and asked for it on
// more pages): the network over a dotted Earth (src/ui/netGlobe.ts), placement "page", the Earth at the right of the
// header and the words at its left, as on Home's hero. One canvas per page, in the page's one <style> and one <script> (both hashed by the
// page's CSP, src/servers/dashboard.ts); no inline style attribute and no markup from a string.
//
// The motion rules are netGlobe's, and this module keeps them:
//   - no layout shift: the canvas is absolutely placed in a header whose size its words and the CSS alone set, so the
//     words stand where they are with or without script, and the canvas never takes a click;
//   - prefers-reduced-motion: one still frame, never a loop;
//   - 120 Hz friendly: requestAnimationFrame, capped to about a sixth of the main thread, no point allocated per frame;
//   - paused off screen (IntersectionObserver) and in a hidden tab (visibilitychange).
// Text on the page stays its own: the ground adds no words of its own beyond netGlobe's labels of Purser's mechanisms.
import { netScript } from "../ui/netGlobe.js";
import { esc } from "./ui.js";

/** The canvas's class: one per page. */
export const NET_GROUND_CLASS = "ng-c";

/** How bright the ground is: as on Home's hero; the words stand clear of the Earth, at the left. */
export const NET_GROUND_INTENSITY = 1;

/** The header's markup: the canvas, then the page's own hero inside the page's width. */
export function netGroundHtml(hero: string, label: string): string {
  return `<section class="ng-head" aria-label="${esc(label)}"><canvas class="${NET_GROUND_CLASS}" aria-hidden="true"></canvas><div class="wrap">${hero}</div></section>`;
}

/** The ground's style: full width under the header bar, faded out at the foot, sized by CSS only. */
export const NET_GROUND_CSS = `
/* The network ground (src/redesign/netGround.ts, src/ui/netGlobe.ts "page"): behind the header, never over a click. */
main section.ng-head { position: relative; isolation: isolate; overflow: hidden; min-height: min(640px, 78vh); display: grid; align-items: center; padding-bottom: clamp(16px, 3vw, 40px); }
canvas.${NET_GROUND_CLASS} { position: absolute; inset: 0; z-index: -1; display: block; width: 100%; height: 100%; pointer-events: none;
  -webkit-mask-image: linear-gradient(180deg, #000 74%, transparent); mask-image: linear-gradient(180deg, #000 74%, transparent); }
section.ng-head > .wrap { position: relative; width: 100%; }
/* The words keep to the left, clear of the Earth; a heading is a line or two, not a wall. */
.ng-head .sk-hero:not(.two) .sk-hero-t { max-width: min(720px, 62%); }
.ng-head .sk-hero h1 { font-size: clamp(40px, 5.2vw, 72px); }
/* A phone: the Earth sits under the words, faint. */
@media (max-width: 900px) { .ng-head .sk-hero:not(.two) .sk-hero-t { max-width: none; } canvas.${NET_GROUND_CLASS} { opacity: .55; } main section.ng-head { min-height: 0; } }
@media print { canvas.${NET_GROUND_CLASS} { display: none; } }
`;

/** The ground's script, for the page's one <script>. */
export const NET_GROUND_JS = netScript({ selector: `canvas.${NET_GROUND_CLASS}`, placement: "page", intensity: NET_GROUND_INTENSITY });

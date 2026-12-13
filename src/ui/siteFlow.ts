// The site's flow (12 Dec 2026, the owner, docs/design/site-motion-direction.md; 13 Dec 2026, after his reference video):
// thin headings with one italic accent word, the silk light behind the page (src/ui/silk.ts, which replaced the thin
// ribbons and the light-blue wipes: "they look like a weird ripple"), a soft fade and rise as each section comes into
// view, and one calm pilot invitation at the end of every page. Purser's own tokens only (navy, light blue): no new hue.
//
// Content is visible by default: a page without script, a full-page screenshot and a reader who asked for less motion all
// see every section as it is. Only once the reader scrolls is a section still below the screen given its fade and rise,
// just before it comes into view (IntersectionObserver). Under prefers-reduced-motion nothing moves: the silk is one still
// frame and nothing fades. Drawn on the page: one <canvas>, styles in the page's one <style>, the script in its one
// <script> (both hashed by the page's CSP; no inline style attribute, no markup from a string, so Trusted Types holds).
import { SILK_CSS, SILK_HTML, silkScript } from "./silk.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Where the pilot is asked for (the form on /business, as Home and /try link it). */
export const PILOT_HREF = "business#pilot";
export const PILOT_LINE = "Run this on your own invoices.";
export const PILOT_BUTTON = "Start a pilot";

/** The invitation every page of the flow ends with. */
export function pilotInviteHtml(href = PILOT_HREF): string {
  const [head, last] = splitLast(PILOT_LINE);
  return `<section class="sf-invite" aria-label="${esc(PILOT_BUTTON)}"><p class="sf-inv-line">${esc(head)}<em>${esc(last.word)}</em>${esc(last.tail)}</p><a class="btn primary big sf-pilot" href="${esc(href)}">${esc(PILOT_BUTTON)}<svg class="i" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg></a></section>`;
}

function splitLast(text: string): [string, { word: string; tail: string }] {
  const m = /^([\s\S]*\s)?(\S+?)([.!?…:]*)$/.exec(text);
  if (!m) return ["", { word: text, tail: "" }];
  return [m[1] ?? "", { word: m[2]!, tail: m[3] ?? "" }];
}

/**
 * One italic accent word per heading: the last word of each <h1> and <h2> whose content is plain text (a heading with
 * markup inside, or hidden from sight, is left as it is); its closing punctuation goes with it. The words do not change.
 */
export function accentHeadings(html: string): string {
  return html.replace(/<(h[12])(\s[^>]*)?>([^<]+)<\/\1>/g, (all, tag: string, attrs: string | undefined, inner: string) => {
    if (/\bclass="[^"]*\bvh\b/.test(attrs ?? "") || !/\S\s+\S/.test(inner.trim())) return all;
    const m = /^([\s\S]*\s)(\S+?)((?:[.!?…:]|&#39;|&quot;)*)(\s*)$/.exec(inner);
    if (!m) return all;
    return `<${tag}${attrs ?? ""}>${m[1]}<em class="sf-acc">${m[2]}${m[3]}</em>${m[4]}</${tag}>`;
  });
}

export const SITE_FLOW_HTML = SILK_HTML;

export const SITE_FLOW_CSS = `${SILK_CSS}
/* The site's flow (12-13 Dec 2026, docs/design/site-motion-direction.md): thin type, one accent, glass, Purser's blues. */
:root main :is(h1, h2) { font-weight: 300 !important; letter-spacing: -.03em; }
:root main :is(h1, h2) em.sf-acc, .sf-inv-line em { font-style: italic; font-weight: 300; color: var(--accent); padding-right: .04em; -webkit-text-fill-color: var(--accent); }
/* A section's soft fade and rise, played once as it comes into view after the reader has scrolled; never hidden before. */
@media (prefers-reduced-motion: no-preference) { main .sf-in { animation: sf-rise .9s cubic-bezier(.2, .7, .2, 1) both; } }
@keyframes sf-rise { from { opacity: 0; transform: translateY(26px); } to { opacity: 1; transform: none; } }
.sf-invite { max-width: 720px; margin: 56px auto 40px; padding: 30px 24px; border-radius: 24px; text-align: center; border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--glass-line, var(--border)));
  background: radial-gradient(120% 140% at 50% 0%, color-mix(in srgb, var(--accent) 12%, transparent), transparent 70%), var(--glass, var(--surface)); box-shadow: var(--hi, none), 0 24px 56px -36px var(--glow, transparent); }
.sf-inv-line { margin: 0 0 16px; font-size: clamp(22px, 2.6vw, 30px); font-weight: 300; letter-spacing: -.02em; color: var(--text); }
.sf-invite .sf-pilot { display: inline-flex; align-items: center; gap: 8px; text-decoration: none; }
@media (max-width: 640px) { .sf-invite { margin: 40px 16px 28px; padding: 24px 16px; } }
`;

/** The silk light (src/ui/silk.ts), and each section's fade and rise as it comes into view once the reader scrolls. */
export const SITE_FLOW_JS = `${silkScript({ selector: "canvas.silk", fade: "hero" })}
(function () {
  if (typeof document.querySelectorAll !== "function" || typeof addEventListener !== "function" || !("IntersectionObserver" in window)) return;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var parts = [].slice.call(document.querySelectorAll("main > section, main > .wrap > section, main section.pq")).slice(1);
  var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.remove("sf-wait"); e.target.classList.add("sf-in"); io.unobserve(e.target); } }); }, { rootMargin: "0px 0px 12% 0px" });
  // Armed by the first scroll, and only for what is then still below the screen: nothing in sight ever fades out. A
  // section held back is marked sf-wait (a page may keep its parts still until they play); it plays as it comes in.
  function arm() {
    removeEventListener("scroll", arm);
    parts.forEach(function (s) { if (s.getBoundingClientRect().top > innerHeight * 1.12) { s.classList.add("sf-wait"); io.observe(s); } });
  }
  addEventListener("scroll", arm, { passive: true });
})();`;

/** A page as it was before its accent words (for a check of a block's own markup inside the page). */
export const withoutAccent = (html: string): string => html.replace(/<em class="sf-acc">([^<]*)<\/em>/g, "$1");

// The site's flow (12 Dec 2026, the owner, docs/design/site-motion-direction.md): thin headings with one italic accent
// word, thin light-blue ribbons behind the page that move with the scroll, a soft light-blue wipe as each section comes
// into view, and one calm pilot invitation at the end of every page. Purser's own tokens only (navy, light blue): no
// new hue. Under prefers-reduced-motion nothing moves: the ribbons are drawn once and the wipes are not shown.
//
// Drawn on the page: one <canvas>, styles in the page's one <style>, the script in its one <script> (both hashed by the
// page's CSP; no inline style attribute, no markup from a string at run time, so Trusted Types holds). The ribbons have
// no animation loop of their own: a frame is drawn only when the page scrolls or resizes.
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Where the pilot is asked for (the form on /business, as Home and /try link it). */
export const PILOT_HREF = "business#pilot";
export const PILOT_LINE = "Run this on your own invoices.";
export const PILOT_BUTTON = "Start a pilot";

/** The invitation every page of the flow ends with. */
export function pilotInviteHtml(href = PILOT_HREF): string {
  const [head, last] = splitLast(PILOT_LINE);
  return `<section class="sf-invite" aria-label="${esc(PILOT_BUTTON)}"><p class="sf-inv-line">${esc(head)}<em>${esc(last.word)}</em>${esc(last.tail)}</p><a class="btn primary big sf-pilot" href="${esc(href)}" data-wipe>${esc(PILOT_BUTTON)}<svg class="i" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg></a></section>`;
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

export const SITE_FLOW_HTML = `<canvas class="sf-rb" aria-hidden="true"></canvas>`;

export const SITE_FLOW_CSS = `
/* The site's flow (12 Dec 2026, docs/design/site-motion-direction.md): thin type, one accent, glass, Purser's blues. */
canvas.sf-rb { position: fixed; inset: 0; width: 100%; height: 100%; z-index: -1; pointer-events: none; }
:root main :is(h1, h2) { font-weight: 300 !important; letter-spacing: -.03em; }
:root main :is(h1, h2) em.sf-acc, .sf-inv-line em { font-style: italic; font-weight: 300; color: var(--accent); padding-right: .04em; -webkit-text-fill-color: var(--accent); }
main .sf-wp { position: relative; }
main .sf-wp::before { content: ""; position: absolute; left: 0; right: 0; top: 0; height: 2px; pointer-events: none; opacity: 0;
  background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--accent) 70%, transparent) 45%, var(--accent) 50%, color-mix(in srgb, var(--accent) 70%, transparent) 55%, transparent);
  background-size: 40% 100%; background-repeat: no-repeat; background-position: -40% 0; }
@media (prefers-reduced-motion: no-preference) { main .sf-wp.sf-in::before { animation: sf-wipe 1.1s cubic-bezier(.65, 0, .25, 1) both; } }
@keyframes sf-wipe { 0% { opacity: 0; background-position: -40% 0; } 15% { opacity: 1; } 85% { opacity: 1; } 100% { opacity: 0; background-position: 140% 0; } }
.sf-invite { max-width: 720px; margin: 56px auto 40px; padding: 30px 24px; border-radius: 24px; text-align: center; border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--glass-line, var(--border)));
  background: radial-gradient(120% 140% at 50% 0%, color-mix(in srgb, var(--accent) 12%, transparent), transparent 70%), var(--glass, var(--surface)); box-shadow: var(--hi, none), 0 24px 56px -36px var(--glow, transparent); }
.sf-inv-line { margin: 0 0 16px; font-size: clamp(22px, 2.6vw, 30px); font-weight: 300; letter-spacing: -.02em; color: var(--text); }
.sf-invite .sf-pilot { display: inline-flex; align-items: center; gap: 8px; text-decoration: none; }
.sf-wipe { position: fixed; inset: 0; z-index: 90; pointer-events: none; transform: translateX(-110%);
  background: linear-gradient(100deg, transparent 0%, color-mix(in srgb, var(--accent) 22%, var(--bg)) 22%, color-mix(in srgb, var(--accent) 50%, var(--bg)) 50%, color-mix(in srgb, var(--accent) 22%, var(--bg)) 78%, transparent 100%); }
@media (prefers-reduced-motion: no-preference) { .sf-wipe.go { animation: sf-sweep .9s cubic-bezier(.65, 0, .25, 1) both; } }
@keyframes sf-sweep { from { transform: translateX(-110%); } to { transform: translateX(110%); } }
@media (max-width: 640px) { .sf-invite { margin: 40px 16px 28px; padding: 24px 16px; } }
@media print { canvas.sf-rb, .sf-wipe { display: none; } }
`;

/** The ribbons (drawn on scroll and resize only), the wipe of each section as it comes into view, the pilot's wipe. */
export const SITE_FLOW_JS = `(function () {
  if (typeof document.querySelectorAll !== "function" || typeof addEventListener !== "function") return;
  var calm = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var cv = document.querySelector("canvas.sf-rb");
  if (cv && cv.getContext) {
    var cx = cv.getContext("2d"), w = 0, h = 0, queued = false;
    var tone = function () { return (getComputedStyle(document.documentElement).getPropertyValue("--accent") || "#7cc4ff").trim() || "#7cc4ff"; };
    var size = function () { var d = Math.min(2, window.devicePixelRatio || 1); w = innerWidth; h = innerHeight; cv.width = Math.round(w * d); cv.height = Math.round(h * d); cx.setTransform(d, 0, 0, d, 0, 0); };
    var draw = function () {
      queued = false; cx.clearRect(0, 0, w, h); var c = tone(), y0 = calm ? 0 : scrollY, n = w < 600 ? 7 : 12;
      cx.globalCompositeOperation = "lighter"; cx.strokeStyle = c;
      for (var i = 0; i < n; i++) {
        var t = i / (n - 1), p = y0 / 1100 + t * 2.3, x = w * (0.06 + 0.88 * t);
        cx.beginPath(); cx.moveTo(x + Math.sin(p) * w * 0.1, -20);
        cx.bezierCurveTo(x + Math.sin(p + 1.1) * w * 0.2, h * 0.3, x + Math.cos(p + 0.6) * w * 0.16, h * 0.66, x + Math.sin(p + 2) * w * 0.12, h + 20);
        cx.globalAlpha = 0.03 + 0.025 * Math.sin(t * 3.1 + 1); cx.lineWidth = 6; cx.stroke(); cx.globalAlpha = 0.12; cx.lineWidth = 0.8; cx.stroke();
      }
      cx.globalAlpha = 1; cx.globalCompositeOperation = "source-over";
    };
    var ask = function () { if (!queued && !document.hidden) { queued = true; requestAnimationFrame(draw); } };
    size(); draw();
    addEventListener("resize", function () { size(); ask(); });
    if (!calm) addEventListener("scroll", ask, { passive: true });
  }
  if (!calm && "IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("sf-in"); io.unobserve(e.target); } }); }, { threshold: 0.12 });
    document.querySelectorAll("main > section, main > .wrap > section, main section.pq").forEach(function (s, i) { if (i > 0) { s.classList.add("sf-wp"); io.observe(s); } });
  }
  document.querySelectorAll("a[data-wipe]").forEach(function (a) {
    a.addEventListener("click", function (ev) {
      if (calm || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
      ev.preventDefault(); var href = a.getAttribute("href") || "";
      var band = document.createElement("div"); band.className = "sf-wipe go"; band.setAttribute("aria-hidden", "true"); document.body.appendChild(band);
      setTimeout(function () { location.href = href; }, 420);
    });
  });
})();`;

/** A page as it was before its accent words (for a check of a block's own markup inside the page). */
export const withoutAccent = (html: string): string => html.replace(/<em class="sf-acc">([^<]*)<\/em>/g, "$1");

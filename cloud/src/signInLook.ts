// Purser Cloud's landing: what a visitor sees at the cloud's address before signing in (sign-in, first run, a passkey's
// enrolment). 13 Dec 2026, Max: "make the cloud landing page cinematic", then, on the first try: "so busy again". So:
// the site's header, one headline, one line under it, the sign-in card, a quiet "Start a pilot" link and one line of
// three words; lots of navy space, the site's silk light (src/ui/silk.ts, unchanged) the only decoration, a soft glow
// behind the card. Only the look: the card, the passkey, the guest way and the session are cloud/src/console.ts
// signInView's, unchanged. No style attribute; the Dutch words are set as text when the person chose Dutch. Under
// prefers-reduced-motion the silk is one still frame.

import { SILK_CSS, SILK_HTML, silkScript } from "../../src/ui/silk.js";
import { t as tr } from "../../src/ui/i18n.js";
import { DESIGN_PARTNER_URL } from "../../src/config/brand.js";

/** The landing's words, English and Dutch (the English is the page's markup; the script sets the Dutch as text). */
export const LANDING_WORDS = {
  en: { h: "Agents pay. The CFO signs the exact terms.", sub: "Claude agents propose payments; above your limit, only your Face ID approves.", pilot: "Start a pilot", facts: "Test money · Face ID · Post-quantum" },
  nl: { h: "Agents betalen. De CFO tekent de exacte voorwaarden.", sub: "Claude-agents stellen betalingen voor; boven jouw limiet keurt alleen jouw Face ID goed.", pilot: "Start een pilot", facts: "Testgeld · Face ID · Post-quantum" },
} as const;
type WordKey = keyof typeof LANDING_WORDS.en;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const w = (k: WordKey, tag: string, cls: string) => `<${tag} class="${cls}" data-si="${k}">${esc(LANDING_WORDS.en[k])}</${tag}>`;

/** The landing: the name, the headline, one line, a quiet pilot link and three words; the silk behind the page. */
export const SIGNIN_HERO = `${SILK_HTML}<section class="hero" aria-labelledby="si-side-h"><div class="side">
<h2 id="si-side-h" data-t="cs.side.title">${tr("en", "cs.side.title")}</h2>
${w("h", "p", "si-h")}
${w("sub", "p", "si-sub")}
<p class="si-foot"><a class="si-pilot" href="${esc(DESIGN_PARTNER_URL)}" target="_blank" rel="noopener noreferrer" data-si="pilot">${esc(LANDING_WORDS.en.pilot)}</a><span class="si-facts" data-si="facts">${esc(LANDING_WORDS.en.facts)}</span></p>
</div></section>`;

export const SIGNIN_CSS = SILK_CSS + `
/* The landing (cloud/src/signInLook.ts): navy, the silk light, thin type, the preview as tilted glass. */
.signed-in canvas.silk { display: none; }
:root:has(> body.signed-out) { background: #020814; }
:root[data-theme] body.signed-out { background: transparent; }
.signed-out main { background: transparent; isolation: isolate; }
.signed-out .appbar .test { display: none; }
@media (min-width: 760px) { .signed-out .appbar { display: none; } }
.signed-out .hero { position: relative; isolation: isolate; display: flex; flex-direction: column; gap: 28px; border: 0; background: transparent; align-content: start; justify-items: start; }
.signed-out .hero::before { content: ""; position: absolute; z-index: -1; inset: -10% -40% 0 -10%; pointer-events: none;
  background: radial-gradient(40% 36% at 30% 12%, color-mix(in srgb, #5996f9 14%, transparent), transparent 70%), radial-gradient(50% 40% at 70% 90%, color-mix(in srgb, #6ea0ff 10%, transparent), transparent 75%); }
.signed-out .side { position: relative; z-index: 1; display: grid; justify-items: start; gap: 18px; max-width: 620px; margin: 0; padding: 0; }
.signed-out .side h2 { margin: 0; display: inline-flex; align-items: center; gap: 10px; font: 500 12px/1 Inter, system-ui, sans-serif; letter-spacing: .2em; text-transform: uppercase; color: #a8c6ff; background: none; -webkit-text-fill-color: currentColor; }
.signed-out .side h2::before { content: ""; width: 22px; height: 1px; background: linear-gradient(90deg, transparent, #6ea0ff); }
.signed-out .side p.si-h { margin: 0; max-width: 17ch; font-size: clamp(40px, 4.4vw, 66px); line-height: 1.02; font-weight: 300; letter-spacing: -.045em; color: #f3f7ff; text-wrap: balance;
  background: linear-gradient(180deg, #ffffff 35%, #a8c6ff); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; padding-bottom: .05em; }
.signed-out .side p.si-sub { margin: 0; max-width: 54ch; font-size: clamp(15px, 1.1vw, 17px); line-height: 1.6; font-weight: 400; color: #9fb0cf; }
.signed-out p.si-foot { margin: 14px 0 0; display: flex; flex-wrap: wrap; align-items: center; gap: 10px 22px; font-size: 13px; }
.signed-out a.si-pilot { color: #a8c6ff; text-decoration: none; border-bottom: 1px solid color-mix(in srgb, #a8c6ff 35%, transparent); padding-bottom: 2px; transition: color .2s ease, border-color .2s ease; }
.signed-out a.si-pilot:hover, .signed-out a.si-pilot:focus-visible { color: #fff; border-color: #fff; outline: none; }
.signed-out .si-facts { color: #6f7f9f; letter-spacing: .04em; }
/* The card, as glass, beside the scene: the sign-in itself is the console's (signInView). */
.signed-out main::before { content: ""; position: absolute; z-index: -1; inset: 0; pointer-events: none;
  background: radial-gradient(38% 42% at 50% 48%, color-mix(in srgb, #5996f9 26%, transparent), transparent 70%), radial-gradient(30% 30% at 62% 60%, color-mix(in srgb, #8b9dff 14%, transparent), transparent 70%); }
.signed-out .auth { position: relative; border-radius: 24px; padding: 38px 38px 28px; border: 1px solid color-mix(in srgb, #6ea0ff 24%, transparent);
  background: linear-gradient(180deg, color-mix(in srgb, #0f2142 82%, transparent), color-mix(in srgb, #071429 76%, transparent));
  -webkit-backdrop-filter: blur(22px) saturate(1.25); backdrop-filter: blur(22px) saturate(1.25);
  box-shadow: 0 40px 90px -40px rgba(2, 6, 20, .8), 0 0 0 1px color-mix(in srgb, #6ea0ff 7%, transparent), inset 0 1px 0 rgba(255, 255, 255, .07); }
.signed-out .auth::before { content: ""; position: absolute; left: 18%; right: 18%; top: -1px; height: 1px; background: linear-gradient(90deg, transparent, color-mix(in srgb, #6ea0ff 75%, #fff), transparent); }
.signed-out .auth h1 { margin: 0 0 22px; font-size: clamp(28px, 2.2vw, 34px); font-weight: 300 !important; letter-spacing: -.035em; }
.signed-out .auth label { font-weight: 500; font-size: 14px; }
.signed-out .auth .addr { min-height: 54px; border-radius: 14px; border-color: color-mix(in srgb, var(--accent) 32%, var(--border)); background: color-mix(in srgb, var(--bg) 55%, var(--surface)); }
.signed-out .auth .addr .field { min-height: 52px; font-size: 16px; background: transparent; }
.signed-out .auth .addr span { align-self: stretch; display: grid; place-items: center; padding: 0 16px; border-left: 1px solid var(--border); font-size: 15.5px; color: var(--text); }
.signed-out .auth .btn.primary.big { width: 100%; min-height: 54px; margin-top: 16px; border-radius: 14px; font-size: 16px; font-weight: 600; border: 0;
  background: var(--btn-bg, var(--accent)); color: var(--btn-ink, #fff); box-shadow: 0 16px 34px -14px color-mix(in srgb, var(--accent) 80%, transparent), inset 0 1px 0 rgba(255, 255, 255, .25); transition: transform .15s ease, box-shadow .15s ease, filter .15s ease; }
.signed-out .auth .btn.primary.big:hover:not(:disabled) { transform: translateY(-1px); filter: brightness(1.05); box-shadow: 0 20px 40px -14px color-mix(in srgb, var(--accent) 90%, transparent); }
.signed-out .auth .btn.primary.big:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 55%, transparent); outline-offset: 3px; }
.signed-out .auth .alt { margin: 16px 0 0; text-align: center; font-size: 14px; color: var(--muted); }
.signed-out .auth .alt a { font-weight: 600; }
.signed-out .auth .guest { margin-top: 16px; gap: 12px; }
.signed-out .auth .guest .btn.ghost { min-height: 50px; border-radius: 14px; font-size: 15px; font-weight: 500; background: color-mix(in srgb, var(--surface) 40%, transparent); border-color: color-mix(in srgb, var(--text) 18%, var(--border)); }
.signed-out .auth .guest .btn.ghost:hover:not(:disabled) { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 8%, transparent); }
.signed-out .auth .guest .gsub { font-size: 12.5px; }
/* Ask Purser floats at the bottom right: signed out it is the round mark only. */
.signed-out #pask-fab { padding: 0 7px; }
.signed-out #pask-fab .pask-t { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
/* A laptop or wider: the words on the left, centred in the height; the card on the right. */
@media (min-width: 1024px) {
  .signed-out .hero { justify-content: center; padding: 0 48px clamp(60px, 10vh, 120px) clamp(40px, 6vw, 110px); }
  .signed-out .auth { max-width: 420px; }
}
@media (max-width: 1023px) {
  .signed-out .hero::before { display: none; }
  .signed-out .hero { padding: 36px 22px 28px; min-height: 0; }
  .signed-out .side p.si-h { display: block; font-size: clamp(30px, 6.4vw, 44px); max-width: 16ch; }
}
@media (max-width: 640px) {
  .signed-out .hero { padding: 22px 16px 18px; }
  .signed-out .side { gap: 10px; }
  .signed-out .side p.si-h { font-size: 30px; }
  .signed-out .side p.si-sub, .signed-out .side p.si-foot { display: none; }
  .signed-out .auth { padding: 22px 18px 16px; border-radius: 20px; }
  .signed-out .auth h1 { font-size: 26px; margin-bottom: 10px; }
  .signed-out .auth .addr, .signed-out .auth .addr .field { min-height: 50px; }
  .signed-out .auth .btn.primary.big { min-height: 52px; margin-top: 12px; font-size: 16px; }
  .signed-out .auth .alt { margin-top: 10px; font-size: 14px; } .signed-out .auth .guest { margin-top: 10px; gap: 8px; }
  .signed-out .auth .guest .btn.ghost { min-height: 46px; }
}
/* 4K (Max, 21 Nov: "razor-sharp at 4K"): a larger measure on very wide screens, never a narrow column. */
@media (min-width: 1920px) { .signed-out .side { max-width: 820px; } .signed-out .auth { max-width: 560px; padding: 48px 48px 36px; } }
@media (min-width: 2400px) { .signed-out .side, .signed-out .auth { zoom: 1.3; } }
@media (min-width: 3200px) { .signed-out .side, .signed-out .auth { zoom: 1.65; } }
@media (prefers-reduced-motion: reduce) { .signed-out a.si-pilot, .signed-out .auth .btn.primary.big, .signed-out .auth .guest .btn.ghost { transition: none; } }
`;

/** The landing's script: the silk (moving only while signed out) and the Dutch words. */
export const SIGNIN_JS = silkScript({ selector: "canvas.silk", intensity: 1.1, moveWhile: "body.signed-out" }) + `
(function () {
  var N = ${JSON.stringify(LANDING_WORDS.nl).replace(/</g, "\\u003c")};
  if (L.lang === "nl") document.querySelectorAll("[data-si]").forEach(function (e) { var k = e.getAttribute("data-si"); if (N[k]) e.textContent = N[k]; });
})();`;

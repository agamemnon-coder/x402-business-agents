// Purser Cloud's landing: what a visitor sees at the cloud's address before signing in (sign-in, first run, a passkey's
// enrolment). 13 Dec 2026, Max: "make the cloud landing page cinematic", then "so busy again", then, of the live look:
// exactly that, nothing else. So: the site's header, the two words "Purser Cloud" large and thin on the left, the
// sign-in card on the right; behind them only the site's silk light (src/ui/silk.ts, unchanged) and a soft dotted
// horizon glow. Only the look: the card, the passkey, the guest way and the session are cloud/src/console.ts
// signInView's, unchanged. No style attribute; the name is the same in Dutch. Under prefers-reduced-motion the silk is
// one still frame.

import { SILK_CSS, SILK_HTML, silkScript } from "../../src/ui/silk.js";
import { t as tr } from "../../src/ui/i18n.js";

/** The landing: the name alone, large and thin; the silk and the horizon behind the page. */
export const SIGNIN_HERO = `${SILK_HTML}<section class="hero" aria-labelledby="si-side-h"><div class="side">
<h2 id="si-side-h" data-t="cs.side.title">${tr("en", "cs.side.title")}</h2>
</div></section>`;

export const SIGNIN_CSS = SILK_CSS + `
/* The landing (cloud/src/signInLook.ts): navy, the silk light, thin type, the preview as tilted glass. */
.signed-in canvas.silk { display: none; }
:root:has(> body.signed-out) { background: #020814; }
:root[data-theme] body.signed-out { background: transparent; }
.signed-out main { position: relative; background: transparent; isolation: isolate; }
.signed-out .appbar .test { display: none; }
@media (min-width: 760px) { .signed-out .appbar { display: none; } }
.signed-out .hero { position: relative; isolation: isolate; display: flex; flex-direction: column; gap: 28px; border: 0; background: transparent; align-content: start; justify-items: start; }
.signed-out .side { position: relative; z-index: 1; display: grid; justify-items: start; max-width: 720px; margin: 0; padding: 0; }
/* The wordmark: the two words, large and thin, white into ice. */
.signed-out .side h2 { margin: 0; font-size: clamp(56px, 7.4vw, 118px); line-height: .98; font-weight: 200 !important; letter-spacing: -.055em; color: #f3f7ff; text-transform: none; text-wrap: balance;
  background: linear-gradient(180deg, #ffffff 30%, #a8c6ff); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; padding-bottom: .06em; }
/* The soft dotted horizon: a field of fine points under a low arc of light, at the foot of the page. */
.signed-out main::after { content: ""; position: absolute; z-index: -1; left: 0; right: 0; bottom: 0; height: 52%; pointer-events: none;
  background: radial-gradient(circle, color-mix(in srgb, #7cc4ff 55%, transparent) .8px, transparent 1.2px) 0 0 / 18px 18px;
  -webkit-mask-image: radial-gradient(70% 90% at 50% 120%, #000 0%, rgba(0,0,0,.55) 45%, transparent 75%); mask-image: radial-gradient(70% 90% at 50% 120%, #000 0%, rgba(0,0,0,.55) 45%, transparent 75%); opacity: .55; }
/* The card, as glass, beside the scene: the sign-in itself is the console's (signInView). */
.signed-out main::before { content: ""; position: absolute; z-index: -1; left: 0; right: 0; bottom: 0; height: 60%; pointer-events: none;
  background: radial-gradient(60% 55% at 50% 112%, color-mix(in srgb, #5996f9 24%, transparent), color-mix(in srgb, #8b9dff 8%, transparent) 55%, transparent 75%); }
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
  .signed-out .hero { padding: 36px 22px 28px; min-height: 0; }
}
@media (max-width: 640px) {
  .signed-out .hero { padding: 22px 16px 18px; }
  .signed-out .side h2 { font-size: 44px; }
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
@media (prefers-reduced-motion: reduce) { .signed-out .auth .btn.primary.big, .signed-out .auth .guest .btn.ghost { transition: none; } }
`;

/** The landing's script: the silk, moving only while signed out. */
export const SIGNIN_JS = silkScript({ selector: "canvas.silk", intensity: 1.1, moveWhile: "body.signed-out" });

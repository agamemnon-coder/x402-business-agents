// Direction "Paper": the bills on your desk. The small ones leave by themselves; the big one stays until you take the pen.
// The pen is the site's own (src/ui/plate.ts), drawn on the same plane as the sheets.
import { FRAME_JUDGE_JS } from "../../src/ui/frameJudge.js";
import { PLATE_JS, PLATE_SHADERS } from "../../src/ui/plate.js";
import { BIG, BILLS, eur, LIMIT, T, tr, type Direction, type Lang } from "./kit.js";

const penJs = (): string => {
  const from = PLATE_JS.indexOf("const Pen = (() => {"), to = PLATE_JS.indexOf("/* THE SEAL", from);
  if (from < 0 || to < 0) throw new Error("the pen moved in src/ui/plate.ts");
  const { penVs, penFs, shadeFs } = PLATE_SHADERS;
  return `const PenKit = (() => {\n${PLATE_JS.slice(from, to)}\n  return { Pen, sh: ${JSON.stringify({ penVs, penFs, shadeFs })}, quill: ["M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z", "M16 8 2 22", "M17.5 15H9M20.2 10.5h-6.7"] };\n})();`;
};

const W = {
  sign: ["Sign here", "Teken hier"], label: ["Sign the bill of €1,850.00", "Teken de rekening van €1.850,00"], waits: ["Waits for you", "Wacht op jou"],
  limit: ["Your limit", "Jouw grens"],
  stage: ["An example: small bills leave a pile, paid. The bill of €1,850.00 stays until you sign it.", "Een voorbeeld: kleine rekeningen gaan betaald van de stapel. De rekening van €1.850,00 blijft liggen tot jij tekent."],
  yours: ["What you signed", "Wat jij tekende"], bank: ["What the bank gets", "Wat de bank krijgt"], same: ["The same. Paid.", "Hetzelfde. Betaald."], off: ["Not what you signed. Not paid.", "Niet wat jij tekende. Niet betaald."],
} as const;

const main = (lang: Lang): string => {
  const t = tr(lang), big = eur(BIG, lang);
  const sheet = (cls: string, who: string, extra = "") => `<div class="sh ${cls}"><p>${who}</p><b>${t(BILLS[11] as unknown as readonly string[])}</b><strong class="am">${big}</strong>${extra}</div>`;
  return `<section class="hero" id="hero"><canvas id="desk" aria-hidden="true"></canvas><div class="wrap"><div class="ht"><h1>${t(T.h1)}</h1><div class="acts"><a class="btn primary" href="/business#pilot">${t(T.pilot)}</a><p class="test">${t(T.test)}</p></div></div>
<div class="stage" id="stage"><div class="flat" id="flat"><b>${t(BILLS[11] as unknown as readonly string[])}</b><strong>${big}</strong><em>${t(W.waits)}</em><i></i></div><p class="vh">${t(W.stage)}</p><button type="button" id="sign" aria-label="${t(W.label)}"></button><a class="btn primary real" id="real" href="/try/full" hidden>${t(T.real)}</a></div></div></section>
<section class="sec one" id="one"><div class="wrap"><div class="ot"><h2>${t(T.one)}</h2><p class="big num" id="lim">€${LIMIT / 100}</p><p class="say" id="says" aria-live="polite"></p></div>
<div class="rack" id="rack"><label class="vh" for="range">${t(W.limit)}</label><input type="range" id="range" min="0" max="12" step="1" value="9"><div class="cards" id="cards" aria-hidden="true">${BILLS.map(([en, nl, c]) => `<div class="card3" data-c="${c}"><b>${t([en, nl])}</b><span>${eur(c, lang)}</span></div>`).join("")}<div class="tab3" id="tab"><span id="tabn">€500</span></div></div></div></div></section>
<section class="sec cent" id="cent"><div class="wrap"><div class="ct"><h2>${t(T.cent)}</h2><div class="acts"><button type="button" class="btn" id="add" data-more="${t(T.more)}" data-back="${t(T.back)}">${t(T.more)}</button></div><p class="say" id="cs" role="status" data-ok="${t(W.same)}" data-no="${t(W.off)}"></p></div>
<div class="light" id="light">${sheet("under", t(W.yours), '<svg viewBox="0 0 100 38" aria-hidden="true"><path id="mysig"/></svg>')}${sheet("over", t(W.bank))}</div></div></section>`;
};

const css = `
.hero .wrap { display: grid; grid-template-columns: minmax(0, 620px) minmax(0, 1fr); min-height: min(812px, calc(100vh - 88px)); }
.ht { position: relative; z-index: 2; align-self: center; padding-bottom: 60px; pointer-events: none; } .ht a { pointer-events: auto; }
#desk { position: absolute; left: 0; top: -88px; width: 100%; height: calc(100% + 88px); pointer-events: none; opacity: 0; transition: opacity .5s; } [data-gl] #desk { opacity: 1; }
.stage { position: relative; --R: 318px; left: 24px; } .stage #sign { position: absolute; left: 0; top: 0; width: 300px; height: 110px; transform-origin: 0 0; margin: 0; padding: 0; border: 0; background: none; cursor: none; touch-action: none; border-radius: 10px; -webkit-tap-highlight-color: transparent; }
html:not([data-gl]) #sign { cursor: pointer; }
/* The sheet before (or without) WebGL, in the drawing's own camera: 11 units away, leaning 40 degrees, turned 14. */
.flat { position: absolute; left: 50%; top: 50%; width: calc(var(--R) * 1.36); height: calc(var(--R) * 1.8); margin: calc(var(--R) * -.9) 0 0 calc(var(--R) * -.68); padding: calc(var(--R) * .11); background: #fbfdfd; color: #0b1c2c; transform: perspective(calc(var(--R) * 11)) rotateX(40deg) rotateZ(-14deg); box-shadow: 0 1px 0 #c3d0d4, 10px 34px 60px -10px rgb(9 40 52 / .32); }
[data-gl] .flat { visibility: hidden; } .flat b { display: block; font-size: calc(var(--R) * .1); } .flat strong { display: block; font-size: calc(var(--R) * .245); font-stretch: 112%; font-weight: 720 !important; letter-spacing: -.045em; line-height: 1.15; } .flat em { font-style: normal; font-weight: 640; color: #007f78; font-size: calc(var(--R) * .075); } .flat i { position: absolute; left: 8%; right: 8%; bottom: 14%; border-top: 2px solid #0b1c2c; }
.dry { position: absolute; inset: 0; width: 100%; height: 100%; } .dry path { fill: none; stroke: #0b1c2c; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round; } .real { position: absolute; left: 50%; bottom: 40px; transform: translateX(-50%); }
.no { color: var(--bad); } .say { margin: 18px 0 0; font-size: 23px; line-height: 1.35; font-weight: 560; min-height: 2.7em; white-space: pre-line; }
.one { overflow: clip; } .one .wrap { display: grid; grid-template-columns: minmax(0, 460px) minmax(0, 1fr); gap: 60px; align-items: center; } .num { margin-top: 44px; font-size: 96px; color: var(--teal); }
.rack { position: relative; height: 700px; perspective: 1900px; perspective-origin: 40% -20%; touch-action: pan-y; cursor: ns-resize; } .rack::after { content: ""; position: absolute; left: -60px; right: -60px; bottom: -160px; height: 290px; background: linear-gradient(transparent, var(--bg) 60%); pointer-events: none; } .rack input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; margin: 0; pointer-events: none; } .rack:has(input:focus-visible) { outline: 3px solid var(--teal); outline-offset: 8px; border-radius: 12px; }
.cards { position: absolute; left: 50%; bottom: 105px; width: 500px; height: 300px; margin-left: -250px; transform-style: preserve-3d; transform: rotateX(-19deg) rotateY(-24deg); }
.card3, .tab3 { position: absolute; left: 0; bottom: 0; width: 500px; height: 300px; border-radius: 12px; transform: translate3d(0, 0, calc((5.5 - var(--i)) * 62px)) rotateX(-9deg) translateY(var(--y, 0px)); transform-origin: 50% 100%; transition: transform .5s cubic-bezier(.2, 1.25, .4, 1), color .3s, background-color .3s; will-change: transform; }
.card3 { display: flex; justify-content: space-between; align-items: flex-start; padding: 12px 24px; background: linear-gradient(#fff, #dde7ea 46%, #cbd8dc); color: #0b1c2c; font-size: 19px; font-weight: 640; box-shadow: 0 -1px 0 #fff, 0 -8px 22px rgb(9 40 52 / .13); } .card3 span { font-weight: 680; }
${BILLS.map((_, i) => `.card3:nth-child(${i + 1}) { --i: ${i}; }`).join(" ")}
.card3.up { --y: -74px; } .card3:not(.up) { color: #46636c; }
.tab3 { --y: -40px; background: var(--teal); color: var(--bg); transition: transform .32s cubic-bezier(.2, .9, .3, 1); } .tab3 span { position: absolute; left: 190px; top: -44px; height: 46px; padding: 0 20px; display: grid; place-items: center; border-radius: 12px 12px 0 0; background: inherit; font-size: 22px; font-weight: 720; }
:root[data-theme="dark"] .card3 { background: linear-gradient(#e3edf0, #9fb3bd 40%, #5f7683); box-shadow: 0 -1px 0 #f4fafb, 0 -10px 26px rgb(0 0 0 / .4); }
.cent .wrap { display: grid; grid-template-columns: minmax(0, 520px) minmax(0, 1fr); gap: 60px; align-items: center; }
.light { position: relative; height: 620px; perspective: 2200px; } .sh { position: absolute; left: 50%; top: 50%; width: 470px; height: 560px; margin: -280px 0 0 -235px; padding: 42px 40px; border-radius: 3px; outline: 1px solid transparent; color: #0b1c2c; background: #fbfdfd; transition: transform 1s cubic-bezier(.3, .8, .2, 1), background-color .5s; } .sh p { margin: 0 0 120px; font-size: 18px; font-weight: 560; } .sh b { display: block; font-size: 24px; } .sh .am { display: block; font-size: 74px; font-weight: 720 !important; font-stretch: 112%; letter-spacing: -.045em; line-height: 1.2; }
.sh { transform: rotateX(8deg) rotateY(-16deg) rotateZ(2deg); box-shadow: 0 40px 70px -24px rgb(9 40 52 / .28); }
.over { transform: rotateX(8deg) rotateY(-16deg) rotateZ(7deg) translate3d(130px, 46px, 120px); } .on .under { transform: rotateX(4deg) rotateY(-9deg); } .on .over { transform: rotateX(4deg) rotateY(-9deg) translate3d(0, 0, 3px); background: rgb(251 253 253 / .0); box-shadow: none; } .on[data-fits="0"] .over { transform: rotateX(4deg) rotateY(-9deg) translate3d(0, 0, 3px); }
.on .over { mix-blend-mode: multiply; } .over p { text-align: right; } 
.sh .am i { text-align: center; min-width: .3em; } .over .am i:last-child { width: .655em; } .light[data-fits="0"] .over .am i:last-child { color: #c42f08; } .under .am i:last-child { transition: opacity .3s; } .light[data-fits="0"] .under .am i:last-child { opacity: .22; }
:root[data-theme="dark"] .under { background: #dfe9ed; } :root[data-theme="dark"] .sh { box-shadow: none; }
.sh svg { position: absolute; left: 40px; bottom: 50px; width: 300px; overflow: visible; } .sh path { fill: none; stroke: #0b1c2c; stroke-width: 1.1; stroke-linecap: round; stroke-linejoin: round; }
#rack { user-select: none; -webkit-user-select: none; }
@media (max-width: 1080px) { .hero .wrap, .one .wrap, .cent .wrap { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 820px) { .hero .wrap { min-height: 0; padding-top: 8px; } .ht { padding: 0; } .hero .acts { margin-top: 20px; } .stage { height: 500px; --R: 176px; left: 0; top: -14px; } #desk { top: -72px; height: calc(100% + 72px); } .real { bottom: 10px; }
.num { font-size: 64px; margin-top: 24px; } .one .wrap, .cent .wrap { gap: 20px; } .rack { height: 400px; } .rack::after { height: 230px; } .cards { transform: translateX(26px) scale(.54) rotateX(-19deg) rotateY(-22deg); transform-origin: 50% 100%; bottom: 20px; } .light { height: 420px; } .sh { zoom: .66; } }`;

export const paper: Direction = { name: "paper", css, main, scripts: ["common.client.js", "data.js", "paper.client.js"], data: () => `"use strict";\n${penJs()}\n${FRAME_JUDGE_JS}` };

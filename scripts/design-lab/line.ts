// Direction "Your line": you sign on the page, and your own line lifts off, runs to Amsterdam and over the globe to the
// supplier. The globe is engraved: lines of latitude that swell where there is land, from the site's own land data.
import { readFileSync } from "node:fs";
import { FRAME_JUDGE_JS } from "../../src/ui/frameJudge.js";
import { BIG, BILLS, eur, LIMIT, T, tr, type Direction, type Lang } from "./kit.js";

const W = {
  to: ["to New York", "naar New York"], sign: ["Sign here", "Teken hier"], label: ["Sign the payment of €1,850.00", "Teken de betaling van €1.850,00"],
  stage: ["An example: small payments leave Amsterdam by themselves. The payment of €1,850.00 waits until you sign it.", "Een voorbeeld: kleine betalingen vertrekken vanzelf uit Amsterdam. De betaling van €1.850,00 wacht tot jij tekent."],
  limit: ["Your limit", "Jouw grens"], ok: ["Your line holds. Paid.", "Jouw lijn houdt. Betaald."], no: ["Your line breaks. Not paid.", "Jouw lijn breekt. Niet betaald."],
} as const;

const main = (lang: Lang): string => {
  const t = tr(lang), big = eur(BIG, lang);
  return `<section class="hero" id="hero"><canvas id="globe" aria-hidden="true"></canvas><canvas id="thread" aria-hidden="true"></canvas><div class="wrap"><div class="ht"><h1>${t(T.h1)}</h1>
<div class="pay" id="pay"><p><strong>${big}</strong> <span>${t(W.to)}</span></p><button type="button" id="sign" aria-label="${t(W.label)}"><span id="hint">${t(W.sign)}</span></button></div>
<div class="acts"><a class="btn primary" href="/business#pilot">${t(T.pilot)}</a><a class="btn" id="real" href="/try/full" hidden>${t(T.real)}</a><p class="test">${t(T.test)}</p></div></div><p class="vh">${t(W.stage)}</p><div class="room" id="room"></div></div></section>
<section class="sec one" id="one"><div class="wrap"><h2>${t(T.one)}</h2><div class="scale" id="scale"><div class="axis"></div><div class="mine" id="minebar"></div>${BILLS.map(([en, nl, c]) => `<div class="dot" data-c="${c}"><i></i><b>${t([en, nl])}</b></div>`).join("")}<div class="knob" id="knob"><strong id="lim"></strong><i></i></div><label class="vh" for="range">${t(W.limit)}</label><input type="range" id="range" min="0" max="2000" step="50" value="${LIMIT / 100}"></div><div class="two"><p class="big" id="pays"></p><p class="big" id="signs2"></p></div></div></section>
<section class="sec cent" id="cent"><div class="wrap"><h2>${t(T.cent)}</h2><div class="proof"><p class="big huge" id="digits"></p><canvas id="mine" aria-hidden="true"></canvas></div><p class="verdict" id="verdict" role="status" data-ok="${t(W.ok)}" data-no="${t(W.no)}"></p><div class="acts"><button type="button" class="btn" id="add" data-more="${t(T.more)}" data-back="${t(T.back)}">${t(T.more)}</button></div></div></section>`;
};

const css = `
.hero { overflow: clip; } .hero .wrap { display: grid; grid-template-columns: minmax(0, 610px) minmax(0, 1fr); min-height: min(812px, calc(100vh - 88px)); }
.hero canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; pointer-events: none; } #globe { opacity: 0; transition: opacity .7s; } [data-live] #globe { opacity: 1; } #thread { z-index: 3; }
.ht { position: relative; z-index: 2; align-self: center; padding-bottom: 40px; } .room { position: relative; }
.pay { margin-top: 40px; max-width: 470px; } .pay p { margin: 0; font-size: 24px; } .pay strong { font-size: 34px; font-weight: 720 !important; font-stretch: 112%; letter-spacing: -.035em; } .pay span { font-weight: 560; }
#sign { position: relative; display: block; width: 100%; height: 130px; margin: 0; padding: 0; border: 0; border-bottom: 2px solid var(--text); background: none; cursor: crosshair; touch-action: none; -webkit-tap-highlight-color: transparent; color: var(--teal); } #hint { position: absolute; left: 0; bottom: 12px; font: 640 19px/1 var(--font); transition: opacity .2s; } .busy #hint { opacity: 0; } .hero .acts { margin-top: 30px; }
.scale { position: relative; height: 300px; margin-top: 70px; touch-action: pan-y; cursor: ew-resize; } .axis { position: absolute; left: 0; right: 0; top: 176px; height: 2px; background: var(--text); } .mine { position: absolute; left: 0; right: 0; top: 174px; height: 6px; background: var(--teal); transform-origin: 0 50%; border-radius: 3px; }
.scale input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; margin: 0; pointer-events: none; } .scale:has(input:focus-visible) { outline: 3px solid var(--teal); outline-offset: 8px; border-radius: 12px; }
.dot { position: absolute; top: 177px; width: 0; } .dot i { position: absolute; left: -9px; top: -9px; width: 18px; height: 18px; border-radius: 50%; background: var(--bg); border: 2.5px solid var(--text); transition: background-color .2s, border-color .2s, transform .3s; } .dot.paid i { background: var(--teal); border-color: var(--teal); transform: scale(.72); } .dot b { position: absolute; left: 0; top: 26px; transform: translateX(-50%); white-space: nowrap; font-size: 17px; transition: opacity .25s; } .dot.paid b { opacity: 0; }
.knob { position: absolute; left: 0; top: 177px; width: 0; will-change: transform; } .knob i { position: absolute; left: -20px; top: -20px; width: 40px; height: 40px; border-radius: 50%; background: var(--teal); box-shadow: 0 0 0 6px var(--bg), 0 14px 24px rgb(9 40 52 / .28); } .knob strong { position: absolute; left: 0; bottom: 42px; transform: translateX(-50%); font-size: 84px; font-weight: 720 !important; font-stretch: 112%; letter-spacing: -.045em; line-height: 1; color: var(--teal); }
.two { display: flex; justify-content: space-between; gap: 30px; } .two p { font-size: 38px; } .two p:first-child { color: var(--ok); }
.proof { position: relative; margin-top: 40px; } .huge { font-size: min(190px, 13vw); } .proof canvas { display: block; width: 760px; max-width: 100%; height: 230px; margin-top: 6px; pointer-events: none; }
.verdict { text-wrap: balance; margin: 14px 0 0; font-size: 30px; font-weight: 640; min-height: 1.5em; color: var(--ok); } .verdict.no { color: var(--bad); } #digits i.off { color: var(--bad); } .cent .acts { margin-top: 22px; }
.acts .test { flex-basis: 100%; } .dot.low b { display: none; }
#scale { user-select: none; -webkit-user-select: none; }
@media (max-width: 1080px) { .hero .wrap { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 820px) { .hero .wrap { min-height: 0; padding-top: 8px; } .ht { padding: 0; } .pay { margin-top: 22px; } #sign { height: 104px; } .hero .acts { margin-top: 20px; } .room { height: 330px; } .pay strong { font-size: 30px; } .pay p { font-size: 21px; }
.scale { height: 240px; margin-top: 40px; } .knob strong { font-size: 56px; } .two { gap: 10px; } .two p { font-size: 23px; white-space: nowrap; } .dot:not(:nth-of-type(14)) b { display: none; } .dot:nth-of-type(14) b { transform: translateX(-84%); } .huge { font-size: 15.4vw; } .proof canvas { height: 150px; margin-top: 6px; } .verdict { font-size: 22px; } }`;

const land = (): string => (JSON.parse(readFileSync(new URL("../security-visuals/land-mask.json", import.meta.url), "utf8")) as { rle: string }).rle;
export const line: Direction = { name: "line", css, main, scripts: ["common.client.js", "data.js", "line.client.js"], data: () => `"use strict";\nconst LAND = ${JSON.stringify(land())};\n${FRAME_JUDGE_JS}` };

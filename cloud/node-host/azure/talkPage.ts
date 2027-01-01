// The page of ./talk.ts: one moment at a time, on ink, edge to edge: ask, hear, your words, the answer. Its look is Purser's own
// (./officeLook.ts). Its policy lets in no script but its own under a nonce, and asks no address but this one: a voice goes out and
// comes back through this server, and is played from memory, so no rule had to be opened for it.
import { ICON_LINKS } from "../../src/brand.js";
import { OFFICE_CSS, officeJs, officeTokens } from "./officeLook.js";
import type { TalkOptions } from "./talk.js";
import { talkScript } from "./talkScript.js";
import { TALK, type TalkLang } from "./talkWords.js";

export const talkHeaders = (nonce: string, lang: TalkLang, voice: boolean): Record<string, string> => ({
  "content-type": "text/html; charset=utf-8", "content-language": lang, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-robots-tag": "noindex", "x-frame-options": "DENY",
  "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'`,
  "permissions-policy": `camera=(), microphone=(${voice ? "self" : ""}), geolocation=(), payment=(), usb=()`, "cross-origin-opener-policy": "same-origin",
});

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const CSS = `
body{min-height:100vh;display:flex;flex-direction:column}.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.tk-top{display:flex;align-items:center;gap:14px;min-height:72px;padding:12px clamp(22px,5vw,84px)}.tk-top>a:first-child{display:flex;align-items:center;gap:10px;color:var(--ink);text-decoration:none;font-weight:730;font-size:20px;letter-spacing:-.03em}.tk-top>a:first-child .of-i{width:32px;height:32px;padding:6px;border-radius:9px;background:var(--ink);color:var(--on)}.tk-top p{margin-left:auto;font-size:16px;font-weight:600;color:var(--soft)}.tk-top .of-link{font-size:16px}
#band{container-type:inline-size;display:grid;grid-template-columns:minmax(0,1.12fr) minmax(0,.88fr);align-items:center;gap:clamp(24px,5vw,80px);min-height:min(68vh,660px);padding-block:clamp(26px,4vw,56px)}
#band.one{grid-template-columns:minmax(0,1fr);min-height:min(56vh,520px)}#band>div{min-width:0}
#band .of-h{font-size:clamp(38px,min(6.4cqi,10.5vh),92px)}#band .of-h.mid{font-size:clamp(31px,min(4.6cqi,8vh),66px);line-height:1.06}#band .of-h.long{font-size:clamp(25px,min(3.3cqi,6vh),46px);line-height:1.14;letter-spacing:-.03em;font-stretch:104%}
#band .of-p{max-width:40ch}.tk-act{display:flex;flex-wrap:wrap;align-items:center;gap:14px 28px;margin-top:clamp(22px,3vw,38px)}.tk-q{margin-bottom:16px;font-size:clamp(17px,1.5cqi,21px);line-height:1.4;font-weight:560;color:var(--soft);overflow-wrap:anywhere}
.tk-hold{position:relative;justify-self:center;display:grid;place-items:center;width:min(100%,460px);aspect-ratio:1;margin-inline:auto}.tk-hold canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.tk-hold button{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;width:50%;aspect-ratio:1;padding:0 8px;border:0;border-radius:50%;background:#fff;color:#0b1c2c;font:700 clamp(17px,4.6cqi,21px)/1.15 "Mona Sans",system-ui,sans-serif;letter-spacing:-.02em;text-align:center;cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;transition:transform .16s,background .16s}.tk-hold button svg{width:46px;height:46px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.tk-hold button:hover{transform:scale(1.025)}.tk-hold.on button{background:var(--teal);color:#06211f;transform:scale(1.06)}.tk-hold.on button b{font-size:32px;letter-spacing:-.02em;font-stretch:100%}.tk-hold button:disabled{cursor:progress;transform:none}
.tk-hold .of-wait{max-width:none}.tk-under{margin-top:2px;text-align:center;font-size:16px;line-height:1.45;color:var(--soft);max-width:38ch;margin-inline:auto}
.tk-words{display:block;width:100%;margin:0;padding:0 0 10px;border:0;border-bottom:2px solid var(--edge);border-radius:0;background:none;color:var(--ink);font:730 clamp(31px,min(5cqi,8.6vh),70px)/1.06 "Mona Sans",system-ui,sans-serif;font-stretch:108%;letter-spacing:-.04em;resize:none;overflow:hidden;field-sizing:content;caret-color:var(--teal)}.tk-words:focus{outline:none;border-color:var(--teal)}
.tk-low{flex:1;width:100%;padding:clamp(26px,4vw,56px) clamp(22px,5vw,84px) 48px}.tk-type{display:flex;gap:12px;align-items:stretch;max-width:1180px}.tk-act .tk-type{flex:1 1 100%;max-width:860px}.tk-type label{flex:1;min-width:0}.tk-type input{width:100%;height:66px;padding:0 24px;border:2px solid var(--edge);border-radius:16px;background:var(--sheet);color:var(--ink);font:560 19px/1 "Mona Sans",system-ui,sans-serif;letter-spacing:-.01em}.tk-type input::placeholder{color:var(--soft);opacity:1}.tk-type .of-go{min-width:0}
.tk-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));max-width:1180px;gap:14px;margin-top:22px}.tk-tiles .of-tile{min-height:132px;gap:18px;cursor:pointer}.tk-tiles .of-tile.dark{background:var(--ink);color:var(--on)}.tk-tiles .of-tile:hover .of-i:last-child{transform:translateX(3px)}
.tk-ans{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:clamp(28px,5vw,84px);max-width:1400px;margin-bottom:44px}.tk-ans h2{margin-bottom:14px;font-size:22px;font-weight:710;letter-spacing:-.03em}.tk-text{font-size:clamp(19px,1.6vw,23px);line-height:1.5;letter-spacing:-.012em;overflow-wrap:anywhere}.tk-text p+p{margin-top:14px}
.tk-rows{margin:4px 0 18px;border-radius:18px;background:var(--sheet);box-shadow:inset 0 0 0 2px var(--line);overflow:hidden}.tk-rows li{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:2px 22px;padding:17px 22px}.tk-rows li+li{border-top:2px solid var(--line)}.tk-rows b{font-size:20px;font-weight:690;letter-spacing:-.025em;overflow-wrap:anywhere}.tk-rows .n{font-size:23px;font-weight:720;letter-spacing:-.04em;white-space:nowrap}.tk-rows span:not(.n){flex-basis:100%;font-size:16.5px;color:var(--soft);line-height:1.4}
.tk-ref{color:var(--link);font-size:.74em;font-weight:680;text-decoration:none;vertical-align:.18em;padding:0 .12em}.tk-ref:hover{text-decoration:underline}.tk-src{margin-top:26px}.tk-src a{display:flex;gap:10px;padding:9px 0;color:var(--ink);font-size:17px;font-weight:600;text-underline-offset:4px;text-decoration-thickness:1px}.tk-who{margin-top:24px;font-size:16px;line-height:1.5;color:var(--soft);max-width:46ch}
.tk-now{transition:opacity .2s}.tk-paper{justify-self:center;width:min(100%,400px)}.tk-paper .of-pi{min-height:96cqi}.tk-paper footer .of-mk{padding:0;margin:0;background:none;box-shadow:none}.tk-now.busy .tk-act{visibility:hidden}.tk-line{display:flex;gap:7px;margin-top:26px}.tk-line i{flex:1;max-width:56px;height:5px;border-radius:3px;background:var(--edge)}.tk-line i.did{background:var(--ink)}.tk-line i.now{background:var(--teal)}
.tk-foot{padding:0 clamp(22px,5vw,84px) 30px;font-size:16px;color:var(--soft)}#over{position:fixed;left:50%;bottom:24px;translate:-50% 0;z-index:9;width:max-content;max-width:min(92vw,560px);padding:15px 22px;border-radius:14px;background:var(--ink);color:var(--on);font-size:17px;font-weight:600;box-shadow:0 0 0 1.5px var(--edge),0 20px 40px -18px rgba(11,28,44,.6)}
@media(max-width:860px){#band{grid-template-columns:minmax(0,1fr);min-height:0;gap:22px;padding-block:26px 30px}.tk-hold{width:min(88cqi,340px)}.tk-tiles{grid-template-columns:1fr}.tk-tiles .of-tile{min-height:0;gap:16px}.tk-tiles .of-tile>span{position:static}.tk-ans{grid-template-columns:minmax(0,1fr);margin-bottom:34px}.tk-top{min-height:60px;gap:10px}.tk-top p{font-size:15px}.tk-type .of-go span{display:none}.tk-type .of-go{padding:0 22px}.tk-paper{width:min(100%,330px)}}
@media(max-width:380px){.tk-hold button{width:60%}.tk-hold button svg{width:34px;height:34px}.tk-hold button{gap:5px;font-size:16.5px}.tk-top p{display:none}.tk-top .of-link{margin-left:auto}}
@media(max-width:860px) and (max-height:760px){.tk-hold{width:min(76cqi,280px)}}
@media(prefers-reduced-motion:reduce){.tk-hold button{transition:none}.tk-hold button:hover,.tk-hold.on button{transform:none}}
@media(forced-colors:active){.tk-hold button{border:3px solid}.tk-rows,.tk-type input{border:1px solid}.tk-line i{border:1px solid}.tk-line i.now{background:Highlight}}`;

export function talkPage(o: TalkOptions & { lang: TalkLang; nonce: string }): string {
  const w = TALK[o.lang], other = o.lang === "nl" ? "en" : "nl";
  return `<!doctype html><html lang="${o.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark">${ICON_LINKS}<title>${esc(w.title)}</title><style nonce="${o.nonce}">${officeTokens(true)}${OFFICE_CSS}${CSS}</style></head>
<body><header class="tk-top"><a href="/" id="home">Purser</a><p id="whose">${esc(w.demo)}</p><a class="of-link" href="?lang=${other}" lang="${other}" hreflang="${other}">${other === "nl" ? "Nederlands" : "English"}</a></header>
<main id="main"><section class="of-band" id="band" data-theme="dark"><div><h1 class="of-h">${esc(o.voice ? w.h1 : w.h1_typed)}</h1><p class="of-p">${esc(w.noscript)}</p></div></section><div class="tk-low" id="low"></div></main>
<footer class="tk-foot">${esc(w.foot)}</footer><p class="vh" role="status" id="say"></p><p id="over" role="alert" hidden></p>
<script nonce="${o.nonce}">${officeJs(["users", "circle-help", "wallet", "receipt", "octagon-x", "shield-check", "external-link", "undo-2", "circle-pause", "play", "smartphone", "scan-face"])}${talkScript(o)}</script></body></html>`;
}

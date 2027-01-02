// The picture on the page about the sandbox (./aboutPage.ts): the server in the middle, what brings it work on one side, what guards and
// keeps on the other, each with whether it is on here now. In the middle one made-up invoice goes its way, and the parts it meets light up
// with it. Drawn by the page's own style alone: no script, no picture file. It says that it is an example, it can be stopped, and for
// somebody whose device asks for no motion it stands still with every step done. A phone shows only what is on: the rest is in the list below. Nothing in it is a payment of anybody's.
import { FAMILY } from "../../../src/ui/family.js";
import { ICONS } from "../../../src/ui/icons.js";
import type { AboutState, PartName } from "./about.js";

type Lang = "en" | "nl";
/** Where the invoice is when a part has something to do with it; null: always, or beside it. */
type Step = 0 | 1 | 2 | 3 | 4 | null;
const SIDES: readonly (readonly [PartName | "person", string, Step])[][] = [
  [["person", "users", 0], ["mail", "receipt", 0], ["m365", "layout-dashboard", 0], ["events", "zap", 0], ["teams", "presentation", 2], ["copilot", "circle-help", null], ["ask", "info", null], ["speech", "smartphone", null]],
  [["readers", "sparkles", 1], ["shield", "shield-check", 1], ["translate", "file-check", null], ["auditCopy", "file-lock-2", 3], ["evidence", "circle-check", 4], ["backup", "database", 4], ["vault", "lock", null], ["monitor", "triangle-alert", null], ["sentinel", "shield-alert", null], ["defence", "circle-dot", null], ["load", "arrow-left-right", null], ["fraudlab", "bot", null]],
];
const W = {
  en: {
    sides: ["Brings it work", "Guards and keeps"], person: ["A person", "Any browser"], server: "The Purser server", here: "On a machine of our own", paper: "Invoice", example: "An example that goes round. No payment happens in it.", stop: "Stop the picture",
    steps: ["Came in", "Checked", "Signed by a person", "Paid once", "Kept"], on: "on", off: "off", bad: "needs a look, see below",
  },
  nl: {
    sides: ["Brengt werk", "Bewaakt en bewaart"], person: ["Een mens", "Elke browser"], server: "De Purser-server", here: "Op een eigen machine", paper: "Factuur", example: "Een voorbeeld dat rondgaat. Er gebeurt geen betaling in.", stop: "Zet het beeld stil",
    steps: ["Binnengekomen", "Gecontroleerd", "Door een mens getekend", "Eén keer betaald", "Bewaard"], on: "aan", off: "uit", bad: "vraagt aandacht, zie onder",
  },
} as const;

const svg = (name: string): string => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]!.map(([shape, a]) => `<${shape} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("")}</svg>`;

/** `about`: a part's name and whose service it uses, as the rest of the page has them; `bad`: it is on, and not as it should be. */
export function mapOf(l: Lang, s: AboutState, about: (n: PartName) => { name: string; uses: readonly string[]; bad: boolean }): string {
  const w = W[l];
  const node = ([n, icon, step]: readonly [PartName | "person", string, Step]): string => {
    const p = n === "person" ? null : s.parts.find((x) => x.name === n)!, t = n === "person" ? { name: w.person[0], uses: [w.person[1]], bad: false } : about(n), works = !p || (p.on && !!p.started);
    // Readers that are on and that nobody asks yet read no invoice: they do not light up with one.
    const idle = typeof p?.life === "object" && !!p.life && "asked" in p.life && !p.life.asked;
    const is = !p || (works && !t.bad) ? "on" : p.on ? "bad" : "off";
    return `<li class="n is-${is}${works && !idle && step !== null ? ` at${step}` : ""}"><i class="wire"></i><i class="bus"></i>${works && !idle && step !== null ? `<i class="go"></i>` : ""}${svg(icon)}<span><b>${t.name}</b><small>${t.uses.join(", ")}</small></span><em>${w[is]}</em></li>`;
  };
  return `<div class="map"><div class="side in"><p>${w.sides[0]}</p><ul>${SIDES[0]!.map(node).join("")}</ul></div>
<div class="srv"><p><b>${w.server}</b><small>${s.on_azure ? "Azure Container Apps, Azure Files" : w.here}</small></p><div class="paper"><b>${w.paper}</b><i class="l1"></i><i class="l2"></i><ol>${w.steps.map((x, i) => `<li class="t${i}">${svg("check")}${x}</li>`).join("")}</ol></div><p class="eg">${w.example}</p><label><input type="checkbox">${w.stop}</label></div>
<div class="side out"><p>${w.sides[1]}</p><ul>${SIDES[1]!.map(node).join("")}</ul></div></div>`;
}

const ROUND = 17, STEP = 3, pct = (seconds: number): string => `${Math.round((seconds / ROUND) * 1000) / 10}%`;
const L = FAMILY.light;
export const MAP_CSS = `
.map{display:grid;grid-template-columns:minmax(0,1fr) 300px minmax(0,1fr);gap:0 72px;margin:40px 0 0}
.map p{max-width:none}.map ul,.map ol{list-style:none;margin:0;padding:0}.map svg{fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;flex:none}
.side{display:flex;flex-direction:column}.side>p{font-weight:600;font-size:18px;margin:0 0 12px}.side.out>p{text-align:right}.side>ul{flex:1;display:grid;grid-auto-rows:minmax(66px,1fr);gap:10px}
.n{position:relative;display:flex;align-items:center;gap:13px;padding:9px 14px;border:1.5px solid var(--edge);border-radius:12px;background:var(--sheet)}
.n>svg{width:23px;height:23px;color:var(--teal-t)}.n>span{flex:1;min-width:0}.n b{display:block;font-weight:600;font-size:16px;line-height:1.3}.n small{display:block;font-size:14.5px;line-height:1.3;color:var(--soft)}
.n em{font-style:normal;font-weight:600;font-size:15px;color:var(--teal-t);max-width:9ch;text-align:right;line-height:1.2}
.n.is-off{border:1.5px dashed var(--line);background:none}.n.is-off b,.n.is-off em,.n.is-off>svg{color:var(--soft);font-weight:500}.n.is-bad{border-color:var(--red)}.n.is-bad em,.n.is-bad>svg{color:var(--red)}
.wire,.bus,.go{position:absolute;pointer-events:none}.wire{top:calc(50% - 1px);left:100%;width:36px;border-top:1.5px solid var(--edge)}.bus{left:calc(100% + 35px);top:-12px;bottom:-12px;border-left:1.5px solid var(--edge)}
.n:first-child .bus{top:50%}.n:last-child .bus{bottom:50%}.out .wire{left:auto;right:100%}.out .bus{left:auto;right:calc(100% + 35px)}.is-off .wire{border-top-style:dashed;border-color:var(--line)}
.go{top:calc(50% - 5px);left:100%;width:9px;height:9px;border-radius:50%;background:var(--teal);opacity:0}.out .go{left:-37px}
.srv{position:relative;align-self:stretch;display:flex;flex-direction:column;justify-content:center;gap:18px;padding:26px 24px;border-radius:18px;background:${L.ink};color:${L.on};text-align:center}
@media(prefers-color-scheme:dark){.srv{background:var(--tint);box-shadow:inset 0 0 0 1.5px var(--edge)}}
.srv::before,.srv::after{content:"";position:absolute;top:50%;width:37px;border-top:1.5px solid var(--edge)}.srv::before{right:100%}.srv::after{left:100%}
.srv>p b{display:block;font-weight:600;font-size:20px;letter-spacing:-.01em}.srv>p small{font-size:15px}.srv .eg{font-size:15px;line-height:1.4}
.paper{background:${L.sheet};color:${L.ink};border-radius:6px;padding:20px 20px 22px;text-align:left}.paper>b{font-weight:600;font-size:19px}.paper>i{display:block;height:7px;border-radius:4px;background:${L.tint};margin-top:9px}.paper .l1{width:72%}.paper .l2{width:46%}
.paper ol{margin-top:20px;display:grid;gap:13px}.paper li{display:flex;align-items:center;gap:11px;font-weight:600;font-size:16px;line-height:1.25}.paper svg{width:26px;height:26px;padding:4px;border-radius:50%;background:${L.teal};color:${L.sheet};stroke-width:3}
.srv label{display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:44px;font-size:16px;font-weight:600;cursor:pointer}.srv input{width:20px;height:20px;margin:0;accent-color:${FAMILY.dark.teal}}.srv input:focus-visible{outline:3px solid ${FAMILY.dark.teal};outline-offset:3px}
@media(prefers-reduced-motion:no-preference){
.paper li,.paper li svg{animation:${ROUND}s linear infinite}${[0, 1, 2, 3, 4].map((i) => `.t${i}{animation-name:word${i}!important}.t${i} svg{animation-name:tick${i}!important}`).join("")}
${[0, 1, 2, 3, 4].map((i) => { const at = pct(i * STEP + 0.9), done = pct(i * STEP + 1.2); return `@keyframes word${i}{0%,${at}{color:${L.soft};font-weight:400}${done},96%{color:${L.ink};font-weight:600}100%{color:${L.soft};font-weight:400}}@keyframes tick${i}{0%,${at}{background:${L.tint};color:${L.tint};transform:scale(.8)}${done}{transform:scale(1.18)}${pct(i * STEP + 1.5)},96%{background:${L.teal};color:${L.sheet};transform:none}100%{background:${L.tint};color:${L.tint};transform:scale(.8)}}`; }).join("\n")}
${[0, 1, 2, 3, 4].map((i) => `.at${i}{animation:lit ${ROUND}s linear ${i * STEP}s infinite}.at${i} .go{animation:go ${ROUND}s linear ${i * STEP}s infinite}`).join("")}
@keyframes lit{0%,${pct(2.4)}{border-color:var(--teal);box-shadow:0 0 0 3px var(--tint)}${pct(2.9)},100%{border-color:var(--edge);box-shadow:none}}
@keyframes go{0%{opacity:1;transform:none}${pct(0.9)}{opacity:1;transform:translateX(32px)}${pct(1)},100%{opacity:0;transform:translateX(32px)}}
.out .go{animation-direction:normal}.map:has(input:checked) *{animation-play-state:paused!important}}
@media(prefers-reduced-motion:reduce){.srv label{display:none}}
@media(max-width:1000px){.map{grid-template-columns:minmax(0,1fr);gap:34px 0}.wire,.bus,.go{display:none}.side>ul{grid-template-columns:1fr 1fr}.side.out>p{text-align:left}.srv{padding:26px}.srv::before{right:auto;left:50%;top:-34px;width:0;height:34px;border-top:0;border-left:1.5px solid var(--edge)}.srv::after{top:100%;left:50%;width:0;height:22px;border-top:0;border-left:1.5px solid var(--edge)}.paper{width:min(300px,100%);margin:0 auto}}
@media(max-width:700px){.side>ul{grid-template-columns:minmax(0,1fr);grid-auto-rows:auto;gap:8px}.n{min-height:58px}.n.is-off{display:none}}
@media(forced-colors:active){.paper svg{stroke:CanvasText}}`;

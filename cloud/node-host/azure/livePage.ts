// The stage on the page about the sandbox (./aboutPage.ts), where the picture of the parts stands without it (./aboutMap.ts). It is the
// portal's own live check (../../src/consoleLive.ts) for somebody without an account, made of the parts all of Purser's screens
// outside the portal are made of (./officeLook.ts): the words on one side, with the outcome in one huge line; the paper on the other,
// with what was read and what was wrong marked where it stands. The server writes it at rest; ./liveScript.ts makes it move, with
// what the server answers and nothing else. Without a script it says so, and the rest of the page is as it is. A service of Azure's
// that is off has no place on the way.
import { FAMILY, OLDER } from "../../../src/ui/family.js";
import { ICONS } from "../../../src/ui/icons.js";
import type { AboutState, PartName } from "./about.js";
import type { LiveOnPage } from "./live.js";
import { LIVE } from "./liveWords.js";
import { OFFICE_CSS, officeTokens } from "./officeLook.js";

type Lang = "en" | "nl";
type About = (n: PartName) => { name: string; uses: readonly string[] };
const icon = (name: string): string => `<svg class="of-i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]!.map(([shape, a]) => `<${shape} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("")}</svg>`;
const works = (s: AboutState, n: PartName): boolean => { const p = s.parts.find((x) => x.name === n)!; return p.on && !!p.started; };
const ON_THE_WAY: readonly PartName[] = ["readers", "shield", "auditCopy"];

/** `under`: another part stands at the head of the page (./openCompanyPage.ts), so this is not its first heading. */
export function liveStage(l: Lang, s: AboutState, live: LiveOnPage, about: About, under = false): string {
  const w = LIVE[l], uses = (n: PartName): string => about(n).uses.join(", ");
  const step = (k: string, name: string, title: string, by: string, more = ""): string => `<li data-s="${k}"${more} hidden><span class="of-d">${icon(name)}</span><div><b>${title}</b><p><em>${by}</em> <span class="res"></span></p></div><time></time></li>`;
  const steps = [step("in", "receipt", w.steps.in, s.on_azure ? "Azure Container Apps" : w.here, s.on_azure ? ' data-az="1"' : ""), step("read", "sparkles", w.steps.read, w.code, works(s, "readers") ? ` data-ai="${about("readers").uses[0]!}"` : ""), step("checks", "file-check", w.steps.checks, w.code),
    ...(works(s, "shield") ? [step("shield", "shield-check", w.steps.shield, uses("shield"))] : []), ...(works(s, "auditCopy") ? [step("copy", "file-lock-2", w.steps.copy, uses("auditCopy"))] : [])];
  return `<section class="lv" id="live" aria-labelledby="lv-h" data-now="idle"${live.no ? ` data-no="${live.no}"` : ""}>
<div class="lv-t"><${under ? "h2" : "h1"} class="of-h" id="lv-h" tabindex="-1">${w.h}</${under ? "h2" : "h1"}><p class="of-p">${w.p}</p><p class="vh" role="status"></p><noscript><p class="lv-no">${w.no_script}</p></noscript><p class="lv-no" role="alert"${live.no ? `>${w.no[live.no]}` : " hidden>"}</p>
<div class="lv-c"></div><div class="lv-x"></div><ol class="lv-l">${steps.join("")}</ol><div class="lv-e"><p class="lv-m" hidden><b></b> <span></span></p><div class="lv-go"></div></div></div>
<div class="lv-w"><div class="lv-d"></div></div></section>`;
}

/** The outcome of today's, from the first one on, in large figures; and what else is on here. */
export function liveUnder(l: Lang, s: AboutState, live: LiveOnPage, about: About): string {
  const w = LIVE[l], f = live.today?.forged, h = live.today?.honest, also = s.parts.filter((p) => works(s, p.name) && !ON_THE_WAY.includes(p.name)).map((p) => about(p.name).name);
  const n = (k: string, v: number, word: string, always: boolean): string => `<li data-n="${k}"${always || v ? "" : " hidden"}><b>${v}</b><span>${word}</span></li>`;
  return `<div class="lv-day"${f && h && f.sent + h.sent ? "" : " hidden"}><h2>${w.today.h}</h2><ul data-of="forged">${n("sent", f?.sent ?? 0, w.today.forged, true)}${n("stopped", (f?.right ?? 0) + (f?.other ?? 0), w.today.stopped, true)}${n("other", f?.other ?? 0, w.today.other, false)}${n("wrong", f?.wrong ?? 0, w.today.through, true)}${n("unknown", f?.unknown ?? 0, w.today.unknown, false)}</ul>
<ul data-of="honest">${n("sent", h?.sent ?? 0, w.today.honest, true)}${n("wrong", h?.wrong ?? 0, w.today.held, true)}${n("unknown", h?.unknown ?? 0, w.today.unknown, false)}</ul></div>
${also.length ? `<p class="lv-also">${w.also} ${also.map((x) => `<b>${x}</b>`).join(", ")}.</p>` : ""}`;
}

/** Before the page's own style, which is written over it where the two meet. */
export const LOOK_CSS = `${officeTokens(true)}${OFFICE_CSS}`;
const D = FAMILY.dark;
export const NIGHT = OLDER.site.light.night;
/** The stage is the ink band of ./officeLook.ts, edge to edge, by day and by night, and the paper on it stays white. Here: the names this page has for the same colours. */
export const LIVE_CSS = `
.band{--ground:${NIGHT};--tint:${D.tint};--sheet:#0f2133;--line:#2b4157;--rim:#2b4157;--ink-2:${D.ink2};--teal-t:${D.tealText};padding:0}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
main.full{max-width:none;padding:0}.col{max-width:1328px;margin:0 auto;padding:0 clamp(20px,5vw,64px)}main.full>.band>.col{padding-top:18px}main.full>.col:last-child{padding-bottom:72px}
.lv{container-type:inline-size;max-width:1328px;margin:0 auto;padding:0 clamp(20px,5vw,64px);display:grid;grid-template-columns:minmax(0,50fr) minmax(0,46fr);gap:0 clamp(36px,5cqi,84px);min-height:min(calc(100dvh - 66px),860px);align-items:start;scroll-margin-top:0}
.lv-t{padding:clamp(18px,6vh,64px) 0 26px;min-width:0}.lv p{max-width:none}.lv .of-h{margin:0;max-width:none}.lv .of-p{margin:18px 0 0;max-width:38ch;color:var(--ink-2)}.lv .of-p:empty{display:none}
.lv-no{margin:18px 0 0;font-size:18px;font-weight:600;line-height:1.4;max-width:40ch!important}
.lv-c{display:grid;grid-template-columns:1fr 1fr;gap:14px;max-width:620px}.lv-c:not(:empty){margin-top:clamp(20px,4vh,40px)}.lv-c .of-tile{min-height:164px;gap:22px}.lv-c .of-tile:disabled{cursor:default;opacity:.5}
.lv-x:not(:empty){margin-top:clamp(16px,2.6vh,26px);max-width:600px}.lv-x .of-pair{grid-template-columns:1fr 1fr}.lv-x .of-side{min-height:112px;gap:8px;padding:14px 18px 15px}.lv-x .of-side b{font-size:clamp(23px,2.5cqi,33px);margin:0}.lv-x .of-side b.long{font-size:clamp(17px,1.6cqi,21px)}
.lv-l{list-style:none;margin:clamp(12px,2.4vh,26px) 0 0;padding:0;max-width:600px}[data-now=idle] .lv-l{display:none}.lv-l>li{display:grid;grid-template-columns:34px minmax(0,1fr) auto;gap:0 14px;align-items:center;padding:5px 0}
.lv-l b{display:block;font-size:18.5px;line-height:1.25;font-weight:660;letter-spacing:-.015em}.lv-l p{margin:0;font-size:16px;line-height:1.35;color:var(--soft)}.lv-l em{font-style:normal}.lv-l em::after{content:" \\00b7";color:var(--soft);font-weight:400}.lv-l .az em{font-weight:640;color:var(--link)}.lv-l .az>.of-d{background:var(--teal);color:var(--sheet)}.lv-l .stop>.of-d{background:var(--red)}.lv-l .code>.of-d{background:var(--ink);color:var(--on)}.res .rest{display:inline-block}.res b .rest{display:inline}.res b{display:inline;font-size:inherit;font-weight:640;letter-spacing:0;color:var(--red)}
.lv-l time{font-size:22px;font-weight:700;letter-spacing:-.03em}.lv-l time span,.lv-m span{font-weight:500;font-size:16px;letter-spacing:0;color:var(--soft);margin-left:4px}
.lv-e{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 24px;margin-top:12px;max-width:600px}[data-now=end] .lv-e{padding-top:16px;border-top:2px solid var(--ink)}.lv-m{display:flex;align-items:baseline;gap:8px}.lv-m b{font-size:clamp(32px,3.4cqi,46px);line-height:1.05;font-weight:730;font-stretch:112%;letter-spacing:-.045em;white-space:nowrap}.lv-go .of-go{min-width:min(236px,100%);min-height:62px}@media(min-width:861px){.lv-e{flex-wrap:nowrap}.lv-go{flex:none}.lv-m span{white-space:pre-line;line-height:1.22}}
.lv-w{padding:clamp(14px,3.4vh,40px) 12px 40px 0;min-width:0}.lv-d{position:relative;max-width:min(520px,66vh);margin-left:auto;margin-right:auto}.lv-d .of-pi{min-height:118cqi}.lv-d .of-wait{margin:34px auto 0}.lv-d .back{position:absolute;inset:0;transform:translate(3.6%,-1.6%) rotate(1.7deg);transition:transform .4s cubic-bezier(.2,.75,.2,1)}
.unread .of-mk{background-size:0 100%;box-shadow:none;animation:none}.was .of-mk:not(.red){animation:none}.lv-d .of-mk.pale{background:none;box-shadow:none}
.scan{position:absolute;inset:0;overflow:hidden;border-radius:8px;pointer-events:none;display:none}.scan::before{content:"";position:absolute;inset:0;border-bottom:4px solid #007f78;background:linear-gradient(#0000 91%,rgba(0,127,120,.12) 0);transform:translateY(-101%)}
.lv-day{margin-top:44px}.lv-day h2{margin:0 0 4px;font-size:19px;line-height:1.3;letter-spacing:-.02em;font-stretch:100%;font-weight:640}.lv-day ul{list-style:none;margin:0;padding:0;display:inline-flex;flex-wrap:wrap;gap:0 30px;margin-right:clamp(30px,6vw,90px)}.lv-day li{display:flex;align-items:baseline;gap:9px;font-size:18px;color:var(--ink-2)}.lv-day b{font-size:clamp(38px,4vw,56px);line-height:1.2;font-weight:730;font-stretch:112%;letter-spacing:-.05em;color:var(--ink)}
.lv-also{margin:18px 0 0;max-width:84ch;color:var(--ink-2)}.lv-also b{font-weight:600;color:var(--ink)}
@media(prefers-reduced-motion:no-preference){.comes{animation:come .46s cubic-bezier(.16,.84,.3,1)}@keyframes come{from{opacity:0;transform:translateY(24%) rotate(4deg)}}.scanning .scan{display:block}.scanning .scan::before{animation:scan .75s cubic-bezier(.45,0,.55,1) infinite alternate}@keyframes scan{to{transform:translateY(-1%)}}.up{animation:up .26s cubic-bezier(.2,.7,.2,1) backwards}@keyframes up{from{opacity:0;transform:translateY(12px)}}}
@media(prefers-reduced-motion:reduce){.of-tag{animation:none}}
@media(min-width:861px){.lv-d .of-sig{position:absolute;z-index:2;right:-12px;bottom:5.4cqi;margin:0;padding:0}.lv-d .of-pi footer{margin-top:auto}.lv-d .of-pt{padding-bottom:6cqi}}
@media(min-width:861px) and (max-height:860px){.lv-d{max-width:min(500px,60vh)}.lv-w{padding-top:2.6vh;padding-bottom:26px}.lv-t{padding-top:3vh}.lv .of-h{font-size:clamp(33px,min(5.2cqi,8vh),70px)}.lv .of-p{margin-top:12px}.lv-l{margin-top:12px}.lv-l>li{padding:3px 0}[data-now=end] .lv-l .stop .rest{display:none}.lv-x .of-quote{padding:14px 20px 15px}.lv-x .of-quote blockquote{font-size:19px;line-height:1.3}.lv-x .of-quote figcaption{margin-top:7px}.lv-e{margin-top:9px}[data-now=end] .lv-e{padding-top:12px}}
@media(max-width:860px){.lv{padding:0 20px;min-height:0;grid-template-columns:minmax(0,1fr)}.lv-t{padding:8px 0 10px}.lv .of-p{margin-top:10px;font-size:17px;line-height:1.38}.lv-c{gap:10px}.lv-c .of-tile{min-height:134px;padding:14px 15px 15px;gap:12px}.lv-c .of-tile b{font-size:18px}.lv-c .of-tile div span{font-size:15px;line-height:1.3}.lv-c .of-ti{width:38px;height:38px}
.lv-w{padding:22px 12px 26px 0}.lv-d{max-width:460px}.lv-d .of-pi{min-height:0}.lv-d .of-wait{max-width:300px;margin-top:22px}.lv-d .of-pi header{padding:4.4cqi 0 2.8cqi}.lv-d .of-pd{padding-bottom:3cqi;gap:4px}.lv-d .of-pr,.lv-d .of-pd div:nth-child(2){display:none}.lv-d .of-pd div{grid-template-columns:120px minmax(0,1fr)}.lv-d .of-pt{padding:2.6cqi 0 2.2cqi}.lv-d .of-pn{padding-bottom:2cqi;font-size:14.5px;line-height:1.3}.lv-d .of-sig{padding:1cqi 0 12px;margin-top:0}.lv-d footer{min-height:0;padding-block:2.4cqi 3cqi;display:flex;gap:12px;align-items:baseline}.lv-d footer b{margin:0}
.lv:not([data-now=idle]){min-height:calc(100dvh - 4px);align-content:start}.lv:not([data-now=idle]) .lv-w{order:-1;padding:12px 12px 14px 0}.lv-x .of-side{min-height:0;padding:11px 14px 12px;gap:4px}.lv-x .of-side p{font-size:15px}.lv-x .of-side div span{font-size:15px;margin-top:1px}.lv-x .of-quote{padding:13px 17px 14px}.lv-x .of-quote blockquote{font-size:17.5px;line-height:1.3}.lv-x .of-quote figcaption{margin-top:6px;font-size:15px}.lv-x:not(:empty){margin-top:12px}
.lv-l{margin-top:10px}.lv-l>li{padding:3px 0;grid-template-columns:26px minmax(0,1fr) auto;gap:0 10px}.lv-l .of-d{width:26px;height:26px}.lv-l .of-d .of-i{width:15px;height:15px}.lv-l>li>div>b{font-size:16.5px}.lv-l p{font-size:15px;line-height:1.25}.lv-l time{font-size:18px}[data-now=end] .lv-l>li:is(.code) p,[data-now=end] .lv-l>li:is(.az,.next) div>b{display:none}[data-now=end] .lv-l>.az:not(.stop) .res{display:none}[data-now=end] .lv-l>.az:not(.stop) em::after{content:none}[data-now=end] .lv-l>li:is(.az,.next) em{font-size:16.5px}[data-now=end] .lv-l>.stop:not(.az) em{display:none}.lv-l .res .rest{display:none}.lv-e{margin-top:8px}[data-now=end] .lv-e{padding-top:9px}.lv-m b{font-size:30px}.lv-go{width:100%}.lv-go .of-go{width:100%;min-height:58px}.lv-day ul{gap:0 20px;margin:0}}
@media(max-width:360px){.lv-d .of-pi>:not(footer){margin-inline:5cqi}.lv-d footer{padding-inline:5cqi}.lv-d .of-pd div{grid-template-columns:minmax(0,1fr) max-content;gap:8px}.lv-c .of-tile b{font-size:17px}}
@media(forced-colors:active){.lv-l .of-d{border:1px solid}.lv-l .stop>.of-d{border:3px solid}}`;

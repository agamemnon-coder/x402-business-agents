// The page of the tab in Teams, Outlook and the Microsoft 365 app (./teams.ts): what waits for this person, in Purser's own quiet look, by day, by night and in Teams'
// high contrast, from a phone's width up. It asks Teams for the token of whoever is signed in there, asks Purser once with it, and sets
// every word it gets as text. It has no field, no button that changes anything, and its own policy forbids it a passkey: each
// row is a link to the invoice in Purser, which Teams opens in the person's own browser.
//
// The one script that is not Purser's is Microsoft's own for tabs, from Microsoft's address, held to the exact file by its hash
// (https://www.npmjs.com/package/@microsoft/teams-js, 2.60.0, its README). Teams shows no tab without it.
import { FAMILY } from "../../../src/ui/family.js";
import type { Lang } from "./teamsWords.js";

export const TEAMS_JS = { src: "https://res.cdn.office.net/teams-js/2.60.0/js/MicrosoftTeams.min.js", integrity: "sha384-oM1pbPWSxyAWgEVI9GzHDR2xzdMMehbAdsl9cH5emcTxX9Qr/kE4IS/Ld5IdcLmy" } as const;
/**
 * Who may show the pages in a frame: exactly the addresses Microsoft names for each program, the shared new one first.
 *   https://learn.microsoft.com/en-us/microsoftteams/platform/m365-apps/extend-m365-teams-personal-tab (3 November 2026)
 */
export const OUTLOOK_FRAMES = "https://*.cloud.microsoft https://outlook.office.com https://outlook.office365.com https://outlook-sdf.office.com https://outlook-sdf.office365.com";
const FRAMES = `${OUTLOOK_FRAMES} https://teams.microsoft.com https://*.teams.microsoft.com https://*.microsoft365.com https://*.office.com`;
export const tabHeaders = (nonce: string): Record<string, string> => ({
  "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-robots-tag": "noindex",
  // The library reads Microsoft's list of the addresses Teams runs at from its own host.
  "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; font-src 'self'; connect-src 'self' https://res.cdn.office.net; form-action 'none'; base-uri 'none'; frame-ancestors ${FRAMES}; require-trusted-types-for 'script'; trusted-types 'none'`,
  // Browsers read frame-ancestors and leave this one aside; without it the cloud would add DENY (../../src/baseHeaders.ts).
  "x-frame-options": "ALLOW-FROM https://teams.microsoft.com/",
  "permissions-policy": "publickey-credentials-get=(), publickey-credentials-create=(), camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=(), clipboard-write=()",
});

export const THEMES = ["default", "dark", "contrast"] as const;
export type Theme = (typeof THEMES)[number];
export const themeOf = (s: string | null): Theme => (s === "dark" || s === "glass" ? "dark" : s === "contrast" ? "contrast" : "default");
export const langOf = (s: string | null): Lang => (/^nl\b/i.test(s ?? "") ? "nl" : "en");

const WORDS = {
  en: { title: "What waits for me", busy: "One moment", again: "Look again", tie_h: "Tie this account once", tie: "Purser does not know yet whose Microsoft account this is. In Purser you tie it with your passkey. Then you see here what waits for you.", tie_b: "Tie it in Purser", away_h: "Purser cannot look now", away: "Nothing here is known at this moment. Try it again, or open Purser.", open_b: "Open Purser", token_h: "Microsoft did not say who you are", token: "Sign in here with your work account and open this page again.", outside_h: "This page belongs in Teams or Outlook", outside: "Open Purser in Microsoft Teams, Outlook or Microsoft 365, or go to Purser itself.", old: "This is from a moment ago. Purser cannot look now." },
  nl: { title: "Wat wacht er op mij", busy: "Een ogenblik", again: "Kijk opnieuw", tie_h: "Koppel dit account één keer", tie: "Purser weet nog niet van wie dit Microsoft-account is. In Purser koppel je het met je passkey. Daarna zie je hier wat er op je wacht.", tie_b: "Koppel in Purser", away_h: "Purser kan nu niet kijken", away: "Er is op dit moment niets bekend. Probeer het opnieuw, of open Purser.", open_b: "Open Purser", token_h: "Microsoft zei niet wie je bent", token: "Log hier in met je werkaccount en open deze pagina opnieuw.", outside_h: "Deze pagina hoort in Teams of Outlook", outside: "Open Purser in Microsoft Teams, Outlook of Microsoft 365, of ga naar Purser zelf.", old: "Dit is van daarnet. Purser kan nu niet kijken." },
} as const satisfies Record<Lang, Record<string, string>>;

export const colours = (t: "light" | "dark"): string => { const f = FAMILY[t]; return `--bg:${f.ground};--sheet:${f.sheet};--line:${f.line};--ink:${f.ink};--soft:${f.soft};--link:${f.tealText};--red:${f.red};--amber:${f.amber};--hover:${f.tint};color-scheme:${t}`; };
/** Teams' high contrast: white and yellow on black, no grey, and a border round whatever can be pressed. */
const CONTRAST = "--bg:#000;--sheet:#000;--line:#fff;--ink:#fff;--soft:#fff;--link:#ffff01;--red:#fff;--amber:#fff;--hover:#1f1f00;color-scheme:dark";
const CSS = `@font-face{font-family:"Mona Sans";src:url(/assets/mona-sans.woff2) format("woff2");font-weight:200 900;font-stretch:75% 125%;font-display:swap}
:root{${colours("light")}}:root[data-theme=dark]{${colours("dark")}}:root[data-theme=contrast]{${CONTRAST}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 "Mona Sans",system-ui,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:28px 24px 40px}
.top{display:flex;flex-wrap:wrap;gap:4px 16px;align-items:center;justify-content:space-between;color:var(--soft);font-size:14px;min-height:44px}
h1{font-size:28px;line-height:1.2;font-weight:600;letter-spacing:-.02em;margin:10px 0 0;overflow-wrap:anywhere;text-wrap:balance}h1:focus{outline:none}
h2{font-size:14px;font-weight:600;margin:28px 0 8px;color:var(--soft)}
ul{list-style:none;margin:0;padding:0;background:var(--sheet);border:1px solid var(--line);border-radius:14px;overflow:hidden}
li+li{border-top:1px solid var(--line)}
.row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 16px;padding:14px 18px;color:inherit;text-decoration:none}
.row:hover{background:var(--hover)}.row b{font-weight:600;overflow-wrap:anywhere}.amt{font-weight:600;white-space:nowrap;text-align:right}
.say{grid-column:1/-1;color:var(--soft);font-size:15px;overflow-wrap:anywhere}.say strong{color:var(--ink);font-weight:600}
.stopped .say strong{color:var(--red)}.waits .say strong{color:var(--link)}
.due{color:var(--soft);font-size:15px}.due::first-letter{text-transform:uppercase}.due.late{color:var(--amber);font-weight:600}
.go{color:var(--link);font-size:15px;font-weight:600;text-align:right;white-space:nowrap;grid-column:2}.row:hover .go{text-decoration:underline;text-underline-offset:3px}
.more,.foot,.note{color:var(--soft);font-size:14px;margin:10px 0 0}.foot{margin-top:28px}
.box{background:var(--sheet);border:1px solid var(--line);border-radius:14px;padding:20px 22px;margin-top:18px}.box p{margin:0 0 16px;max-width:54ch}
.do{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border-radius:10px;background:var(--link);color:var(--sheet);font:inherit;font-weight:600;line-height:1.2;text-decoration:none;border:0;cursor:pointer}
.plain{background:none;border:0;color:var(--link);font:inherit;font-weight:600;font-size:14px;min-height:44px;padding:0;cursor:pointer}.plain:hover{text-decoration:underline;text-underline-offset:3px}
a:focus-visible,button:focus-visible{outline:3px solid var(--link);outline-offset:2px}.row:focus-visible{outline-offset:-3px}
[data-theme=contrast] .do{background:#000;color:var(--link);border:2px solid var(--link)}[data-theme=contrast] .row:hover,[data-theme=contrast] .row:hover *{color:var(--link)}
[hidden]{display:none!important}
@media(max-width:520px){main{padding:14px 14px 32px}h1{font-size:24px}.row{padding:14px;gap:2px 12px}.due{grid-column:1/-1}.go{grid-column:1/-1;text-align:left;padding-top:4px}ul,.box{border-radius:12px}}
@media(max-width:300px){.row{grid-template-columns:minmax(0,1fr)}.amt,.go{grid-column:1;text-align:left}}
@media(forced-colors:active){.do{border:1px solid}}`;

export const js = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const SCRIPT = String.raw`
(()=>{'use strict';
const W=__WORDS__,ORIGIN=__ORIGIN__,T=window.microsoftTeams,main=document.getElementById('main'),root=document.documentElement;
let lang=root.lang==='nl'?'nl':'en',shown='',ready=false,going=false,asks=true;
const w=(k)=>W[lang][k];
const el=(tag,cls,kids)=>{const e=document.createElement(tag);if(cls)e.className=cls;for(const k of [].concat(kids==null?[]:kids))e.append(k);return e};
const theme=(t)=>{root.dataset.theme=t==='dark'||t==='glass'?'dark':t==='contrast'?'contrast':'default'};
${/* Only Purser's own pages, and by Teams, which hands them to the person's own browser. Without Teams the link does it by itself. */""}
const link=(cls,url,kids)=>{const a=el('a',cls,kids);const safe=typeof url==='string'&&url.startsWith(ORIGIN+'/');a.href=safe?url:ORIGIN+'/';a.target='_blank';a.rel='noopener noreferrer';
  a.addEventListener('click',(e)=>{if(!ready)return;e.preventDefault();T.app.openLink(a.href).catch(()=>{window.open(a.href,'_blank','noopener')})});return a};
const button=(cls,text,run)=>{const b=el('button',cls,text);b.type='button';b.addEventListener('click',run);return b};
const set=(key,kids,focus)=>{if(key===shown)return;const had=main.contains(document.activeElement);shown=key;main.replaceChildren(...kids);main.setAttribute('aria-busy','false');if(focus||had){const h=main.querySelector('h1');if(h){h.tabIndex=-1;h.focus({preventScroll:true})}}};
const head=(text)=>{const h=el('h1','',text);h.setAttribute('aria-live','polite');return h};
${/* An account that is not tied, or no token: looked at again when the person comes back to the tab, not by the clock. */""}
const box=(k,act)=>{asks=k==='away';set(lang+k,[head(w(k+'_h')),el('div','box',[el('p','',w(k)),act])])};
const row=(r)=>{const a=link('row '+r.state,r.url,[el('b','',r.supplier),el('span','amt',r.amount),el('span','say',[el('strong','',r.label+'. '),r.says+'.']),el('span','due'+(r.late?' late':''),r.due),el('span','go',r.act)]);return el('li','',a)};
const draw=(d)=>{asks=true;root.lang=d.lang;const kids=[el('div','top',[el('span','asof',''),button('plain',w('again'),()=>look(true))]),head(d.heading)];
  for(const g of d.groups){const h=el('h2','',g.title);kids.push(h,el('ul','',g.rows.map(row)));if(g.more)kids.push(el('p','more',g.more))}
  if(d.note)kids.push(el('p','note',d.note));kids.push(el('p','foot',d.foot));set(JSON.stringify({...d,as_of:''}),kids);
  ${/* The time alone is no news: the rows stay where they are, and nobody is read all of them again. */""}
  main.querySelector('.asof').textContent=d.test+'. '+d.as_of;for(const x of main.querySelectorAll('.off'))x.remove()};
const late=(p,ms)=>Promise.race([p,new Promise((_ok,no)=>setTimeout(()=>no(new Error('late')),ms))]);
const failed=()=>{if(shown[0]==='{'){if(!main.querySelector('.off'))main.querySelector('.top').after(el('p','note off',w('old')))}else box('away',button('do',w('again'),()=>look(true)))};
async function look(asked){if(going)return;going=true;if(asked)main.setAttribute('aria-busy','true');
  try{let token;try{token=await late(T.authentication.getAuthToken(),20000)}catch{return box('token',link('do',ORIGIN+'/',w('open_b')))}
    const r=await fetch('/v1/teams/mine?lang='+lang,{headers:{authorization:'Bearer '+token},cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)});
    const d=await r.json().catch(()=>null);
    if(r.ok&&d&&Array.isArray(d.groups))draw(d);
    else if(r.status===403&&d&&d.code==='not_tied')box('tie',link('do',ORIGIN+'/#/connections',w('tie_b')));
    else if(r.status===401)box('token',link('do',ORIGIN+'/',w('open_b')));
    else failed();
  }catch{failed()}finally{going=false;main.setAttribute('aria-busy','false')}}
(async()=>{try{if(!T)throw new Error('none');await late(T.app.initialize(),8000);ready=true}catch{return box('outside',link('do',ORIGIN+'/',w('open_b')))}
  try{const c=await late(T.app.getContext(),5000);theme(c.app.theme);lang=/^nl\b/i.test(c.app.locale||'')?'nl':'en';root.lang=lang;document.title=w('title')}catch{}
  try{T.app.registerOnThemeChangeHandler(theme)}catch{}
  await look();
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)look()});
  setInterval(()=>{if(asks&&!document.hidden)look()},60000)})();
})();`;

export function tabPage(o: { origin: string; nonce: string; theme: Theme; lang: Lang; lib?: { src: string; integrity: string } }): string {
  const lib = o.lib ?? TEAMS_JS, w = WORDS[o.lang];
  return `<!doctype html><html lang="${o.lang}" data-theme="${o.theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${w.title}</title><style nonce="${o.nonce}">${CSS}</style></head>
<body><main id="main" aria-busy="true"><h1>${w.busy}</h1></main>
<script nonce="${o.nonce}" src="${lib.src}" integrity="${lib.integrity}" crossorigin="anonymous"></script>
<script nonce="${o.nonce}">${SCRIPT.replace("__WORDS__", () => js(WORDS)).replace("__ORIGIN__", () => js(o.origin))}</script></body></html>`;
}

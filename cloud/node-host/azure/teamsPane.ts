// The page of the pane beside a mail in Outlook (./teamsOutlook.ts): the PDFs and e-invoices of the one mail that is open, one press to send
// one of them to Purser, and what the checks say of it. It asks Outlook for that mail's list of attachments and for the one file that is
// pressed, never for the mailbox, and sets every word it gets as text, a file's name too. Nothing on it approves or pays, and its own policy
// forbids it a passkey: signing is a link to the invoice in Purser.
//
// The one script that is not Purser's is Microsoft's own for add-ins. Microsoft serves it from this address only and renews it there, and it
// fetches the part for the Outlook it runs in from beside itself, so no hash can hold it: the policy holds it to that one address, and to
// the two Trusted Types policies it makes. Its telemetry, and whatever else it would load or ask, is refused.
//   https://learn.microsoft.com/en-us/office/dev/add-ins/develop/referencing-the-javascript-api-for-office-library-from-its-cdn (2 December 2026)
import { DOCUMENT_MAX_BYTES } from "../../src/engine/routes.js";
import { colours, js, OUTLOOK_FRAMES } from "./teamsTab.js";
import type { Lang } from "./teamsWords.js";

const OFFICE_HOST = "https://officeapis.public.onecdn.static.microsoft";
export const OFFICE_JS = `${OFFICE_HOST}/1/office.js`;

export const paneHeaders = (nonce: string): Record<string, string> => ({
  "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-robots-tag": "noindex",
  "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}' ${OFFICE_HOST}; style-src 'nonce-${nonce}'; font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors ${OUTLOOK_FRAMES}; require-trusted-types-for 'script'; trusted-types officejs officejs-domparser`,
  // Browsers read frame-ancestors and leave this one aside; without it the cloud would add DENY (../../src/baseHeaders.ts).
  "x-frame-options": "ALLOW-FROM https://outlook.office.com/",
  "permissions-policy": "publickey-credentials-get=(), publickey-credentials-create=(), camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=(), clipboard-write=()",
});

const WORDS = {
  en: {
    title: "Send an invoice to Purser", busy: "One moment", test: "Test money. Use made-up invoices only.", none_h: "No invoice in this mail", none: "Purser takes a PDF or an e-invoice (XML). This mail has neither as an attachment.", others1: "One other attachment is no PDF or e-invoice. Purser leaves it alone.", others: "{n} other attachments are no PDF or e-invoice. Purser leaves them alone.",
    send: "Send to Purser", sending: "Purser reads and checks it", again: "Try again", large: "Larger than {n} MB. Purser does not take it.", foot: "Purser gets only the file you send, not your mail. Nothing here can approve or pay. You sign in Purser, with your passkey.",
    tie_h: "Tie this account once", tie: "Purser does not know yet whose Microsoft account this is. In Purser, under Connections, you tie it with your passkey. Then open this pane again.", tie_b: "Tie it in Purser", open_b: "Open Purser", shut_h: "Not from here",
    token_h: "Outlook did not say who you are", token: "Sign in to Outlook with your work account and open this pane again. Or upload the invoice in Purser itself.", away_h: "Purser cannot look now", away: "Nothing was sent. Try it again, or open Purser.",
    outside_h: "This page belongs in Outlook", outside: "Open a mail in Outlook and press Purser there. Or go to Purser itself.",
    file: "Outlook did not give the file. Nothing was sent.", lost: "No answer came, so it is not known whether Purser has it. Send it again: the same file never comes in twice.", unnamed: "Attachment without a name",
  },
  nl: {
    title: "Stuur een factuur naar Purser", busy: "Een ogenblik", test: "Testgeld. Gebruik alleen verzonnen facturen.", none_h: "Geen factuur in deze mail", none: "Purser neemt een pdf of een e-factuur (XML) aan. Deze mail heeft geen van beide als bijlage.", others1: "Eén andere bijlage is geen pdf of e-factuur. Purser laat die met rust.", others: "{n} andere bijlagen zijn geen pdf of e-factuur. Purser laat ze met rust.",
    send: "Stuur naar Purser", sending: "Purser leest en controleert hem", again: "Probeer opnieuw", large: "Groter dan {n} MB. Purser neemt hem niet aan.", foot: "Purser krijgt alleen het bestand dat je stuurt, niet je mail. Hier kan niemand goedkeuren of betalen. Je tekent in Purser, met je passkey.",
    tie_h: "Koppel dit account één keer", tie: "Purser weet nog niet van wie dit Microsoft-account is. In Purser, bij Koppelingen, koppel je het met je passkey. Open daarna dit venster opnieuw.", tie_b: "Koppel in Purser", open_b: "Open Purser", shut_h: "Niet vanaf hier",
    token_h: "Outlook zei niet wie je bent", token: "Log in Outlook in met je werkaccount en open dit venster opnieuw. Of upload de factuur in Purser zelf.", away_h: "Purser kan nu niet kijken", away: "Er is niets verstuurd. Probeer het opnieuw, of open Purser.",
    outside_h: "Deze pagina hoort in Outlook", outside: "Open een mail in Outlook en druk daar op Purser. Of ga naar Purser zelf.",
    file: "Outlook gaf het bestand niet. Er is niets verstuurd.", lost: "Er kwam geen antwoord, dus het is niet bekend of Purser hem heeft. Stuur hem opnieuw: hetzelfde bestand komt nooit twee keer binnen.", unnamed: "Bijlage zonder naam",
  },
} as const satisfies Record<Lang, Record<string, string>>;

const CSS = `@font-face{font-family:"Mona Sans";src:url(/assets/mona-sans.woff2) format("woff2");font-weight:200 900;font-stretch:75% 125%;font-display:swap}
:root{${colours("light")}}:root[data-theme=dark]{${colours("dark")}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 "Mona Sans",system-ui,"Segoe UI",sans-serif}
main{max-width:560px;margin:0 auto;padding:14px 14px 28px}
h1{font-size:21px;line-height:1.25;font-weight:600;letter-spacing:-.015em;margin:4px 0 14px;overflow-wrap:anywhere;text-wrap:balance}h1:focus{outline:none}
p{margin:0}.test,.foot,.note{color:var(--soft);font-size:13.5px}.note{margin-top:10px}.foot{margin-top:20px}
ul{list-style:none;margin:0;padding:0;background:var(--sheet);border:1px solid var(--line);border-radius:12px}
li{padding:14px}li+li{border-top:1px solid var(--line)}
.name{font-weight:600;overflow-wrap:anywhere;unicode-bidi:isolate;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
.size{color:var(--soft);font-size:13.5px}.act{margin-top:12px}
.do{display:flex;width:100%;align-items:center;justify-content:center;min-height:44px;padding:8px 16px;border-radius:10px;background:var(--link);color:var(--sheet);font:inherit;font-weight:600;line-height:1.25;text-align:center;text-decoration:none;border:0;cursor:pointer}
.do:disabled{background:none;color:var(--soft);border:1px solid var(--line);cursor:default}
.got{margin-top:10px;padding-top:10px;border-top:1px solid var(--line)}.tag{font-size:13.5px;color:var(--soft)}
.who{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 12px;margin-top:2px;font-weight:600}.who b{font-weight:600;overflow-wrap:anywhere;min-width:0}.who span{white-space:nowrap}
.say{margin-top:4px;overflow-wrap:anywhere}.say strong{font-weight:600}.stopped .say strong,.bad{color:var(--red)}.waits .say strong{color:var(--link)}.bad{margin-top:10px;overflow-wrap:anywhere}
.go{display:inline-flex;align-items:center;min-height:44px;color:var(--link);font-weight:600;text-decoration:none}.go:hover{text-decoration:underline;text-underline-offset:3px}
.box{background:var(--sheet);border:1px solid var(--line);border-radius:12px;padding:16px}.box p+*{margin-top:14px}
a:focus-visible,button:focus-visible{outline:3px solid var(--link);outline-offset:2px}
@media(forced-colors:active){.do{border:1px solid}}`;

const SCRIPT = String.raw`
(()=>{'use strict';
const W=__WORDS__,ORIGIN=__ORIGIN__,MOST=__MOST__,O=window.Office,main=document.getElementById('main'),root=document.documentElement;
let lang=root.lang==='nl'?'nl':'en',going=false;
const w=(k)=>W[lang][k];
const el=(tag,cls,kids)=>{const e=document.createElement(tag);if(cls)e.className=cls;for(const k of [].concat(kids==null?[]:kids))e.append(k);return e};
${/* Only Purser's own pages. Outlook on a desktop would open them in the pane itself, so there it is asked for the person's browser. */""}
const link=(cls,url,text)=>{const a=el('a',cls,text);a.href=typeof url==='string'&&url.startsWith(ORIGIN+'/')?url:ORIGIN+'/';a.target='_blank';a.rel='noopener noreferrer';
  a.addEventListener('click',(e)=>{try{if(O.context.requirements.isSetSupported('OpenBrowserWindowApi','1.1')){O.context.ui.openBrowserWindow(a.href);e.preventDefault()}}catch{}});return a};
const button=(text,run)=>{const b=el('button','do',text);b.type='button';b.addEventListener('click',run);return b};
const set=(kids)=>{main.replaceChildren(...kids);main.setAttribute('aria-busy','false')};
const box=(head,text,act)=>set([el('h1','',head),el('div','box',[el('p','',text),act])]);
const open=()=>link('do',ORIGIN+'/',w('open_b'));
const late=(p,ms)=>Promise.race([p,new Promise((_ok,no)=>setTimeout(()=>no(new Error('late')),ms))]);
const token=()=>late(((window.OfficeRuntime&&window.OfficeRuntime.auth)||O.auth).getAccessToken({allowSignInPrompt:true,allowConsentPrompt:true}),120000);
const ask=async(path,body,ms)=>{let t;try{t=await token()}catch{return {none:'token'}}
  const r=await fetch(path+'?lang='+lang,{method:body?'POST':'GET',headers:{authorization:'Bearer '+t,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(ms)});
  const d=await r.json().catch(()=>null);if(r.status===401)return {none:'token'};if(!d||typeof d!=='object')throw new Error('no answer');return d};
const shut=(d)=>{if(d.none==='token')box(w('token_h'),w('token'),open());else if(d.code==='not_tied')box(w('tie_h'),w('tie'),link('do',ORIGIN+'/#/connections',w('tie_b')));else box(w('shut_h'),d.say||w('away'),open())};
${/* What is refused for what the file is: another press changes nothing. */""}
const FOR_GOOD=['not_invoice','too_large','file'];
const PDF=/\.pdf$/i,XML=/\.xml$/i;
${/* A picture in the text of a mail, a mail in a mail and a link to a file elsewhere are attachments to Outlook too. */""}
const paper=(a)=>a&&a.attachmentType==='file'&&!a.isInline&&(PDF.test(a.name||'')||XML.test(a.name||'')||/^application\/(pdf|xml)$|^text\/xml$/i.test(a.contentType||''));
const size=(n)=>n>=1048576?(n/1048576).toLocaleString(lang==='nl'?'nl-NL':'en-GB',{maximumFractionDigits:1})+' MB':Math.max(1,Math.round(n/1024))+' kB';
const shown=(s)=>String(s||'').replace(/[\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/g,' ').trim().slice(0,200)||w('unnamed');
const content=(item,id)=>late(new Promise((ok,no)=>item.getAttachmentContentAsync(id,(r)=>r.status==='succeeded'&&r.value&&r.value.format==='base64'?ok(r.value.content):no(new Error('file')))),60000);
function got(d){const r=d.row,kids=[el('p','tag',d.tag+'.')];
  if(r)kids.push(el('p','who',[el('b','',r.supplier),el('span','',r.amount)]));
  kids.push(el('p','say',r?[el('strong','',r.label+'. '),r.says+'.']:d.say),link('go',r?r.url:d.url,r?r.act:w('open_b')));return el('div','got '+(r?r.state:''),kids)}
function file(item,a){const act=el('div','act'),said=el('div','');said.setAttribute('role','status');
  const li=el('li','',[el('p','name',shown(a.name)),el('p','size',size(a.size||0)),said]);
  if(a.size>MOST){said.append(el('p','bad',w('large').replace('{n}',MOST/1048576)));return li}
  const b=button(w('send'),async()=>{if(going)return;going=true;b.disabled=true;b.textContent=w('sending');said.replaceChildren();
    const bad=(text)=>{said.replaceChildren(el('p','bad',text));b.textContent=w('again')};
    try{let base64;try{base64=await content(item,a.id)}catch{return bad(w('file'))}
      const d=await ask('/v1/teams/outlook/send',{name:shown(a.name),base64},300000);
      if(d.none||d.code==='not_tied')return shut(d);
      if(d.kind==='new'||d.kind==='there'){said.replaceChildren(got(d));act.remove()}else{bad(d.say||w(d.code?'away':'lost'));if(FOR_GOOD.includes(d.code))act.remove()}
    }catch{bad(w('lost'))}finally{going=false;b.disabled=false}});
  act.append(b);li.append(act);return li}
async function look(){main.setAttribute('aria-busy','true');let d;
  try{d=await ask('/v1/teams/outlook/me',null,20000)}catch{return box(w('away_h'),w('away'),button(w('again'),look))}
  if(d.may!==true)return shut(d);
  const item=O.context.mailbox.item,all=(item&&item.attachments||[]).filter((a)=>a&&!a.isInline),papers=all.filter(paper),n=all.length-papers.length;
  const rest=n?[el('p','note',n===1?w('others1'):w('others').replace('{n}',n))]:[],end=[...rest,el('p','foot',w('foot')+' '+w('test'))];
  if(!papers.length)return set([el('h1','',w('none_h')),el('div','box',el('p','',w('none'))),...end]);
  set([el('h1','',w('title')),el('ul','',papers.map((a)=>file(item,a))),...end])}
const dark=(t)=>{if(!t)return false;if(typeof t.isDarkTheme==='boolean')return t.isDarkTheme;const m=/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(t.bodyBackgroundColor||'');return !!m&&m.slice(1).reduce((s,x)=>s+parseInt(x,16),0)<384};
(async()=>{let info;try{if(!O)throw new Error('none');info=await late(O.onReady(),15000)}catch{}
  if(!info||info.host!=='Outlook'||!O.context.mailbox||!O.context.requirements.isSetSupported('Mailbox','1.8'))return box(w('outside_h'),w('outside'),open());
  try{lang=/^nl\b/i.test(O.context.displayLanguage||'')?'nl':'en';root.lang=lang;document.title=w('title')}catch{}
  try{root.dataset.theme=dark(O.context.officeTheme)?'dark':'default'}catch{}
  await look()})();
})();`;

/** `lang`: before Outlook said its own. */
export function panePage(o: { origin: string; nonce: string; lang: Lang }): string {
  const w = WORDS[o.lang];
  return `<!doctype html><html lang="${o.lang}" data-theme="default"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${w.title}</title><style nonce="${o.nonce}">${CSS}</style>
<script nonce="${o.nonce}" src="${OFFICE_JS}"></script></head>
<body><main id="main" aria-busy="true"><h1>${w.busy}</h1></main>
<script nonce="${o.nonce}">${SCRIPT.replace("__WORDS__", () => js(WORDS)).replace("__ORIGIN__", () => js(o.origin)).replace("__MOST__", () => String(DOCUMENT_MAX_BYTES))}</script></body></html>`;
}

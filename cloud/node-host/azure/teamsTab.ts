// The page of the tab in Teams, Outlook and the Microsoft 365 app (./teams.ts): what waits for this person and what is held, and beside it the
// one invoice they look at: the paper as Purser read it, what was checked, and why it is held (the look: ./officeLook.ts). On a phone first the list, then
// one invoice, with a way back that is Teams' own. By day, by night and in Teams' high contrast. It asks Teams for the token of whoever is
// signed in there, asks Purser with it, and sets every word it gets as text. It has no field, no button that changes anything, and its own
// policy forbids it a passkey: signing is the one link to the invoice in Purser, which Teams opens in the person's own browser.
//
// The one script that is not Purser's is Microsoft's own for tabs, from Microsoft's address, held to the exact file by its hash
// (https://www.npmjs.com/package/@microsoft/teams-js, 2.60.0, its README). Teams shows no tab without it.
import { OFFICE_CSS, officeJs, officeTokens } from "./officeLook.js";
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
  en: { title: "What waits for me", list: "Invoices", back: "Back to the list", pen: "Not signed yet", note_en: "", tie_t: "Not tied yet", away_t: "Just a moment", token_t: "Not signed in", outside_t: "Not in Teams", none: "What comes in is checked first. When something needs you, it stands here.", gone: "This invoice cannot be shown now. Open it in Purser.", busy: "One moment", again: "Look again", tie_h: "Tie this account once", tie: "Purser does not know yet whose Microsoft account this is. In Purser you tie it with your passkey. Then you see here what waits for you.", tie_b: "Tie it in Purser", away_h: "Purser cannot look now", away: "Nothing here is known at this moment. Try it again, or open Purser.", open_b: "Open Purser", token_h: "Microsoft did not say who you are", token: "Sign in here with your work account and open this page again.", outside_h: "This page belongs in Teams or Outlook", outside: "Open Purser in Microsoft Teams, Outlook or Microsoft 365, or go to Purser itself.", old: "This is from a moment ago. Purser cannot look now." },
  nl: { title: "Wat wacht er op mij", list: "Facturen", back: "Terug naar de lijst", pen: "Nog niet getekend", note_en: "Dit briefje is bij elke betaling in het Engels.", tie_t: "Nog niet gekoppeld", away_t: "Een ogenblik", token_t: "Niet ingelogd", outside_t: "Niet in Teams", none: "Wat binnenkomt, wordt eerst gecontroleerd. Heeft iets jou nodig, dan staat het hier.", gone: "Deze factuur is nu niet te tonen. Open hem in Purser.", busy: "Een ogenblik", again: "Kijk opnieuw", tie_h: "Koppel dit account één keer", tie: "Purser weet nog niet van wie dit Microsoft-account is. In Purser koppel je het met je passkey. Daarna zie je hier wat er op je wacht.", tie_b: "Koppel in Purser", away_h: "Purser kan nu niet kijken", away: "Er is op dit moment niets bekend. Probeer het opnieuw, of open Purser.", open_b: "Open Purser", token_h: "Microsoft zei niet wie je bent", token: "Log hier in met je werkaccount en open deze pagina opnieuw.", outside_h: "Deze pagina hoort in Teams of Outlook", outside: "Open Purser in Microsoft Teams, Outlook of Microsoft 365, of ga naar Purser zelf.", old: "Dit is van daarnet. Purser kan nu niet kijken." },
} as const satisfies Record<Lang, Record<string, string>>;

const CSS = `${officeTokens()}${OFFICE_CSS}
main{min-height:100dvh}main:has(>h1){padding:clamp(24px,5vw,64px)}
.two{display:grid;grid-template-columns:minmax(0,1fr)}
.list{background:var(--sheet);padding:26px 14px 30px;min-width:0}.list header{padding:0 14px 6px}.list>.of-band{margin:-26px -14px 0;padding:30px 28px 26px}.of-h span{display:block}.of-h .low{margin-top:.3em;font-size:.72em;line-height:1.1}.of-h .low.red{color:var(--red)}.sum{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 9px;margin-top:12px;color:var(--soft)}.sum b{color:var(--ink);font-size:21px;font-weight:700;letter-spacing:-.03em;white-space:nowrap}.sum .late{color:var(--amber);font-weight:600}
.list h2,.list summary{font-size:15px;font-weight:600;color:var(--soft)}.list h2{padding:0 14px;margin:24px 0 6px}
.row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 14px;width:100%;padding:11px 14px 12px;border:0;border-radius:14px;background:none;color:inherit;font-size:17px;line-height:1.35;text-align:left;cursor:pointer}
.row:hover{background:var(--sunk)}.row b{font-weight:660;letter-spacing:-.015em;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}.amt{font-weight:660;letter-spacing:-.02em;white-space:nowrap}
.say{grid-column:1/-1;display:flex;gap:8px;color:var(--soft);font-size:15px;overflow-wrap:anywhere;text-wrap:pretty}.say .of-i{width:17px;height:17px;margin-top:2px}.stopped .of-i{color:var(--red)}.waits .of-i,.unsure .of-i,.sent_back .of-i{color:var(--link)}.late{color:var(--amber);font-weight:600}.row>.late{grid-column:1/-1;font-size:15px}.up::first-letter{text-transform:uppercase}
.row[aria-current=true],.row[aria-current=true]:hover{background:var(--ink);color:var(--on)}.row[aria-current=true] :is(.say,.late,.of-i){color:inherit}
summary{cursor:pointer;min-height:48px;padding:0 14px;margin-top:14px;display:flex;align-items:center;justify-content:space-between;list-style:none;border-radius:12px}summary::-webkit-details-marker{display:none}summary::after{content:"";width:8px;height:8px;margin-right:4px;border:solid var(--soft);border-width:0 2px 2px 0;transform:rotate(45deg)}details[open]>summary::after{transform:rotate(-135deg)}
.end{display:flex;flex-wrap:wrap;gap:0 14px;align-items:center;padding:18px 14px 0;color:var(--soft);font-size:15px}.end .of-link{font-size:15px}.end b{color:var(--amber);font-weight:600}
.one{min-width:0;container-type:inline-size}.st{display:grid;grid-template:auto/minmax(0,1fr);gap:30px clamp(30px,4.4cqi,96px);padding:clamp(24px,4.2cqi,72px);align-items:start}
.am{font-size:clamp(40px,8.2cqi,104px);line-height:1;font-weight:740;font-stretch:112%;letter-spacing:-.055em;white-space:nowrap}.am.long{font-size:clamp(33px,6.4cqi,84px)}
.so{margin-top:14px;font-size:clamp(24px,3cqi,38px);line-height:1.12;font-weight:720;font-stretch:108%;letter-spacing:-.035em;text-wrap:balance;overflow-wrap:break-word}.so.stopped{color:var(--red)}
.by{margin-top:14px;font-size:18px;line-height:1.42;color:var(--soft);overflow-wrap:anywhere}.by b{color:var(--ink);font-weight:660;letter-spacing:-.015em}.by span{display:block}
.st :is(.of-pair,.of-quote){margin-top:26px}.of-quote+.of-quote{margin-top:12px}.then{margin-top:18px;font-size:18px;line-height:1.42}.then span{color:var(--soft)}.st .of-go{margin-top:28px}.st h3{margin:8px 0 10px;font-size:16px;font-weight:600;color:var(--soft)}.fine{margin-top:26px;max-width:46ch;font-size:15px;color:var(--soft)}
.ho{display:grid;grid-template-columns:minmax(0,1fr);gap:30px clamp(28px,4cqi,80px);align-items:center}.ho .of-h{font-size:clamp(26px,3.6cqi,40px)}.nh{display:flex;flex-wrap:wrap;gap:20px 40px;align-items:flex-end;justify-content:space-between}.nh .of-go{margin:0}.nh>div{min-width:0}.ho .by{margin-top:18px}.ho .of-wait{justify-self:center}.one>.of-band{padding:clamp(26px,3.6cqi,64px) clamp(24px,4.2cqi,72px)}.of-band .of-go{margin-top:28px}.nt{margin-top:clamp(24px,3cqi,40px)}.nt p{margin-top:14px;color:var(--soft)}.bar{position:sticky;z-index:3;bottom:0;padding:12px 16px 16px;background:var(--bg);border-top:1px solid var(--line)}.bar .of-go{width:100%;min-width:0}
.pa{min-width:0;padding-right:10px}.pa .of-pp{margin-inline:auto}.rd{max-width:560px;margin:22px auto 0}.st .rd .of-go{margin:0;width:100%}
.no{min-height:100dvh;display:grid;grid-template-columns:minmax(0,1fr);gap:44px 8vw;align-items:center;align-content:center;max-width:1180px;margin:auto;padding:40px clamp(22px,6vw,84px)}.no>div:first-child{container-type:inline-size}.no .of-go{margin-top:34px}.no .of-link{margin-top:26px}.no .of-h{font-size:clamp(34px,11cqi,72px)}.no .of-blank{width:min(100%,330px)}
.gone{padding:14px 28px;background:var(--ink);color:var(--on)}.note{padding:14px 14px 0;color:var(--soft);font-size:15px}.back{margin:-6px 0 14px}
@media(min-width:780px){main:has(.two){height:100dvh;display:flex;flex-direction:column}.two{flex:1;min-height:0;grid-template-columns:clamp(290px,27vw,390px) minmax(0,1fr)}.list,.one{overflow:auto;overscroll-behavior:contain}.list{border-right:1px solid var(--line)}.back{display:none}.no{grid-template-columns:minmax(0,1.25fr) minmax(0,.75fr)}}
@container(min-width:700px){.ho{grid-template-columns:minmax(0,.86fr) minmax(0,1.14fr)}.st{grid-template:auto 1fr/minmax(0,1fr) minmax(300px,1fr)}.pa{grid-area:1/2/3/3}}@container(max-width:699px){.ho .of-h{font-size:clamp(20px,8cqi,34px)}.am{font-size:clamp(40px,15.4cqi,88px)}.am.long{font-size:clamp(33px,11.8cqi,76px)}}
@media(max-width:779px){.two,.list{min-height:100dvh}.list{background:none;padding:0 8px 34px}.list .of-h{font-size:clamp(31px,9.6vw,52px)}main:not([data-one]) .one,main[data-one] :is(.list,.gone){display:none}.st{padding:18px 20px 34px}.list{padding-top:0}.list>.of-band{margin:0 -8px;padding:34px 22px 30px}.list header{padding-top:30px}.one>.of-band{padding:18px 20px 32px}.one>.of-band .back{margin-top:0}.one{display:flex;flex-direction:column}.st{flex:1}.no{align-content:start}}
@media(max-width:300px){.row{grid-template-columns:minmax(0,1fr)}.am,.am.long{font-size:29px}}
@media(prefers-reduced-motion:no-preference){.st>*{animation:st .26s cubic-bezier(.2,.7,.2,1)}.pa{animation-name:pa}@keyframes st{from{opacity:.2;transform:translateY(8px)}}@keyframes pa{from{opacity:0;transform:translateY(34px) rotate(1.2deg)}}}
[data-theme=contrast] .row[aria-current=true]{background:#ffff01;color:#000}[data-theme=contrast] .row:hover:not([aria-current=true]){color:var(--link)}[data-theme=contrast] .of-link{color:var(--link)}`;

export const js = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const SCRIPT = String.raw`
(()=>{'use strict';
const W=__WORDS__,ORIGIN=__ORIGIN__,T=window.microsoftTeams,main=document.getElementById('main'),root=document.documentElement,el=PL.el;
let lang=root.lang==='nl'?'nl':'en',shown='',ready=false,going=false,asks=true,data=null,at='';
const w=(k)=>W[lang][k];
const theme=(t)=>{root.dataset.theme=t==='dark'||t==='glass'?'dark':t==='contrast'?'contrast':'default'};
${/* Only Purser's own pages, and by Teams, which hands them to the person's own browser. Without Teams the link does it by itself. */""}
const to=(url,words)=>{const a=PL.go(words);a.href=typeof url==='string'&&url.startsWith(ORIGIN+'/')?url:ORIGIN+'/';a.target='_blank';a.rel='noopener noreferrer';
  a.addEventListener('click',(e)=>{if(!ready)return;e.preventDefault();T.app.openLink(a.href).catch(()=>{window.open(a.href,'_blank','noopener')})});return a};
const act=(b,run)=>{b.addEventListener('click',run);return b};
const again=()=>act(PL.link(w('again'),{tag:'button'}),()=>look(true));
const set=(kids)=>{const had=main.contains(document.activeElement);delete main.dataset.one;at='';main.replaceChildren(...kids);main.setAttribute('aria-busy','false');if(had){const h=main.querySelector('h1');if(h){h.tabIndex=-1;h.focus({preventScroll:true})}}};
const head=(text,small)=>{const h=PL.h(text,{small});h.setAttribute('aria-live','polite');return h};
${/* A screen without an invoice: what is so, one thing to do, and a sheet with nothing on it yet. */""}
const screen=(o)=>set([el('div','no',[el('div','',[head(o.h),PL.p(o.p),...o.act]),o.icon?PL.blank({icon:o.icon,label:o.tag}):null])]);
${/* An account that is not tied, or no token: looked at again when the person comes back to the tab, not by the clock. */""}
const box=(k,todo)=>{asks=k==='away';if(shown===lang+k)return;shown=lang+k;screen({h:w(k+'_h')+'.',p:w(k),act:[todo],icon:k==='tie'?'lock':k==='away'?'clock':'x',tag:w(k+'_t')})};
const wide=matchMedia('(min-width: 780px)'),SIGN={waits:'feather',stopped:'x',unsure:'triangle-alert',sent_back:'triangle-alert',ready:'check',paid:'check'};
const same=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
const row=(r)=>{const due=r.late&&same(r.brief,r.due),b=act(el('button','row '+r.state,[el('b','',r.supplier),el('span','amt',r.amount),el('span','say',[PL.icon(SIGN[r.state]||'clock'),el('span',due?'late up':'up',r.brief)]),r.late&&!due?el('span','late up',r.due):null]),()=>open(r.id,true));b.type='button';b.dataset.id=r.id;return b};
const rowsOf=(g)=>[el('h2','',g.title+' ('+g.count+')'),el('ul','',g.rows.map((r)=>el('li','',row(r)))),g.more?el('p','note',g.more):null];
const all=()=>data?data.groups.flatMap((g)=>g.rows):[];
${/* The list again, and the invoice beside it only where something of it changed: who reads it is not disturbed. */""}
const draw=(d)=>{asks=true;root.lang=d.lang;const key=JSON.stringify({...d,as_of:''});
  if(key!==shown){const was=all().find((r)=>r.id===at),keep=at,had=document.activeElement&&document.activeElement.dataset?document.activeElement.dataset.id:'',list=main.querySelector('.list'),top=list?list.scrollTop:0,opened=!!main.querySelector('details[open]'),one=main.querySelector('.one'),phone=main.dataset.one;
    data=d;shown=key;
    if(!all().length)screen({h:d.heading,p:w('none'),act:[again(),el('p','fine asof','')]});
    else{const mine=d.groups.filter((g)=>g.first),rest=d.groups.filter((g)=>!g.first),words=[head(d.lines.length>1?d.lines.flatMap((x,i)=>i?[' ',el('span','low'+(x===d.red?' red':''),x)]:[el('span','',x)]):d.heading,true),d.sum.figure?el('p','sum',[el('b','',d.sum.figure),el('span','',d.sum.label),d.sum.late?el('span','late',d.sum.late):null]):null],kids=[d.sum.figure?PL.band(words):el('header','',words)];
      if(d.note)kids.push(el('p','note',d.note));for(const g of mine)kids.push(...rowsOf(g));
      if(rest.length){const more=el('details','',[el('summary','',d.more_h),...rest.flatMap(rowsOf)]);more.open=opened||!mine.length;kids.push(more)}
      kids.push(el('div','end',[el('b','',d.test),el('span','asof',''),again()]));
      const nav=el('nav','list',kids);nav.setAttribute('aria-label',w('list'));
      const now=all().find((r)=>r.id===keep),stay=one&&now&&JSON.stringify(now)===JSON.stringify(was);
      set([el('div','two',[nav,stay?one:el('section','one','')])]);
      nav.scrollTop=top;if(had){const b=[...nav.querySelectorAll('.row')].find((x)=>x.dataset.id===had);if(b)b.focus({preventScroll:true})}
      if(stay){at=keep;mark();if(phone)main.dataset.one='1'}else if(now)open(keep,false,!!phone);else if(wide.matches)open(all()[0].id,false)}}
  ${/* The time alone is no news: the rows stay where they are, and nobody is read all of them again. */""}
  const t=main.querySelector('.asof');if(t)t.textContent=d.as_of;for(const x of main.querySelectorAll('.gone'))x.remove()};
const mark=()=>{for(const b of main.querySelectorAll('.row'))if(b.dataset.id===at)b.setAttribute('aria-current','true');else b.removeAttribute('aria-current')};
${/* One invoice: what the list knows of it at once; the paper, the checks and why it is held when Purser gave them. */""}
async function open(id,asked,phone){const r=all().find((x)=>x.id===id),one=main.querySelector('.one');if(!r||!one)return;at=id;mark();
  const back=act(PL.link(w('back'),{tag:'button',icon:'arrow-left'}),()=>{if(history.state&&history.state.one)history.back();else shut()});back.classList.add('back');
  const go=to(r.url,r.act),here=wide.matches?go:null,by=el('p','by',[el('b','',r.supplier),r.due?el('span','up'+(r.late?' late':''),r.due):null]),so=el('p','so '+r.state,r.label+'.'),why=el('div',''),checks=el('div',''),sheet=el('div','pa',PL.blank({}));
  ${/* What waits for this person stands on ink, its amount in empty rings under the pen. Everything else begins on paper. */""}
  const turn=r.state==='waits'&&r.mine,h=turn?PL.h(r.label+'.',{tag:'h2'}):el('h2','am'+(r.amount.length>11?' long':''),r.amount),top=turn?PL.band(el('div','ho',[el('div','',[back,h,by,why,here]),PL.waits({amount:r.amount,say:w('pen')})])):null;
  const st=el('div','st',turn?[checks,sheet]:[el('div','',[back,h,so,by,why,here]),sheet,checks]);st.setAttribute('aria-busy','true');one.replaceChildren(...[top,st,here?null:el('div','bar',go)].filter(Boolean));one.scrollTop=0;
  if(!wide.matches&&(asked||phone)){if(asked)history.pushState({one:id},'');main.dataset.one='1';scrollTo(0,0);h.tabIndex=-1;h.focus({preventScroll:true})}
  let d=null;try{d=await ask('/v1/teams/mine/'+encodeURIComponent(id))}catch{}
  if(at!==id||!st.isConnected)return;st.removeAttribute('aria-busy');
  if(!d||!d.paper){why.append(el('p','then',w('gone')));return}
  const y=d.reason;if(y){so.textContent=y.why;if(y.known&&y.here)why.append(PL.pair(y.known,y.here));for(const q of y.quotes)why.append(PL.quote(q.text,q.where));if(y.note||y.next)why.append(el('p','then',[y.note?el('span','',y.note+' '):null,y.next]))}
  else if(d.says)why.append(el('p','then',d.says));
  if(d.checks.length)checks.append(el('h3','',d.checks_h),PL.checks(d.checks));if(['waits','ready','stopped'].includes(r.state))checks.append(el('p','fine',d.foot));
  sheet.replaceChildren(PL.paper(d.paper));
  ${/* The same paper beside itself in the reader's language, behind one press (./translateView.ts); only where the server offers it. */""}
  if(d.read_in&&typeof PurserTwo==='function'){const b=PL.go(d.read_in.go,{tag:'button',wide:true}),said=el('p','fine','');sheet.append(el('div','rd',[b,said]));
    act(b,async()=>{const had=one.querySelector('#bsd');if(had){had.remove();return}b.disabled=true;said.textContent=w('busy');let x=null;try{x=await ask('/v1/teams/mine/'+encodeURIComponent(id)+'/translation',{to:d.read_in.to})}catch{}b.disabled=false;said.textContent=x&&x.rows?'':x&&x.says||w('gone');
      if(!x||!x.rows||at!==id||!st.isConnected)return;const s=PurserTwo(x,{nl:d.read_in.to==='nl',close:()=>{s.remove();b.focus()}});st.before(s);s.focus({preventScroll:true});s.scrollIntoView({block:'start'})})}
  ${/* A signed one shows what the signature left: the note with its seal, drawn from the very terms. Never one that is held; the server gives none for it. */""}
  const nt=d.note&&!y&&r.state!=='stopped'&&r.state!=='unsure'&&r.state!=='sent_back'?PL.note(d.note):null;
  if(nt){const b=PL.band([back,el('div','nh',[el('div','',[h,by]),here]),el('div','nt',[w('note_en')?el('p','',w('note_en')):null,nt,el('p','',d.note.says)])]);h.className='of-h';h.textContent=r.label+'.';st.replaceChildren(checks,sheet);st.before(b)}}
${/* Back to the list, from the page's own button, the browser's or Teams' own (its phone apps have one). */""}
const shut=()=>{const id=at;delete main.dataset.one;const b=[...main.querySelectorAll('.row')].find((x)=>x.dataset.id===id);if(b)b.focus()};
addEventListener('popstate',()=>{if(main.dataset.one)shut()});
wide.addEventListener('change',()=>{const phone=!!main.dataset.one;if(wide.matches)delete main.dataset.one;if(data&&all().length&&(at||wide.matches))open(at||all()[0].id,false,phone)});
const late=(p,ms)=>Promise.race([p,new Promise((_ok,no)=>setTimeout(()=>no(new Error('late')),ms))]);
const failed=()=>{if(shown[0]==='{'){if(!main.querySelector('.gone')){main.prepend(el('p','gone',w('old')))}}else box('away',act(PL.go(w('again'),{tag:'button'}),()=>look(true)))};
${/* An answer of Purser's to whoever is signed in to Teams; the status where it gave none that fits, or no token. */""}
const ask=async(path,body)=>{let token;try{token=await late(T.authentication.getAuthToken(),20000)}catch{return {none:'token'}}
  const r=await fetch(path+'?lang='+lang,{method:body?'POST':'GET',...(body?{body:JSON.stringify(body)}:{}),headers:{authorization:'Bearer '+token,...(body?{'content-type':'application/json'}:{})},cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)}),d=await r.json().catch(()=>null);
  return r.ok?d:{none:r.status===401?'token':r.status===403&&d&&d.code==='not_tied'?'tie':'away',says:d&&typeof d.error==='string'?d.error:''}};
async function look(asked){if(going)return;going=true;if(asked)main.setAttribute('aria-busy','true');
  try{const d=await ask('/v1/teams/mine');
    if(d&&Array.isArray(d.groups))draw(d);
    else if(d&&d.none==='tie')box('tie',to(ORIGIN+'/#/connections',w('tie_b')));
    else if(d&&d.none==='token')box('token',to(ORIGIN+'/',w('open_b')));
    else failed();
  }catch{failed()}finally{going=false;main.setAttribute('aria-busy','false')}}
(async()=>{try{if(!T)throw new Error('none');await late(T.app.initialize(),8000);ready=true}catch{return box('outside',to(ORIGIN+'/',w('open_b')))}
  try{const c=await late(T.app.getContext(),5000);theme(c.app.theme);lang=/^nl\b/i.test(c.app.locale||'')?'nl':'en';root.lang=lang;document.title=w('title')}catch{}
  try{T.app.registerOnThemeChangeHandler(theme)}catch{}
  try{if(T.pages.backStack.isSupported())T.pages.backStack.registerBackButtonHandler(()=>{if(!main.dataset.one)return false;if(history.state&&history.state.one)history.back();else shut();return true})}catch{}
  await look();
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)look()});
  setInterval(()=>{if(asks&&!document.hidden)look()},60000)})();
})();`;

export function tabPage(o: { origin: string; nonce: string; theme: Theme; lang: Lang; lib?: { src: string; integrity: string }; /** What another part adds to the page: its style, and its script's own names. */ more?: { css: string; js: string } }): string {
  const lib = o.lib ?? TEAMS_JS, w = WORDS[o.lang];
  return `<!doctype html><html lang="${o.lang}" data-theme="${o.theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${w.title}</title><style nonce="${o.nonce}">${CSS}${o.more?.css ?? ""}</style></head>
<body><main id="main" aria-busy="true"><h1 class="of-h">${w.busy}</h1></main>
<script nonce="${o.nonce}" src="${lib.src}" integrity="${lib.integrity}" crossorigin="anonymous"></script>
<script nonce="${o.nonce}">${officeJs(["lock"], { seal: true })}${o.more?.js ?? ""}${SCRIPT.replace("__WORDS__", () => js(WORDS)).replace("__ORIGIN__", () => js(o.origin))}</script></body></html>`;
}

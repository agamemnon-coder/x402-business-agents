// Settings' layout in the console (#/settings; 20 Dec 2026, the owner: the settings felt cluttered, two big cards side by
// side all the way down; "veel strakker"). Presentation only: which cards a person sees, what each card asks the API and
// who may change what stay exactly as settingsView (./console.ts) and the cards decide. This module only arranges them:
//   - it opens on an overview (24 Dec 2026: the page was 1,460 words and 14,700 px long): every section once, in four
//     groups (You, Company, Safety, Advanced), with what is in it and, where a card says so, how it stands now. A warning
//     on a card (nobody can approve payments) stands above them, in its own words, and opens its section;
//   - a section opens alone (#/settings?at=people), with the others in a list beside it; on a phone, the way back above it.
//     Opening one asks the API nothing: every card is on the page from the start, the others only not shown;
//   - a search box filters every setting as one types, in all sections at once;
//   - a simple setting is a row (its title and one line on the left, its control on the right: a switch, a select or a
//     button), and signing out is a card of its own;
//   - a deep link (#/settings?at=estop) opens its section and lands on its card: unfolded, with the focus on the card
//     itself and never on its switch or button (settingsLand);
//   - which sections and cards there are, and who sees them, is one list (./settingsList.ts), read by the search too.
// Elements only through el(), text as text, no style attribute; the switch is a native checkbox with role="switch", so
// the keyboard and a screen reader get it for free. Motion stops under prefers-reduced-motion. Words in src/ui/i18n.ts
// (cs.set.*), English and Dutch.

import { findText, SETTINGS } from "./settingsList.js";

const LIST = JSON.stringify(SETTINGS.map((s) => ({ ...s, cards: s.cards.map(({ id, h, see, ask, row }, i) => ({ id, h, see, ask, row, f: findText(s, s.cards[i]!) })) }))).replace(/</g, "\\u003c");

export const SETTINGS_JS = String.raw`
// --- Settings' layout (./consoleSettings.ts) -----------------------------------------------------------------------------
const SET_GROUPS=['you','company','safety','advanced'];
const SET_LIST=` + LIST + String.raw`;
const inLang=(h)=>h[NL?1:0];
// Who sees a card, by what GET /v1/me said.
const setMay=(m,s)=>(m.scopes||[]).includes(s),setHere=(m)=>m.kind==='session';
const SET_SEE={all:()=>true,person:(m)=>setHere(m)&&!!m.user,account:(m)=>setHere(m)&&!m.demo,real:(m)=>!m.demo,owner:(m)=>setMay(m,'admin'),notOwner:(m)=>!setMay(m,'admin'),
  ownerHere:(m)=>setMay(m,'admin')&&setHere(m)&&!m.demo,ownerReal:(m)=>setMay(m,'admin')&&!m.demo,approver:(m)=>!!CFG.engine&&setHere(m)&&!setMay(m,'admin')&&setMay(m,'approve'),
  keyInSecurity:(m)=>!!CFG.engine&&SET_SEE.ownerHere(m)&&setMay(m,'approve'),passkey:(m)=>setHere(m)&&m.signed_in_with==='passkey'&&!m.demo,
  engine:(m)=>!!CFG.engine&&!m.demo,engineHere:(m)=>!!CFG.engine&&setHere(m),centre:(m)=>securityShown(m),leave:(m)=>offboardingShown(m)};
// What only the API knows, asked once a sign-in, when a search finds such a setting. No answer: it is not offered.
const SET_ASK={identities:()=>api('/v1/me/identities').then((r)=>!!(r.offered.length||r.linked.length)),engine:()=>engineStatus().then((e)=>!!(e&&e.emergency_stop)),
  continuity:(m)=>engineStatus().then((e)=>continuityShown(m,e)),keylog:async(m)=>!!CFG.engine&&keyLogShown(m,await api('/v1/engine/keylog'))};
let SET_SAID={token:null};
function setAsked(k,m,then){if(!S)return false;if(SET_SAID.token!==S.token)SET_SAID={token:S.token};const said=SET_SAID;
  if(!(k in said)){said[k]=null;Promise.resolve().then(()=>SET_ASK[k](m)).then((x)=>!!x,()=>false).then((x)=>{said[k]=x;if(x&&said===SET_SAID)then()})}return said[k]===true}
// The settings a search finds, for this person: every typed word in the title, the section or its other words, in either
// language; a title that starts with what was typed goes first. It reads, and opens nothing. then: draw again.
function settingsFind(q,m,then){
  const ws=String(q||'').trim().toLowerCase().split(/\s+/).filter(Boolean);if(!m||!ws.length||ws.join('').length<2)return [];const out=[];
  for(const s of SET_LIST)for(const c of s.cards){if(!c.h||!SET_SEE[c.see](m)||!ws.every((w)=>c.f.includes(w)))continue;if(c.ask&&!setAsked(c.ask,m,then))continue;
    const h=inLang(c.h),sec=inLang(s.h),n=c.h.map((x)=>x.toLowerCase()),typed=ws.join(' ');
    out.push({id:c.id,icon:s.icon,h,sec:sec===h?t('cs.set.g.'+s.group):sec,rank:n.some((x)=>x.startsWith(typed))?0:n.some((x)=>x.includes(typed))?1:2})}
  return out.sort((a,b)=>a.rank-b.rank)}
// The page's sections from the list: cards holds what each card is by its id (nothing when it has nothing to show).
function settingsOf(cards,m){return SET_LIST.map((s)=>settingsSection(s.key,s.group,s.icon,inLang(s.h),inLang(s.sub),s.cards.filter((c)=>!c.row&&SET_SEE[c.see](m)).map((c)=>{const n=cards[c.id];if(n&&!n.id)n.id=c.id;return n})))}
// Landing on a setting (?at=its id, or its section's name): unfold what it is in, bring it into view, focus it.
function settingsLand(q){
  SET_PAGE.say();
  const at=q&&q.get&&q.get('at');if(!at||!/^[a-z-]{1,30}$/.test(at))return;
  const own=SET_LIST.some((s)=>s.cards.some((c)=>c.id===at)),sec=SET_LIST.find((s)=>s.key===at||s.cards.some((c)=>c.id===at));
  const n=(own||!sec?document.getElementById(at):null)||(sec?document.getElementById('set-'+sec.key):null)||document.getElementById(at);if(!n)return;
  const inn=n.closest('.set-sec');if(inn)SET_PAGE.open(inn);
  for(let d=n.closest('details');d;d=d.parentElement&&d.parentElement.closest('details'))d.open=true;
  if(!n.hasAttribute('tabindex'))n.tabIndex=-1;
  n.scrollIntoView({block:n.classList.contains('set-row')?'center':'start'});n.focus({preventScroll:true});
  // A whole part is alone on the page already; a card or a row in it is shown with a ring for a moment.
  if(n!==inn){n.classList.add('flash');setTimeout(()=>n.classList.remove('flash'),1600)}}
// A switch: a native checkbox (keyboard, form semantics and its checked state as they are) shown as a switch, its
// aria-checked kept equal to checked however checked changes (a click, or a card putting it back after a refusal).
function settingsToggle(id,checked){
  const i=el('input','set-sw');i.type='checkbox';i.id=id;i.setAttribute('role','switch');
  const d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'checked');
  Object.defineProperty(i,'checked',{configurable:true,get(){return d.get.call(this)},set(v){d.set.call(this,v);this.setAttribute('aria-checked',String(!!v))}});
  i.addEventListener('change',()=>i.setAttribute('aria-checked',String(i.checked)));
  i.checked=!!checked;return i}
// One setting as a row: the title (a label when the control is a field: o.for, the field's id) and its control side by
// side, one line of description under the title. A single control stays the title's next sibling (label + select).
function settingsRow(title,desc,control,o){o=o||{};
  const r=el('div','set-row'+(o.cls?' '+o.cls:''));if(o.id)r.id=o.id;
  const tt=el(o.for?'label':'span','set-rt',[o.icon?ic(o.icon):null,title]);if(o.for)tt.htmlFor=o.for;r.append(tt);
  const cs=[].concat(control??[]).filter((x)=>x!==null&&x!==undefined&&x!==false);
  // How it folds on a phone: a value or a switch stays beside its title; a field or a button goes under it.
  if(!desc)r.classList.add('set-one');
  if(cs.length===1&&cs[0] instanceof Element){if(cs[0].classList.contains('set-sw'))r.classList.add('set-sw-row');else if(!desc&&cs[0].classList.contains('set-val'))r.classList.add('set-kv')}
  if(cs.length===1&&cs[0] instanceof Element){cs[0].classList.add('set-rc');r.append(cs[0])}
  else if(cs.length)r.append(el('div','set-rc',cs));
  if(desc)r.append(el('p','set-rd',desc));
  return r}
// A card of rows (and whatever else a card holds under them: a message, a note).
function settingsCard(kids,o){o=o||{};const c=el('div','card panel set-card'+(o.cls?' '+o.cls:''),kids);if(o.id)c.id=o.id;return c}
// A section: its small heading and its cards; nothing when none of its cards is there for this person.
function settingsSection(key,group,icon,title,sub,kids){
  const ks=[].concat(kids).filter(Boolean);if(!ks.length)return null;
  const s=el('section','set-sec',[el('h2','set-sh',title),...ks]);s.id='set-'+key;s.tabIndex=-1;
  s.dataset.group=group;s.dataset.icon=icon;s.dataset.title=title;s.dataset.sub=sub;return s}
// How a section stands now, in the words its own card shows; nothing where the card says nothing. bad: its card warns.
const SET_NOW={ownbank:'.set-val',notify:'.pill',estop:'.pill'};
function settingsNow(s){const key=s.id.slice(4),w=[...s.querySelectorAll('.note-warn')].find((n)=>!n.closest('[hidden]:not(.set-sec)'));if(w)return {bad:true,text:w.textContent};
  if(key==='people'){const n=s.querySelectorAll('table.ppl tbody tr').length;return n?{text:inLang(n===1?['1 person','1 persoon']:[n+' people',n+' personen'])}:null}
  const n=SET_NOW[key]&&s.querySelector(SET_NOW[key]);return n&&n.textContent.trim()?{bad:n.matches('.pill.bad'),text:n.textContent.trim()}:null}
// The page now on the screen: open(section) shows one alone, open(null) the overview; say() reads the states again.
let SET_PAGE={open(){},say(){}};
// The page: the overview, or one section with the others in a list beside it, or what a search finds.
function settingsPage(sections){
  const secs=sections.filter(Boolean);let one=null;
  const main=el('div','set-main',secs);main.id='set-main';
  const q=el('input','field set-q');q.type='search';q.id='set-q';q.autocomplete='off';q.spellcheck=false;
  q.placeholder=t('cs.set.search');q.setAttribute('aria-label',t('cs.set.search'));q.setAttribute('aria-controls','set-main');
  const none=el('p','set-none');none.hidden=true;none.setAttribute('role','status');
  const nav=el('nav','set-nav');nav.setAttribute('aria-label',t('cs.set.nav'));const over=el('nav','set-over');over.setAttribute('aria-label',t('cs.set.nav'));
  const links=new Map(),says=new Map();
  // A link: a plain click opens it here, any other (a new tab) and Back go by its address.
  const link=(cls,kids,s)=>{const a=el('a',cls,kids);a.href='#/settings'+(s?'?at='+s.id.slice(4):'');
    a.onclick=(e)=>{if(e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();q.value='';settingsFilter(secs,links,'',none);
      if(location.hash!==a.getAttribute('href'))history.pushState(null,'',a.getAttribute('href'));
      const was=one;open(s);scrollTo(0,0);const f=s||says.get(was)?.row;if(f)f.focus({preventScroll:true})};return a};
  const back=link('set-back',[ic('arrow-left'),el('span','',inLang(['All settings','Alle instellingen']))],null);
  const cols=[el('div','set-oc'),el('div','set-oc')];const warns=el('div','set-warns');over.append(warns,...cols);
  for(const g of SET_GROUPS){const mine=secs.filter((s)=>s.dataset.group===g);if(!mine.length)continue;
    const ul=el('ul','set-nl'),ol=el('ul','set-ol');
    for(const s of mine){const b=link('set-nb',[ic(s.dataset.icon),el('span','',s.dataset.title)],s);links.set(s,b);ul.append(el('li','',[b]));
      const sub=el('span','set-os',s.dataset.sub),now=el('span','set-on'),row=link('set-or',[ic(s.dataset.icon),el('span','set-ot',[el('b','',s.dataset.title),sub]),now,ic('chevron-right')],s);
      says.set(s,{row,sub,now});ol.append(el('li','',[row]))}
    nav.append(el('div','set-ng',[el('p','set-ngl',t('cs.set.g.'+g)),ul]));cols[g==='you'||g==='company'?0:1].append(el('h2','set-og',t('cs.set.g.'+g)),ol)}
  const body=el('div','set-body',[over,none,main]),wrap=el('div','set-wrap',[el('aside','set-side',[back,el('div','set-find',[ic('search'),q]),nav]),body]);
  function mode(){const typed=!!q.value.trim();wrap.dataset.mode=typed?'find':one?'one':'all';for(const s of secs)s.hidden=!typed&&s!==one;
    for(const [s,b] of links){if(s===one&&!typed)b.setAttribute('aria-current','true');else b.removeAttribute('aria-current')}}
  function open(s){one=s||null;mode();if(!s)say()}
  function say(){warns.replaceChildren();for(const [s,x] of says){const n=settingsNow(s);x.now.textContent=n&&!n.bad?n.text:'';
    if(n&&n.bad)warns.append(link('set-warn',[ic('triangle-alert'),el('span','set-ot',[el('b','',n.text),el('span','set-os',s.dataset.title)]),ic('chevron-right')],s))}}
  q.addEventListener('input',()=>{settingsFilter(secs,links,q.value,none);mode()});
  q.addEventListener('keydown',(e)=>{if(e.key==='Escape'&&q.value){e.preventDefault();q.value='';settingsFilter(secs,links,'',none);mode()}});
  SET_PAGE={open,say};open(null);
  return wrap}
// The search: a row, or a card without rows, stays when its words hold what was typed (a section's own title keeps the
// whole section); the rest is set aside with a class, never removed, so clearing the box brings everything back as it was.
function settingsFilter(secs,links,typed,none){
  const q=String(typed||'').trim().toLowerCase();const words=(n)=>String(n.textContent||'').toLowerCase();let any=0;
  for(const s of secs){const all=!q||String(s.dataset.title||'').toLowerCase().includes(q);let shown=0;
    for(const c of s.children){if(c.classList.contains('set-sh'))continue;
      const rows=[...c.querySelectorAll('.set-row')];let hit;
      if(rows.length){let n=0;for(const r of rows){const h=all||words(r).includes(q);r.classList.toggle('set-miss',!h);if(h)n++}hit=all||n>0}
      else hit=all||words(c).includes(q);
      c.classList.toggle('set-miss',!hit);if(hit)shown++}
    s.classList.toggle('set-miss',!shown);const b=links.get(s);if(b)b.parentElement.classList.toggle('set-miss',!shown);if(shown)any++}
  none.hidden=!!any;none.textContent=any?'':t('cs.set.none',{q:String(typed||'').trim()})}
`;

export const SETTINGS_CSS = String.raw`
/* --- Settings (./consoleSettings.ts): a sub-navigation beside sections of quiet row cards ------------------------------ */
.signed-in #view .set-wrap { display: grid; grid-template-columns: 236px minmax(0, 1fr); gap: 36px; align-items: start; }
.signed-in #view .set-side { position: sticky; top: 96px; display: grid; gap: 18px; max-height: calc(100vh - 120px); overflow: auto; padding: 2px 2px 12px; }
.signed-in #view .set-sec[hidden], .signed-in #view .set-wrap:not([data-mode="all"]) .set-over, .signed-in #view .set-wrap[data-mode="all"] :is(.set-nav, .set-back) { display: none; }
.signed-in #view .set-wrap[data-mode="all"] { grid-template-columns: minmax(0, 1fr); gap: 26px; } .signed-in #view .set-wrap[data-mode="all"] .set-side { position: static; max-width: 420px; }
.signed-in #view .set-back { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; color: var(--text); font-weight: 600; font-size: 15px; text-decoration: none; }
/* The overview: every section once, as rows on the ground. */
.signed-in #view .set-over { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 56px; align-items: start; }
.signed-in #view .set-ol { list-style: none; margin: 0 0 30px; padding: 0; border-top: 1px solid var(--border); }
.signed-in #view .set-or { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto 16px; align-items: center; gap: 4px 14px; min-height: 66px; padding: 10px 4px; border-bottom: 1px solid var(--border); color: var(--text); text-decoration: none; }
.signed-in #view .set-or .ic { display: inline-flex; color: var(--muted); } .signed-in #view .set-or:hover { background: var(--sunken); }
.signed-in #view .set-ot { display: grid; gap: 2px; min-width: 0; } .signed-in #view .set-ot b { font-weight: 600; font-size: 16px; } .signed-in #view .set-os { font-size: 14px; line-height: 1.4; color: var(--muted); }
.signed-in #view .set-on { font-size: 14px; color: var(--muted); text-align: right; max-width: 170px; overflow-wrap: anywhere; }
/* What a card warns about comes first: the one lifted sheet of the overview. */
.signed-in #view .set-warns { grid-column: 1 / -1; display: grid; gap: 10px; margin: 0 0 30px; } .signed-in #view .set-warns:empty { display: none; }
.signed-in #view a.set-warn { display: grid; grid-template-columns: 24px minmax(0, 1fr) 16px; align-items: center; gap: 4px 16px; padding: 18px 20px; border: 1px solid var(--text); border-radius: 12px; background: var(--surface); color: var(--text); text-decoration: none; } .signed-in #view .set-warn > .ic { display: inline-flex; }
.signed-in #view .set-warn:focus-visible, .signed-in #view .set-or:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; border-radius: 12px; }
@media (max-width: 1100px) { .signed-in #view .set-over { grid-template-columns: minmax(0, 1fr); } }
.signed-in #view .set-find { position: relative; }
.signed-in #view .set-find > .ic { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--faint, var(--muted)); display: inline-flex; pointer-events: none; }
.signed-in #view .set-find > .ic svg { width: 15px; height: 15px; }
.signed-in #view input.set-q { padding: 9px 12px 9px 34px; font-size: 13.5px; border-radius: 10px; background: var(--cl-glass, var(--surface)); }
.signed-in #view .set-nav { display: grid; gap: 16px; }
.signed-in #view .set-ngl { margin: 0 0 6px 10px; font-size: 10.5px; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: var(--faint, var(--muted)); }
.signed-in #view .set-nl { list-style: none; margin: 0; padding: 0; display: grid; gap: 1px; }
.signed-in #view .set-nb { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 36px; padding: 7px 10px; border: 0; border-radius: 9px; background: transparent; color: color-mix(in srgb, var(--text) 78%, var(--muted)); font: inherit; font-size: 13.5px; font-weight: 450; text-align: left; cursor: pointer; transition: background-color .15s ease, color .15s ease; }
.signed-in #view .set-nb .ic { display: inline-flex; color: var(--faint, var(--muted)); }
.signed-in #view .set-nb .ic svg { width: 16px; height: 16px; }
.signed-in #view .set-nb:hover { background: color-mix(in srgb, var(--text) 5%, transparent); color: var(--text); }
.signed-in #view .set-nb[aria-current="true"] { background: color-mix(in srgb, var(--accent) 12%, transparent); color: var(--text); font-weight: 550; }
.signed-in #view .set-nb[aria-current="true"] .ic { color: var(--accent); }
.signed-in #view .set-nb:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.signed-in #view .set-body { min-width: 0; }
.signed-in #view .set-main { display: grid; gap: 34px; min-width: 0; }
.signed-in #view .set-none { margin: 0 0 16px; padding: 28px 20px; text-align: center; color: var(--muted); border: 1px dashed var(--cl-line, var(--border)); border-radius: 14px; }
.signed-in #view .set-sec { display: grid; gap: 12px; min-width: 0; scroll-margin-top: 96px; }
.signed-in #view .set-sec:focus { outline: none; }
.signed-in #view .set-sec:focus-visible > .set-sh { color: var(--accent); }
.signed-in #view .set-sec > h2.set-sh { margin: 0 0 0 4px; font-size: 11.5px; font-weight: 500 !important; letter-spacing: .13em; text-transform: uppercase; color: var(--faint, var(--muted)); }
.signed-in #view .set-sec > .card { margin: 0; scroll-margin-top: 96px; }
.signed-in #view .set-miss { display: none !important; }
/* A row the search opened: the ring inside the card, which clips what stands out of it. */
.signed-in #view .set-row:focus-visible { outline: 2px solid var(--accent); outline-offset: -3px; border-radius: 11px; }
.signed-in #view .set-row.flash { outline-offset: -3px; }
/* A card of rows: no padding of its own, a hairline between rows. */
.signed-in #view .card.set-card { padding: 2px 0; overflow: hidden; }
.signed-in #view .card.set-card > :not(.set-row) { margin-left: 20px; margin-right: 20px; }
.signed-in #view .card.set-card > :not(.set-row):last-child:not(:empty) { margin-bottom: 14px; }
.signed-in #view .set-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "t c" "d c"; column-gap: 24px; row-gap: 3px; align-items: center; padding: 15px 20px; border-top: 1px solid var(--cl-line, var(--border)); min-width: 0; }
.signed-in #view .set-row.set-one { grid-template-areas: "t c"; }
.signed-in #view .set-card > .set-row:first-child, .signed-in #view .set-card > .set-miss + .set-row { border-top: 0; }
.signed-in #view .set-rt { grid-area: t; display: inline-flex; align-items: center; gap: 8px; margin: 0; font-size: 14.5px; font-weight: 500; color: var(--text); line-height: 1.35; min-width: 0; }
.signed-in #view .set-rt .ic { display: inline-flex; color: var(--faint, var(--muted)); }
.signed-in #view .set-rt .ic svg { width: 16px; height: 16px; }
.signed-in #view .set-rd { grid-area: d; margin: 0; font-size: 13px; line-height: 1.5; color: var(--muted); max-width: 64ch; overflow-wrap: anywhere; }
.signed-in #view .set-rc { grid-area: c; justify-self: end; display: inline-flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; min-width: 0; max-width: 100%; }
.signed-in #view select.set-rc, .signed-in #view .set-rc select { width: auto; min-width: 180px; max-width: 100%; padding: 8px 12px; border-radius: 10px; font-size: 13.5px; }
.signed-in #view .set-rc .btn, .signed-in #view .btn.set-rc { white-space: nowrap; }
.signed-in #view .set-val { color: var(--text); font-size: 14px; text-align: right; overflow-wrap: anywhere; }
.signed-in #view .set-val.mono, .signed-in #view .set-rc code { font-size: 12.5px; }
.signed-in #view .set-rc code { padding: 4px 8px; border-radius: 7px; background: color-mix(in srgb, var(--text) 6%, transparent); overflow-wrap: anywhere; }
/* The profile's head row: the initials, the name and the role. */
.signed-in #view .set-row.set-me { grid-template-columns: auto minmax(0, 1fr); grid-template-areas: "c t" "c d"; padding-top: 18px; padding-bottom: 18px; }
.signed-in #view .set-row.set-me .set-rc { justify-self: start; }
.signed-in #view .set-row.set-me .set-rt { font-size: 16px; }
.signed-in #view .set-row.set-me .sav { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent); font-weight: 600; font-size: 15px; }
/* The switch: a native checkbox, drawn as a track and a knob. */
.signed-in #view input.set-sw { -webkit-appearance: none; appearance: none; position: relative; flex: none; width: 42px; height: 24px; margin: 0; border-radius: 999px; border: 1px solid var(--cl-line, var(--border)); background: color-mix(in srgb, var(--muted) 30%, transparent); cursor: pointer; transition: background-color .18s ease, border-color .18s ease; }
.signed-in #view input.set-sw::before { content: ""; position: absolute; top: 2px; left: 2px; width: 18px; height: 18px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(11, 16, 32, .35); transition: transform .18s var(--cl-ease, ease); }
.signed-in #view input.set-sw:checked { background: var(--accent); border-color: var(--accent); }
.signed-in #view input.set-sw:checked::before { transform: translateX(18px); }
.signed-in #view input.set-sw:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; box-shadow: none; }
.signed-in #view input.set-sw:disabled { opacity: .55; cursor: progress; }
/* Feedback: the text under its row, the button under the text. */
.signed-in #view .set-fbx { display: grid; gap: 10px; justify-items: end; margin-bottom: 16px; }
.signed-in #view .set-fbx textarea { width: 100%; box-sizing: border-box; min-height: 84px; font: inherit; padding: 10px 12px; }
/* A card's lead row (what the rows under it are), quieter than the rows. */
.signed-in #view .set-row.set-lead { background: color-mix(in srgb, var(--text) 2.5%, transparent); }
.signed-in #view .set-row.set-cur .set-rt { color: var(--accent); }
/* A row's message (a note under the rows). */
.signed-in #view .set-card [role="status"]:empty { display: none; }
/* The larger cards (people, keys, recovery, the key log, offboarding) keep their own insides, in the same frame. */
.signed-in #view .set-card > h2.sub-h, .signed-in #view .set-card > h3 { margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--cl-line, var(--border)); font-size: 14.5px; }
.signed-in #view #set-offboarding > .card { border-color: color-mix(in srgb, var(--bad) 28%, var(--cl-line, var(--border))); }
.signed-in #view .set-sec > .card:not(.set-card) { padding: 20px; }
.signed-in #view .set-sec > .card:not(.set-card) > h2:first-child { font-size: 15px; margin-top: 0; }
@media (max-width: 900px) {
  .signed-in #view .set-wrap { grid-template-columns: minmax(0, 1fr); gap: 18px; }
  .signed-in #view .set-side { position: static; max-height: none; overflow: visible; padding: 0; }
  .signed-in #view .set-wrap .set-nav, .signed-in #view .set-wrap[data-mode="one"] .set-find { display: none; }
  .signed-in #view .set-sec, .signed-in #view .set-sec > .card { scroll-margin-top: 16px; }
}
@media (max-width: 640px) {
  .signed-in #view .set-row { grid-template-columns: minmax(0, 1fr); grid-template-areas: "t" "d" "c"; padding: 14px 16px; }
  .signed-in #view .set-rc { justify-self: start; justify-content: flex-start; margin-top: 8px; }
  .signed-in #view .set-val { text-align: left; }
  .signed-in #view .set-row.set-one { grid-template-areas: "t" "c"; }
  .signed-in #view .set-row:is(.set-sw-row, .set-kv) { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "t c" "d c"; }
  .signed-in #view .set-row:is(.set-sw-row, .set-kv).set-one { grid-template-areas: "t c"; }
  .signed-in #view .set-row:is(.set-sw-row, .set-kv) .set-rc { justify-self: end; justify-content: flex-end; margin-top: 0; }
  .signed-in #view .set-row.set-kv .set-val { text-align: right; max-width: 60vw; }
  .signed-in #view .set-row.set-me .set-rc { margin-top: 0; }
  .signed-in #view .card.set-card > :not(.set-row) { margin-left: 16px; margin-right: 16px; }
  .signed-in #view select.set-rc, .signed-in #view .set-rc select { min-width: 0; width: 100%; }
  .signed-in #view .set-sec > .card:not(.set-card) { padding: 16px; }
}
@media (prefers-reduced-motion: reduce) {
  .signed-in #view .set-nb, .signed-in #view input.set-sw, .signed-in #view input.set-sw::before { transition: none; }
}
`;

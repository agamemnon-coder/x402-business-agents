// The line about Microsoft's findings on the platform's page (../../src/console.ts MORE_IN_CONSOLE.watch; ./defence.ts), under Purser's
// own alarms: one sentence, and the list behind it. Of the page's own pieces (el, btn, stamp, note), and only served where the
// part `defence` is on. Every word of a finding goes in as text.
const W = {
  en: {
    h: "What Microsoft sees here", none: "Microsoft sees 0 open findings", one: "Microsoft sees 1 open finding", more: "Microsoft sees {n} open findings", at: "looked at {when}",
    never: "No look yet. The first one is at 06:00 UTC.", late: "That is longer ago than it should be.", unread: "The last look could not be read for some hours, so this may be old.",
    silent: "Not known: {who} did not say. What is not known is not nought.", show: "Show the list", calm: "A finding stops nothing. It is for a person to look at.", rest: "And {n} more: see the portal of Azure.",
    defender: "Defender for Cloud", policy: "our own rules (Azure Policy)", sentinel: "Microsoft Sentinel", high: "high", medium: "medium", low: "low", unknown: "not said how bad", since: "since {when}",
  },
  nl: {
    h: "Wat Microsoft hier ziet", none: "Microsoft ziet 0 open bevindingen", one: "Microsoft ziet 1 open bevinding", more: "Microsoft ziet {n} open bevindingen", at: "gekeken op {when}",
    never: "Er is nog niet gekeken. De eerste keer is om 06:00 UTC.", late: "Dat is langer geleden dan het hoort.", unread: "De laatste blik was een paar uur niet te lezen, dus dit kan oud zijn.",
    silent: "Niet bekend: {who} zei niets. Wat niet bekend is, is geen nul.", show: "Laat de lijst zien", calm: "Een bevinding houdt niets tegen. Ze is voor een mens om naar te kijken.", rest: "En nog {n}: zie de portal van Azure.",
    defender: "Defender for Cloud", policy: "onze eigen regels (Azure Policy)", sentinel: "Microsoft Sentinel", high: "hoog", medium: "midden", low: "laag", unknown: "niet gezegd hoe erg", since: "sinds {when}",
  },
} as const;

/** Apart from the card above it, and each finding's name on a line of its own. */
export const WATCH_CSS = "#pf-microsoft{margin-top:12px}#pf-microsoft li{margin:10px 0}#pf-microsoft li>*{display:block}#pf-microsoft li b::first-letter{text-transform:uppercase}";

export const WATCH_JS = `
const MSW_W=${JSON.stringify(W).replace(/</g, "\\u003c")};
function moreWatch(ask){
  const w=(k,v)=>{let s=(MSW_W[L.lang]||MSW_W.en)[k]||k;for(const x in v||{})s=s.replace('{'+x+'}',()=>String(v[x]));return s};
  const card=el('div','card pfnew',[el('div','l',[ic('shield-check'),w('h')])]);card.id='pf-microsoft';
  const draw=async()=>{
    const r=await ask('/v1/admin/azure-findings');
    if(!r.looked_at){card.append(note(w(r.unread?'unread':'never'),'warn'));return}
    const who=['defender','policy','sentinel'],quiet=who.filter((k)=>r.open[k]===null),n=who.reduce((a,k)=>a+(r.open[k]||0),0),odd=quiet.length||r.late||r.unread;
    const line=w(n===0?'none':n===1?'one':'more',{n})+', '+w('at',{when:stamp(r.looked_at)})+'.';
    card.append(quiet.length===3?note(w('silent',{who:quiet.map((k)=>w(k)).join(', ')}),'warn'):note(line,n||odd?'warn':'ok'));
    if(quiet.length&&quiet.length<3)card.append(el('p','sub',w('silent',{who:quiet.map((k)=>w(k)).join(', ')})));
    if(r.late)card.append(el('p','sub',w('late')));
    if(r.unread)card.append(el('p','sub',w('unread')));
    if(r.findings.length){
      const rest=n-r.findings.length;
      card.append(el('details','',[el('summary','',w('show')),el('ul','plain',r.findings.map((f)=>el('li','',[el('b','',f.name),el('span','sub',[w(f.severity),w(f.source),f.about,f.since?w('since',{when:stamp(f.since)}):null].filter(Boolean).join(' \\u00B7 '))]))),rest>0?el('p','sub',w('rest',{n:rest})):null]));
    }
    if(n)card.append(el('p','sub',w('calm')));
  };
  draw().catch((e)=>{if(!(e instanceof Expired))card.append(note(e.message,'warn'))});
  return card;
}
`;

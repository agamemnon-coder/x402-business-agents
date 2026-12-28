// Purser Cloud's page about a data leak that touched this company (#/incident, 24 Dec 2026; GET /v1/incident in
// ./desk.ts): what happened to THEIR data, what is unknown, what they must do, and a file for their own register. The
// words come from the notice the owner chose to show; set as text, never markup. The line at the top of every page
// (#incbar) shows only while there is a notice, to the owner, CFO and accountant.
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

const INCIDENT_WORDS = {
  en: { h: "Data leak", bar: "A data leak touched your company's data.", bar_a: "Read what happened and what to do", none_h: "No data leak on record", none: "If one ever touches your data, Purser tells you here and by message.",
    lede: "This is about your company only. Purser told you this on {t}.", newer: "Version {n}. Newer facts replace the older ones.", todo: "What you must do", happened: "What happened", when: "When", data: "Which of your data could be reached", counted: "These are all the records there were, counted by code. Whether somebody read them is a different question.", not_counted: "Not counted yet.", enc: "Encryption", unknown: "What we do not know", did: "What Purser did",
    file_h: "For your own register", file: "The law asks you to keep your own record of every data breach. This file has the facts from Purser, and marked places for what only you can write.", file_go: "Download for your register", ask: "Questions? Write to privacy@purseragent.com and name {id}.", ongoing: "It may still be going on.", rec: "Purser told your company about data leak {id} on {t}.", rec_a: "The owner or the CFO reads it in Records, Incidents" },
  nl: { h: "Datalek", bar: "Een datalek heeft gegevens van uw bedrijf geraakt.", bar_a: "Lees wat er is gebeurd en wat u moet doen", none_h: "Geen datalek bekend", none: "Raakt er ooit een uw gegevens, dan vertelt Purser het u hier en per bericht.",
    lede: "Dit gaat alleen over uw bedrijf. Purser vertelde u dit op {t}.", newer: "Versie {n}. Nieuwere feiten vervangen de oudere.", todo: "Wat u moet doen", happened: "Wat er is gebeurd", when: "Wanneer", data: "Welke gegevens van u bereikbaar waren", counted: "Dit zijn alle gegevens die er waren, geteld door code. Of iemand ze heeft gelezen, is een andere vraag.", not_counted: "Nog niet geteld.", enc: "Versleuteling", unknown: "Wat we niet weten", did: "Wat Purser deed",
    file_h: "Voor uw eigen register", file: "De wet vraagt u om zelf elk datalek vast te leggen. In dit bestand staan de feiten van Purser, en gemarkeerde plekken voor wat alleen u kunt invullen.", file_go: "Downloaden voor uw register", ask: "Vragen? Schrijf naar privacy@purseragent.com en noem {id}.", ongoing: "Het is misschien nog bezig.", rec: "Purser vertelde uw bedrijf op {t} over datalek {id}.", rec_a: "De eigenaar of de CFO leest het bij Verantwoording, Incidenten" },
} as const;

import { someWords } from "../parts/someWords.js";

export const INCIDENT_BAR = '<div class="stopbar incbar" id="incbar" role="status" hidden></div>';

export const INCIDENT_CSS = `
.incbar p>:first-child{flex:none}.incbar p>:last-child{text-align:left}.incbar a{display:inline-block;margin-right:8px;font-weight:640}.inc+.inc{margin-top:40px;padding-top:32px;border-top:1px solid var(--border)}.inc{display:grid;gap:16px;max-width:820px}.inc>*{min-width:0}.inc h2{margin:0 0 10px;font-size:19px}.inc .vx-card{padding:20px}.inc .vx-card p,.inc li,.inc .lede{font-size:16px;line-height:1.5}
.inc ol,.inc ul{margin:0;padding-left:22px;display:grid;gap:7px}.inc .inc-do{border:2px solid var(--accent)}.inc .vx-card p{margin:0}.inc .vx-card ul+p,.inc .vx-card p+p{margin-top:12px}.inc .vx-card .btn{margin:14px 0}
`;

/** The two words of the line on every page: in the first script, the others with the screen. */
const BAR: readonly string[] = ["bar", "bar_a"];

export const INCIDENT_JS = String.raw`
${/* --- A data leak that touched this company (24 Dec 2026) ----------------------------------------------------------------- */""}
const INW=` + json(someWords(INCIDENT_WORDS, (k) => !BAR.includes(k))) + String.raw`;
const INB_W=` + json(someWords(INCIDENT_WORDS, (k) => BAR.includes(k))) + String.raw`;
const inw=(k,v)=>vxw(INW,k,v);
let INC=false;
function incShow(on){INC=!!on;const b=$('#incbar');if(!b)return;b.hidden=!(S&&INC)||location.hash==='#/incident';if(b.hidden)return;const a=el('a','',INB_W[NL?'nl':'en'].bar_a);a.href='#/incident';b.replaceChildren(el('p','',[ic('triangle-alert'),el('span','',[INB_W[NL?'nl':'en'].bar+' ',a])]))}
async function incidentView(){
  const live=running();title(inw('h'));
  let D;try{D=await api('/v1/incident')}catch(e){if(e instanceof Expired||!live())return;view().replaceChildren(head(inw('h')),note(e.message,'warn'));return}
  if(!live())return;incShow(INC);
  const rec=(D.in_records||[]).map((r)=>{const a=el('a','',inw('rec_a'));a.href='#/records/incidents';return el('div','inc',[el('section','vx-card',[el('p','',inw('rec',{id:r.reference,t:stamp(r.at)})),el('p','',[a])])])});
  if(!D.items.length&&!rec.length){view().replaceChildren(head(inw('h')),stateBox('ok','shield-check',inw('none_h'),inw('none')));return}
  const ul=(xs,tag)=>el(tag||'ul','',xs.map((x)=>el('li','',x))),card=(h,kids,cls)=>el('section','vx-card'+(cls?' '+cls:''),[el('h2','',h),...kids]);
  view().replaceChildren(...(D.items.length?[]:[head(inw('h'))]),...rec,...D.items.map((n)=>{const w=n.words[NL?'nl':'en'],get=btn(inw('file_go'),'r','download'),msg=el('div','');msg.setAttribute('role','status');
    get.onclick=async()=>{get.disabled=true;msg.replaceChildren();try{await download('/v1/incident/'+encodeURIComponent(n.case_id)+'/register.csv?lang='+(NL?'nl':'en'),'purser-'+n.case_id+'.csv')}catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}finally{get.disabled=false}};
    return el('div','inc',[el('div','dhead',[el('h1','',inw('h')+' '+n.case_id),el('p','lede',inw('lede',{t:stamp(n.at)})+(n.version>1?' '+inw('newer',{n:n.version}):''))]),
      card(inw('todo'),[ul(w.todo,'ol')],'inc-do'),card(inw('happened'),[el('p','',[w.happened,...w.facts].join(' ')),el('p','',inw('when')+': '+w.period+(n.ongoing!=='no'?' '+inw('ongoing'):''))]),
      card(inw('data'),w.data.length?[ul(w.data),el('p','',inw('counted'))].concat(w.encryption?[el('p','',inw('enc')+': '+w.encryption)]:[]):[el('p','',inw('not_counted'))]),
      card(inw('unknown'),[ul(w.unknown)]),w.did.length?card(inw('did'),[ul(w.did)]):null,card(inw('file_h'),[el('p','',inw('file')),get,msg,el('p','',inw('ask',{id:n.case_id}))])])}))}
`;

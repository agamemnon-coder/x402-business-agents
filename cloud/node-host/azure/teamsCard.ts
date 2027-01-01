// The Teams card on the console's Connections page (../../src/console.ts MORE_IN_CONSOLE; docs/portal-parts.md): a person ties their
// own Teams account with their passkey, unties it, and switches their messages on or off. An owner also sees whose other accounts are
// tied, and can end each. How it stands in one sentence, what goes to Teams with its last sign of life, and the settings one press away
// (./officeCards.ts). Of the page's own pieces (el, btn, fld, dl, note), and only served
// where this host switched the part on (./teams.ts startTeams). Every word from outside is set as text.
import { OFFICE_CARDS_JS } from "./officeCards.js";
import { SAYS } from "./teamsWords.js";

const WORDS = {
  en: {
    title: "Purser in Teams", h_on: "Teams is tied.", h_off: "Tie your Teams account.", h_bad: "Teams cannot reach you.", lede: "Nothing there can approve a payment: only your passkey in Purser can.", now: "Try it now", tab: "The tab", tab_say: "Your invoices, and why one is stopped", tab_until: "Until {n}", last: "Last message {n}", none_yet: "Nothing sent yet", msg_say: "One for each payment", acc: "Your account",
    as: "Teams account", until: "Until", unnamed: "Name not readable", tie_why: "Purser asks your passkey once. After that Teams shows you each invoice, what was checked and why one is stopped. Of an account number only the last four.", tie: "Tie my Teams account", again: "Tie again", again_why: "A tie lasts 90 days, and then the messages stop too. Tie the same account again to go on as it is. With another account you switch the messages on anew.",
    app: "You also need Purser's app in Teams. Whoever manages Microsoft 365 in your company adds it once.", untie: "Untie", untie_q: "Untie this Teams account? It then shows nothing of Purser any more, at once. Messages that were sent stay in Teams.",
    msg: "Messages", msg_why: "One message for each payment that waits for you or is stopped. It changes along with the payment. The first ones come when something changes, not for what is open now.", quiet_from: "Quiet from", quiet_to: "Quiet to", sum: "Morning summary at", none: "No summary", save: "Save", on_b: "Switch messages on", off_b: "Switch messages off", is_on: "On", is_bad: "Not arriving", is_off: "Off", hours: "Times are in Amsterdam. In the quiet hours nothing is sent.", lock: "A phone shows only that something waits, not to whom or how much.",
    t_not_there: "Add Purser's app in Teams, or unblock it there. Whoever manages your Microsoft 365 can add it for you.", t_busy: "Teams did not answer the last time. Purser tries again by itself.", t_purser: "The last message went wrong in Purser. It tries again by itself.", works: "Messages are on. Look in Teams: the first one is there.",
    r_h: "Show your payment day in that chat?", r_why: "On payment day one card stands there and changes along: how many are ready, signed and paid, and how much together. No suppliers. Everybody in that chat can read it.", r_go: "Show it there", r_n: "Payment day in a chat", r_say: "One card for everybody", r_added: "You put Purser in a chat ({n}).", r_named: "You put Purser in the chat \"{c}\" ({n}).", r_late: "Whoever comes into this chat later can read it.", r_chat: "Chat", r_by: "Shown since", r_who: "Decided by", r_last: "Last card", r_none: "On the next payment day", r_end: "Stop showing it", r_end_q: "Stop showing your payment day in that chat? The last card goes too.",
    r_how: "In Teams, open the group chat of whoever does the payments. Add Purser to it: the plus sign, Purser, Add. Only you then see a message there. Come back here, and decide with your passkey.", r_done: "On payment day, at the hour you chose, the card stands in that chat.", r_bad: "Purser cannot write in that chat any more. Was it taken out? Put it there again.",
    k_h: "Ask for the key, in Teams.", k_hon: "You can ask in Teams.", k_p: "Is it really a colleague, in that call? In Teams you ask for their key beside the meeting. Tie your own Teams account once, with your passkey. There it shows the names and roles of your colleagues, and nothing else of the company.", k_on: "Open Purser in Teams, in a meeting or as a tab, and choose \"Ask for the key\".", k_done: "Tied. You can ask for a key in Teams now.",
    others: "Also tied in this company", refused: "You did not finish it at Microsoft, so nothing changed.", done: "Tied. Open Purser in Teams to see what waits for you.",
  },
  nl: {
    title: "Purser in Teams", h_on: "Teams is gekoppeld.", h_off: "Koppel je Teams-account.", h_bad: "Teams kan je niet bereiken.", lede: "Daar kan niets een betaling goedkeuren: dat kan alleen jouw passkey in Purser.", now: "Probeer het nu", tab: "Het tabblad", tab_say: "Je facturen, en waarom er een is tegengehouden", tab_until: "Tot {n}", last: "Laatste bericht {n}", none_yet: "Nog niets gestuurd", msg_say: "Eén per betaling", acc: "Je account",
    as: "Teams-account", until: "Tot", unnamed: "Naam niet leesbaar", tie_why: "Purser vraagt één keer je passkey. Daarna toont Teams je elke factuur, wat er is gecontroleerd en waarom er een is tegengehouden. Van een rekeningnummer alleen de laatste vier.", tie: "Koppel mijn Teams-account", again: "Opnieuw koppelen", again_why: "Een koppeling duurt 90 dagen, en dan stoppen ook de berichten. Koppel hetzelfde account opnieuw om zo door te gaan. Bij een ander account zet je de berichten opnieuw aan.",
    app: "Je hebt ook de app van Purser in Teams nodig. Wie bij jullie Microsoft 365 beheert, zet die er één keer in.", untie: "Ontkoppelen", untie_q: "Dit Teams-account ontkoppelen? Het ziet dan meteen niets meer van Purser. Berichten die er al staan, blijven in Teams.",
    msg: "Berichten", msg_why: "Eén bericht per betaling die op je wacht of is tegengehouden. Het verandert mee met de betaling. De eerste komen als er iets verandert, niet voor wat nu al openstaat.", quiet_from: "Stil vanaf", quiet_to: "Stil tot", sum: "Ochtendoverzicht om", none: "Geen overzicht", save: "Opslaan", on_b: "Berichten aanzetten", off_b: "Berichten uitzetten", is_on: "Aan", is_bad: "Komt niet aan", is_off: "Uit", hours: "De tijden zijn die van Amsterdam. In de stille uren wordt er niets gestuurd.", lock: "Een telefoon toont alleen dat er iets wacht, niet voor wie of hoeveel.",
    t_not_there: "Zet de app van Purser in Teams, of haal daar de blokkade weg. Wie jullie Microsoft 365 beheert, kan dat voor je doen.", t_busy: "Teams gaf de laatste keer geen antwoord. Purser probeert het vanzelf opnieuw.", t_purser: "Het laatste bericht ging mis in Purser. Het probeert het vanzelf opnieuw.", works: "Berichten staan aan. Kijk in Teams: het eerste staat er.",
    r_h: "Je betaaldag in die chat laten zien?", r_why: "Op je betaaldag staat daar één kaart die mee verandert: hoeveel er klaarstaan, getekend en betaald zijn, en hoeveel dat samen is. Geen leveranciers. Iedereen in die chat kan het lezen.", r_go: "Laat het daar zien", r_n: "Betaaldag in een chat", r_say: "Eén kaart voor iedereen", r_added: "Je zette Purser in een chat ({n}).", r_named: "Je zette Purser in de chat \"{c}\" ({n}).", r_late: "Wie later in deze chat komt, kan het ook lezen.", r_chat: "Chat", r_by: "Te zien sinds", r_who: "Besloten door", r_last: "Laatste kaart", r_none: "Op de volgende betaaldag", r_end: "Niet meer laten zien", r_end_q: "Je betaaldag niet meer in die chat laten zien? De laatste kaart gaat ook weg.",
    r_how: "Open in Teams de groepschat van wie de betalingen doet. Zet Purser erin: het plusteken, Purser, Toevoegen. Alleen jij ziet daar dan een bericht. Kom hier terug en beslis met je passkey.", r_done: "Op je betaaldag, op het uur dat je koos, staat de kaart in die chat.", r_bad: "Purser kan in die chat niet meer schrijven. Is het eruit gehaald? Zet het er opnieuw in.",
    k_h: "Vraag om de sleutel, in Teams.", k_hon: "Je kunt in Teams vragen.", k_p: "Is het echt een collega, in dat gesprek? In Teams vraag je naast de vergadering om de sleutel. Koppel je eigen Teams-account één keer, met je passkey. Daar staan de namen en rollen van je collega's, en verder niets van het bedrijf.", k_on: "Open Purser in Teams, in een vergadering of als tabblad, en kies \"Vraag om de sleutel\".", k_done: "Gekoppeld. Je kunt nu in Teams om een sleutel vragen.",
    others: "Ook gekoppeld in dit bedrijf", refused: "Je maakte het bij Microsoft niet af, dus er is niets veranderd.", done: "Gekoppeld. Open Purser in Teams om te zien wat er op je wacht.",
  },
} as const satisfies Record<"en" | "nl", Record<string, string>>;

const js = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c");
const CARD = OFFICE_CARDS_JS + String.raw`
const TEAMS_W=${js(WORDS)};
const TEAMS_NL=${js(Object.fromEntries(Object.values(SAYS)))};
const tms=(k,v)=>TEAMS_W[NL?'nl':'en'][k].replace('{n}',v===undefined?'':String(v));
const tmsaid=(s)=>NL?(TEAMS_NL[s]||nx(s)):s;
async function teamsOwnCard(m,q){
  if(m.kind!=='session'||m.demo||!m.role)return el('span','');const asksOnly=!['owner','cfo'].includes(m.role);
  const card=el('div','card panel oc');card.id='teams';$oc.style();const X=$oc.box();
  const said=el('div','oc-said');said.setAttribute('role','status');
  const tell=(text,tone)=>{said.replaceChildren(note(text,tone))};
  const press=(label,cls,icon,run)=>{const b=btn(label,cls,icon);b.onclick=async()=>{b.disabled=true;said.replaceChildren();try{await run()}catch(e){if(!(e instanceof Expired))tell(tmsaid(e.message),'bad')}finally{b.disabled=false}};return b};
  const post=(path,body)=>api('/v1/teams/'+path,{method:'POST',body:body||{}});
  const end=(user)=>api('/v1/teams/tie/'+encodeURIComponent(user),{method:'DELETE'});
  const tie=async()=>{const r=await post('tie');location.assign(r.url)};
  const time=(id,v,none)=>{const s=el('select','field');s.id=id;if(none){const o=el('option','',tms('none'));o.value='';s.append(o)}
    const all=[];for(let h=0;h<24;h++)for(const x of ['00','30'])all.push(String(h).padStart(2,'0')+':'+x);if(v&&!all.includes(v))all.push(v);all.sort();
    for(const t of all){const o=el('option','',t);o.value=t;s.append(o)}s.value=v||(none?'':all[0]);return s};
  function messages(s){const n=s.notices,on=n&&n.on,from=time('teams-from',n.quiet_from),to=time('teams-to',n.quiet_to),sum=time('teams-sum',n.summary_at,true);
    const save=async()=>{const was=n.on,r=await post('notices',{on:true,quiet_from:from.value,quiet_to:to.value,summary_at:sum.value||null});draw(r);if(r.notices&&!r.notices.trouble&&(!was||n.trouble))tell(tms('works'),'ok')};
    const x=X.panel('msg',tms('msg'),[el('p','',tms('msg_why')),el('div','form-row',[fld(tms('quiet_from'),from),fld(tms('quiet_to'),to),fld(tms('sum'),sum)]),el('p','sub',tms('hours')+' '+tms('lock')),
      el('div','row2',on?[press(tms('save'),'','check',save),press(tms('off_b'),'','x',async()=>{draw(await post('notices',{on:false}))})]:[press(tms('on_b'),'primary','check',save)])]);x.id='teams-msg';
    return {x,save}}
  ${/* Somebody who is no owner and no CFO: one thing, asking a colleague for their key. */""}
  function drawAsks(s){const go=async()=>{said.replaceChildren();try{await tie()}catch(e){if(!(e instanceof Expired))tell(tmsaid(e.message),'bad')}};
    card.replaceChildren($oc.band([$oc.head(tms(s.me?'k_hon':'k_h')),$oc.say(tms(s.me?'k_on':'k_p')),s.me?null:$oc.go(tms('tie'),go)]),el('div','oc-r',[said,s.me?el('div','',[dl([[tms('as'),s.me.account||tms('unnamed')],[tms('until'),stamp(s.me.until)]]),el('div','row2',[press(tms('untie'),'danger','x',async()=>{if(!confirm(tms('untie_q')))return;draw(await end(s.me.user))})])]):null].filter(Boolean)))}
  function draw(s){if(s.asks_only)return drawAsks(s);X.fresh();
    const n=s.notices,me=s.me,on=!!(me&&n&&n.on),t=on&&TEAMS_W.en['t_'+n.trouble]?n.trouble:null,hard=!!t&&t!=='busy',kids=[said],m=me&&n?messages(s):null;
    const once=(run)=>async()=>{said.replaceChildren();try{await run()}catch(e){if(!(e instanceof Expired))tell(tmsaid(e.message),'bad')}};
    ${/* One thing to do: tie it, or where Teams cannot reach the person, add the app there and try. */""}
    const chat=me&&s.chat,offer=chat&&chat.offer,room=chat&&chat.room,show=async()=>{draw(await post('room',{id:offer.id}));tell(tms('r_done'),'ok')};
    const next=!me?$oc.go(tms('tie'),once(tie)):offer&&!hard?$oc.go(tms('r_go'),once(show)):hard&&m?$oc.go(tms('now'),once(m.save)):null;
    const band=$oc.band([$oc.head(tms(!me?'h_off':t==='not_there'?'h_bad':offer&&!hard?'r_h':'h_on'),t==='not_there'),$oc.say(!me?tms('tie_why'):offer&&!hard?tms(offer.name?'r_named':'r_added',$oc.when(offer.added_at)).split('{c}').join(offer.name)+' '+tms('r_why'):t?tms('t_'+t):tms('lede')),me?offer&&!hard?$oc.say(tms('r_late')):null:$oc.say(tms('app')),next]);
    if(me){
      const acc=X.panel('acc',tms('acc'),[dl([[tms('as'),me.account||tms('unnamed')],[tms('until'),stamp(me.until)]]),el('p','',tms('app')),el('p','',tms('again_why')),el('div','row2',[press(tms('again'),'','shield-check',tie),press(tms('untie'),'danger','x',async()=>{if(!confirm(tms('untie_q')))return;draw(await end(me.user))})])]);acc.id='teams-acc';
      const tab=$oc.tile({icon:'layout-dashboard',name:tms('tab'),state:tms('is_on'),on:true,say:[tms('tab_say'),tms('tab_until',$oc.when(me.until))]});X.tie('acc',tab,acc);
      const tiles=[tab],panels=[acc];
      if(m){const b=$oc.tile({icon:'smartphone',name:tms('msg'),state:tms(t==='not_there'?'is_bad':on?'is_on':'is_off'),on,bad:hard,say:on?(n.sent_at?tms('last',$oc.when(n.sent_at)):tms('none_yet')):tms('msg_say')});X.tie('msg',b,m.x);tiles.unshift(b);panels.unshift(m.x)}
      if(chat){const lost=room&&room.trouble==='not_there',x=X.panel('room',tms('r_n'),[el('p','',tms(lost?'r_bad':room?'r_why':offer?'r_why':'r_how')),room?el('p','',tms('r_late')):null,room?dl([...(room.name?[[tms('r_chat'),room.name]]:[]),[tms('r_who'),room.by],[tms('r_by'),stamp(room.since)],[tms('r_last'),room.day?new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(room.day+'T12:00:00Z')):tms('r_none')]]):null,
          room?el('div','row2',[press(tms('r_end'),'danger','x',async()=>{if(!confirm(tms('r_end_q')))return;draw(await api('/v1/teams/room/'+encodeURIComponent(room.id),{method:'DELETE'}))})]):null]),b=$oc.tile({icon:'calendar-range',name:tms('r_n'),state:tms(lost?'is_bad':room?'is_on':'is_off'),on:!!room,bad:!!lost,say:tms('r_say')});x.id='teams-room';X.tie('room',b,x);tiles.push(b);panels.push(x)}
      kids.push($oc.flow([],tiles),...panels)}
    if(s.others.length){const x=X.panel('others',tms('others'),[el('ul','plain',s.others.map((o)=>el('li','',[el('b','',o.name),el('p','sub',(o.account||tms('unnamed'))+', '+tms('until').toLowerCase()+' '+stamp(o.until)),press(tms('untie'),'danger','x',async()=>{if(!confirm(tms('untie_q')))return;draw(await end(o.user))})])))]),b=$oc.link(tms('others')+' ('+s.others.length+')');x.id='teams-others';X.tie('others',b,x);kids.push(el('div','oc-e',[el('span','',me&&me.account||''),b]),x)}
    else if(me)kids.push(el('div','oc-e',el('span','',me.account||'')));
    X.mark();card.replaceChildren(band,el('div','oc-r',kids));
  }
  card.replaceChildren($oc.band([$oc.head(tms('title')+'.')]),el('div','oc-r',said));
  const back=q&&q.get&&q.get('teams');
  if(back){const code=q.get('code'),state=q.get('state');history.replaceState(null,'','#/connections');
    if(back!=='back'||!code||!state)tell(tms('refused'),'bad');
    else try{await post('finish',{code,state});tell(tms(asksOnly?'k_done':'done'),'ok')}catch(e){if(e instanceof Expired)throw e;tell(tmsaid(e.message),'bad')}}
  try{draw(await api('/v1/teams'))}catch(e){if(e instanceof Expired)throw e;tell(tmsaid(e.message),'bad')}
  if(back)setTimeout(()=>card.scrollIntoView({block:'start'}),0);
  return card;
}
`;

/** The page's hook with this card after what stood there (Microsoft 365's, ./m365Card.ts), each in a scope of its own. */
export function teamsCard(before: string): string {
  if (before.includes("teamsOwnCard")) return before;
  return before ? `const TEAMS_BEFORE=(()=>{${before}\nreturn moreConnections})();${CARD}async function moreConnections(m,q){return el('div','connections',[await TEAMS_BEFORE(m,q),await teamsOwnCard(m,q)])}\n` : `${CARD}async function moreConnections(m,q){return teamsOwnCard(m,q)}\n`;
}

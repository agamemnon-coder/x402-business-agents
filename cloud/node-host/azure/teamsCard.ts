// The Teams card on the console's Connections page (../../src/console.ts MORE_IN_CONSOLE; docs/portal-parts.md): a person ties their
// own Teams account with their passkey, unties it, and switches their messages on or off. An owner also sees whose other accounts are
// tied, and can end each. Written as the page's other cards are, of the page's own pieces (el, btn, fld, dl, note), and only served
// where this host switched the part on (./teams.ts startTeams). Every word from outside is set as text.
import { SAYS } from "./teamsWords.js";

const WORDS = {
  en: {
    title: "Purser in Teams", lede: "See in Teams, Outlook or Microsoft 365 what waits for you, and get a message in Teams for each payment. Nothing there can approve a payment: only your passkey in Purser can.",
    on: "Tied", off: "Not tied", as: "Teams account", until: "Until", unnamed: "Name not readable", tie_why: "Purser asks your passkey once and Microsoft then says which account is yours. After that, Teams shows you suppliers, amounts, due dates and what the checks said. No account number, no invoice. Beside a mail in Outlook, an owner can also send its invoice to Purser.", tie: "Tie my Teams account", again: "Tie again", again_why: "A tie lasts 90 days, and then the messages stop too. Tie the same account again to go on as it is. With another account you switch the messages on anew.",
    app: "You also need Purser's app in Teams. Whoever manages Microsoft 365 in your company adds it once.", untie: "Untie", untie_q: "Untie this Teams account? It then shows nothing of Purser any more, at once. Messages that were sent stay in Teams.",
    msg: "Messages", msg_why: "One message for each payment that waits for you or is stopped. It changes along with the payment. The first ones come when something changes, not for what is open now.", quiet_from: "Quiet from", quiet_to: "Quiet to", sum: "Morning summary at", none: "No summary", save: "Save", on_b: "Switch messages on", off_b: "Switch messages off", is_on: "On", is_off: "Off", hours: "Times are in Amsterdam. In the quiet hours nothing is sent.", lock: "A phone shows only that something waits, not to whom or how much.",
    t_not_there: "Teams cannot reach you. Add Purser's app in Teams first, or unblock it. Purser tries again.", t_busy: "Teams did not answer the last time. Purser tries again by itself.", t_purser: "The last message went wrong in Purser. It tries again by itself.", works: "Messages are on. Look in Teams: the first one is there.",
    others: "Also tied in this company", refused: "You did not finish it at Microsoft, so nothing changed.", done: "Tied. Open Purser in Teams to see what waits for you.",
  },
  nl: {
    title: "Purser in Teams", lede: "Zie in Teams, Outlook of Microsoft 365 wat er op je wacht, en krijg in Teams een bericht per betaling. Daar kan niemand een betaling goedkeuren: dat kan alleen jouw passkey in Purser.",
    on: "Gekoppeld", off: "Niet gekoppeld", as: "Teams-account", until: "Tot", unnamed: "Naam niet leesbaar", tie_why: "Purser vraagt één keer je passkey, en daarna zegt Microsoft welk account van jou is. Teams toont je dan leveranciers, bedragen, vervaldagen en wat de controles zeiden. Geen rekeningnummer en geen factuur. Naast een mail in Outlook kan een eigenaar ook de factuur naar Purser sturen.", tie: "Koppel mijn Teams-account", again: "Opnieuw koppelen", again_why: "Een koppeling duurt 90 dagen, en dan stoppen ook de berichten. Koppel hetzelfde account opnieuw om zo door te gaan. Bij een ander account zet je de berichten opnieuw aan.",
    app: "Je hebt ook de app van Purser in Teams nodig. Wie bij jullie Microsoft 365 beheert, zet die er één keer in.", untie: "Ontkoppelen", untie_q: "Dit Teams-account ontkoppelen? Het ziet dan meteen niets meer van Purser. Berichten die er al staan, blijven in Teams.",
    msg: "Berichten", msg_why: "Eén bericht per betaling die op je wacht of is tegengehouden. Het verandert mee met de betaling. De eerste komen als er iets verandert, niet voor wat nu al openstaat.", quiet_from: "Stil vanaf", quiet_to: "Stil tot", sum: "Ochtendoverzicht om", none: "Geen overzicht", save: "Opslaan", on_b: "Berichten aanzetten", off_b: "Berichten uitzetten", is_on: "Aan", is_off: "Uit", hours: "De tijden zijn die van Amsterdam. In de stille uren wordt er niets gestuurd.", lock: "Een telefoon toont alleen dat er iets wacht, niet voor wie of hoeveel.",
    t_not_there: "Teams kan je niet bereiken. Zet eerst de app van Purser in Teams, of haal de blokkade weg. Purser probeert het opnieuw.", t_busy: "Teams gaf de laatste keer geen antwoord. Purser probeert het vanzelf opnieuw.", t_purser: "Het laatste bericht ging mis in Purser. Het probeert het vanzelf opnieuw.", works: "Berichten staan aan. Kijk in Teams: het eerste staat er.",
    others: "Ook gekoppeld in dit bedrijf", refused: "Je maakte het bij Microsoft niet af, dus er is niets veranderd.", done: "Gekoppeld. Open Purser in Teams om te zien wat er op je wacht.",
  },
} as const satisfies Record<"en" | "nl", Record<string, string>>;

const js = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c");
const CARD = String.raw`
const TEAMS_W=${js(WORDS)};
const TEAMS_NL=${js(Object.fromEntries(Object.values(SAYS)))};
const tms=(k)=>TEAMS_W[NL?'nl':'en'][k];
const tmsaid=(s)=>NL?(TEAMS_NL[s]||nx(s)):s;
async function teamsOwnCard(m,q){
  if(m.kind!=='session'||m.demo||!['owner','cfo'].includes(m.role))return el('span','');
  const card=el('div','card panel');card.id='teams';
  const said=el('div','');said.setAttribute('role','status');
  const box=el('div','connections');
  const tell=(text,tone)=>{said.replaceChildren(note(text,tone))};
  const press=(label,cls,icon,run)=>{const b=btn(label,cls,icon);b.onclick=async()=>{b.disabled=true;said.replaceChildren();try{await run()}catch(e){if(!(e instanceof Expired))tell(tmsaid(e.message),'bad')}finally{b.disabled=false}};return b};
  const post=(path,body)=>api('/v1/teams/'+path,{method:'POST',body:body||{}});
  const end=(user)=>api('/v1/teams/tie/'+encodeURIComponent(user),{method:'DELETE'});
  const tie=async()=>{const r=await post('tie');location.assign(r.url)};
  const day=(iso)=>stamp(iso);
  const time=(id,v,none)=>{const s=el('select','field');s.id=id;if(none){const o=el('option','',tms('none'));o.value='';s.append(o)}
    const all=[];for(let h=0;h<24;h++)for(const x of ['00','30'])all.push(String(h).padStart(2,'0')+':'+x);if(v&&!all.includes(v))all.push(v);all.sort();
    for(const t of all){const o=el('option','',t);o.value=t;s.append(o)}s.value=v||(none?'':all[0]);return s};
  const part=(k)=>{const h=el('h3','sub-h',tms(k));h.style.marginTop='26px';return h};
  function messages(s){const n=s.notices;if(!n)return [];
    const from=time('teams-from',n.quiet_from),to=time('teams-to',n.quiet_to),sum=time('teams-sum',n.summary_at,true);
    const save=async()=>{const was=n.on,r=await post('notices',{on:true,quiet_from:from.value,quiet_to:to.value,summary_at:sum.value||null});draw(r);if(!was&&r.notices&&!r.notices.trouble)tell(tms('works'),'ok')};
    return [part('msg'),el('p','',tms('msg_why')),n.on&&n.trouble?note(tms('t_'+n.trouble),n.trouble==='busy'?'info':'bad'):null,
      el('div','form-row',[fld(tms('quiet_from'),from),fld(tms('quiet_to'),to),fld(tms('sum'),sum)]),el('p','sub',tms('hours')+' '+tms('lock')),
      el('div','row2',n.on?[press(tms('save'),'','check',save),press(tms('off_b'),'','x',async()=>{draw(await post('notices',{on:false}))})]:[press(tms('on_b'),'primary','check',save)])].filter(Boolean)}
  function draw(s){
    const rows=[[tms('title'),el('span','pill'+(s.me?' ok':''),tms(s.me?'on':'off'))]];
    if(s.me)rows.push([tms('as'),s.me.account||tms('unnamed')],[tms('until'),day(s.me.until)]);
    if(s.me&&s.notices)rows.push([tms('msg'),el('span','pill'+(s.notices.on?' ok':''),tms(s.notices.on?'is_on':'is_off'))]);
    const kids=[dl(rows)];
    if(s.me)kids.push(el('p','sub',tms('app')),...messages(s),el('p','sub',tms('again_why')),el('div','row2',[press(tms('again'),'','shield-check',tie),press(tms('untie'),'danger','x',async()=>{if(!confirm(tms('untie_q')))return;draw(await end(s.me.user))})]));
    else kids.push(el('p','',tms('tie_why')),el('p','sub',tms('app')),el('div','row2',[press(tms('tie'),'primary','shield-check',tie)]));
    if(s.others.length)kids.push(part('others'),el('ul','plain',s.others.map((t)=>el('li','',[el('b','',t.name),el('p','sub',(t.account||tms('unnamed'))+', '+tms('until').toLowerCase()+' '+day(t.until)),press(tms('untie'),'danger','x',async()=>{if(!confirm(tms('untie_q')))return;draw(await end(t.user))})]))));
    box.replaceChildren(...kids);
  }
  card.replaceChildren(el('h2','',tms('title')),el('p','',tms('lede')),said,box);
  const back=q&&q.get&&q.get('teams');
  if(back){const code=q.get('code'),state=q.get('state');history.replaceState(null,'','#/connections');
    if(back!=='back'||!code||!state)tell(tms('refused'),'bad');
    else try{await post('finish',{code,state});tell(tms('done'),'ok')}catch(e){if(e instanceof Expired)throw e;tell(tmsaid(e.message),'bad')}}
  try{draw(await api('/v1/teams'))}catch(e){if(e instanceof Expired)throw e;box.replaceChildren(note(tmsaid(e.message),'bad'))}
  if(back)setTimeout(()=>card.scrollIntoView({block:'start'}),0);
  return card;
}
`;

/** The page's hook with this card after what stood there (Microsoft 365's, ./m365Card.ts), each in a scope of its own. */
export function teamsCard(before: string): string {
  if (before.includes("teamsOwnCard")) return before;
  return before ? `const TEAMS_BEFORE=(()=>{${before}\nreturn moreConnections})();${CARD}async function moreConnections(m,q){return el('div','connections',[await TEAMS_BEFORE(m,q),await teamsOwnCard(m,q)])}\n` : `${CARD}async function moreConnections(m,q){return teamsOwnCard(m,q)}\n`;
}

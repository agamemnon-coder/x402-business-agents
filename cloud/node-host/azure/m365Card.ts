// The Microsoft 365 card on the console's Connections page (../../src/console.ts MORE_IN_CONSOLE; docs/portal-parts.md): what is
// connected, which Outlook folder is read, who hears in Teams that a payment waits, where paid invoices are filed, and the
// month's workbook. Written as the page's other cards are, of the page's own pieces (el, btn, fld, dl, note), and only served
// where this host switched the part on (./m365.ts startM365). Every word from outside is set as text.
import { SAYS } from "./m365Words.js";

const WORDS = {
  en: {
    title: "Microsoft 365", lede: "Purser takes invoices from one Outlook folder, tells you in Teams when a payment waits for you, and files each paid invoice with its proof. Nothing there can approve a payment: only your passkey in Purser can.",
    on: "Connected", off: "Not connected", as: "Account", last: "Last look", never: "Not yet",
    t_signed_out: "Microsoft refused the last look. Purser tries again; if this stays, connect again.", t_forbidden: "Microsoft does not let this account do that. An administrator of your Microsoft 365 may have to allow it. Purser tries again each hour.",
    t_not_found: "Microsoft does not find a folder you chose any more. Choose it again below.",
    t_busy: "Microsoft did not answer the last time. Purser tries again by itself.", t_agreement: "Your company's own invoices are not open in Purser yet, so nothing in Outlook is read.", t_purser: "The last look went wrong in Purser. It tries again by itself.",
    e_refused: "Microsoft took the connection back, for instance after a new password. Connect again: Purser goes on where it was.", e_person_left: "The person who connected this left the company in Purser, so the connection ended. Connect it with another account.",
    mail: "Invoices from Outlook", mail_why: "You choose one folder. A mail that comes into it with an attachment comes into Purser once, from now on. Purser changes nothing in Outlook.",
    mail_all: "Microsoft can only allow a whole mailbox, not one folder. Best is a mailbox that is only for invoices.", mail_do: "Allow Outlook", folder: "Folder", pick: "Choose a folder", save: "Read this folder", other: "Another folder", stop: "Stop",
    inbox: "Choose a folder with only invoices in it. Every mail with an attachment in it is kept in Purser.", sender: "Purser cannot see yet that Microsoft checked the sender, so somebody looks at each of these invoices before it can be paid.",
    n_in: "{n} came in", n_busy: "{n} on the way", n_no: "{n} not taken in", n_alone: "{n} without an attachment, left alone", n_before: "{n} were there before, left alone",
    passing: "Purser is still going through what was in this folder already. Until that is done, an older mail you move into it can count as one that was there. Wait until this line is gone, then move it in.", reads: "Purser reads", look: "Look now", looked: "Purser looked.",
    teams: "A notice in Teams", teams_why: "When a payment waits for you, a message says how much, to whom, what the checks said, and has one link to the page where you sign. Nobody can approve in Teams.",
    teams_how: "In Teams, open the channel's menu, choose Workflows, then Send webhook alerts to a channel. Paste its address here.", teams_url: "Address from Teams", teams_do: "Add", teams_on: "Teams hears it", teams_wait: "Added. A new address starts to hear after a day, or as soon as a second owner confirms it.", teams_all: "All notices",
    files: "Paid invoices in OneDrive or SharePoint", files_why: "Each paid invoice and its proof go into one folder, by year and month, with the month's workbook. Purser never writes over a file somebody changed.",
    od: "OneDrive", od_why: "Purser gets a folder of its own and sees nothing else there.", od_do: "Use OneDrive", sp: "SharePoint", sp_why: "Your administrator first lets Purser into one site. Then you choose the folder.", sp_do: "Allow SharePoint", sp_url: "The folder's address", sp_save: "Use this folder",
    f_in: "Files go to", f_n: "{n} files written", f_stuck: "{n} could not be written", open: "Open the folder",
    book: "The month as a workbook", book_why: "For your bookkeeper: the booked lines, what was paid, and what is still missing.", bye: "Disconnect", bye_why: "After disconnecting, what is in Purser stays, and so do the files it wrote at Microsoft.", bye_q: "Disconnect Microsoft 365? No invoice comes in from Outlook any more, and nothing is filed there.", is_off: "Off", no_folder: "Choose a folder", not_in: "Not taken in:", not_out: "Not written:", refused: "You did not allow it at Microsoft, so nothing changed.", done: "Connected. Now choose what Purser does with it.",
  },
  nl: {
    title: "Microsoft 365", lede: "Purser haalt facturen op uit één map in Outlook, zegt in Teams wanneer een betaling op je wacht, en bergt elke betaalde factuur op met het bewijs. Niets daar kan een betaling goedkeuren: dat kan alleen jouw passkey in Purser.",
    on: "Gekoppeld", off: "Niet gekoppeld", as: "Account", last: "Laatst gekeken", never: "Nog niet",
    t_signed_out: "Microsoft weigerde de laatste keer. Purser probeert het opnieuw; blijft dit staan, koppel dan opnieuw.", t_forbidden: "Microsoft laat dit account dat niet doen. Misschien moet een beheerder van jullie Microsoft 365 het toestaan. Purser probeert het elk uur opnieuw.",
    t_not_found: "Microsoft vindt een map die je koos niet meer. Kies haar hieronder opnieuw.",
    t_busy: "Microsoft gaf de laatste keer geen antwoord. Purser probeert het vanzelf opnieuw.", t_agreement: "De eigen facturen van jullie bedrijf staan nog niet open in Purser, dus er wordt niets in Outlook gelezen.", t_purser: "De laatste keer ging er iets mis in Purser. Het probeert het vanzelf opnieuw.",
    e_refused: "Microsoft trok de koppeling in, bijvoorbeeld na een nieuw wachtwoord. Koppel opnieuw: Purser gaat verder waar het was.", e_person_left: "Wie dit koppelde, is in Purser uit het bedrijf. Daarom is de koppeling gestopt. Koppel met een ander account.",
    mail: "Facturen uit Outlook", mail_why: "Je kiest één map. Een mail die daar vanaf nu in komt en een bijlage heeft, komt één keer in Purser. In Outlook verandert Purser niets.",
    mail_all: "Microsoft kan alleen een hele mailbox toestaan, niet één map. Het beste is een mailbox die alleen voor facturen is.", mail_do: "Outlook toestaan", folder: "Map", pick: "Kies een map", save: "Lees deze map", other: "Andere map", stop: "Stop",
    inbox: "Kies een map waar alleen facturen in staan. Elke mail met een bijlage die erin komt, wordt in Purser bewaard.", sender: "Purser kan nog niet zien dat Microsoft de afzender heeft gecontroleerd. Daarom kijkt er iemand naar elk van deze facturen voordat die betaald kan worden.",
    n_in: "{n} binnengekomen", n_busy: "{n} onderweg", n_no: "{n} niet binnengehaald", n_alone: "{n} zonder bijlage, met rust gelaten", n_before: "{n} stonden er al, met rust gelaten",
    passing: "Purser loopt nog door wat al in deze map stond. Tot dat klaar is, kan een oudere mail die je erin zet meetellen als een die er al stond. Wacht tot deze regel weg is en zet hem er dan in.", reads: "Purser leest", look: "Kijk nu", looked: "Purser heeft gekeken.",
    teams: "Een bericht in Teams", teams_why: "Wacht er een betaling op je, dan zegt een bericht hoeveel, aan wie en wat de controles zeiden, met één link naar de pagina waar je tekent. In Teams kan niemand goedkeuren.",
    teams_how: "Open in Teams het menu van het kanaal, kies Werkstromen, en dan die iets in een kanaal plaatst als er een webhookaanvraag komt. Plak het adres daarvan hier.", teams_url: "Adres uit Teams", teams_do: "Toevoegen", teams_on: "Teams hoort het", teams_wait: "Toegevoegd. Een nieuw adres hoort pas na een dag iets, of zodra een tweede eigenaar het bevestigt.", teams_all: "Alle meldingen",
    files: "Betaalde facturen in OneDrive of SharePoint", files_why: "Elke betaalde factuur gaat met het bewijs in één map, per jaar en maand, samen met de werkmap van de maand. Purser schrijft nooit over een bestand heen dat iemand heeft gewijzigd.",
    od: "OneDrive", od_why: "Purser krijgt daar een eigen map en ziet verder niets.", od_do: "OneDrive gebruiken", sp: "SharePoint", sp_why: "Jullie beheerder laat Purser eerst toe tot één site. Daarna kies je de map.", sp_do: "SharePoint toestaan", sp_url: "Adres van de map", sp_save: "Gebruik deze map",
    f_in: "Bestanden gaan naar", f_n: "{n} bestanden opgeborgen", f_stuck: "{n} niet gelukt", open: "Open de map",
    book: "De maand als werkmap", book_why: "Voor je boekhouder: de geboekte regels, wat er is betaald en wat nog ontbreekt.", bye: "Ontkoppelen", bye_why: "Na het ontkoppelen blijft staan wat al in Purser is, en ook de bestanden die het bij Microsoft schreef.", bye_q: "Microsoft 365 ontkoppelen? Er komt dan geen factuur meer binnen uit Outlook en er wordt daar niets meer opgeborgen.", is_off: "Uit", no_folder: "Kies een map", not_in: "Niet binnengehaald:", not_out: "Niet opgeborgen:", refused: "Je stond het bij Microsoft niet toe, dus er is niets veranderd.", done: "Gekoppeld. Kies nu wat Purser ermee doet.",
  },
} as const satisfies Record<"en" | "nl", Record<string, string>>;

const js = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c");
export const M365_CARD_JS = String.raw`
const M365_W=${js(WORDS)};
const M365_NL=${js(Object.fromEntries(Object.values(SAYS)))};
const m3=(k,v)=>String(M365_W[NL?'nl':'en'][k]).replace('{n}',v===undefined?'':String(v));
const m3said=(s)=>NL?(M365_NL[s]||nx(s)):s;
async function moreConnections(m,q){
  if(m.kind!=='session'||m.demo||m.role!=='owner')return el('span','');
  const card=el('div','card panel');card.id='m365';
  const said=el('div','');said.setAttribute('role','status');
  const bodyBox=el('div','connections');
  const tell=(text,tone)=>{said.replaceChildren(note(text,tone))};
  const press=(label,cls,icon,run)=>{const b=btn(label,cls,icon);b.onclick=async()=>{b.disabled=true;said.replaceChildren();try{await run()}catch(e){if(!(e instanceof Expired))tell(m3said(e.message),'bad')}finally{b.disabled=false}};return b};
  const post=(path,body)=>api('/v1/m365/'+path,{method:'POST',body:body||{}});
  const allow=async(part)=>{const r=await post('connect',{parts:[part]});location.assign(r.url)};
  const line=(kids)=>el('p','',kids);
  const counts=(list)=>list.filter((x)=>x[1]>0).map((x)=>m3(x[0],x[1])).join(' · ');
  ${/* Each part folds: its name and where it stands, and open where the person is busy with it. */""}
  const open=new Set();
  const part=(key,state,kids)=>{const d=el('details','cx-fold',[el('summary','',[el('span','',m3(key)),el('span','sub',state)]),el('p','',m3(key+'_why')),...kids.filter(Boolean)]);d.id='m365-'+key;d.open=open.has(key);d.ontoggle=()=>{if(d.open)open.add(key);else open.delete(key)};return d};
  function mailPart(s){
    if(!s.connection.parts.includes('mail'))return part('mail',m3('is_off'),[note(m3('mail_all')),el('div','row2',[press(m3('mail_do'),'primary','shield-check',()=>allow('mail'))])]);
    const box=el('div','');
    const choose=async()=>{const r=await api('/v1/m365/folders');const sel=el('select','field');sel.id='m365-folder';
      for(const f of r.items){const o=el('option','','\u00a0'.repeat(f.depth*3)+f.name);o.value=f.id;sel.append(o)}
      box.replaceChildren(note(m3('inbox')),el('div','form-row',[fld(m3('folder'),sel),el('div','',[press(m3('save'),'primary','check',async()=>{await post('mail',{folder_id:sel.value});await draw()})])]));sel.focus()};
    if(!s.mail.folder)return part('mail',m3('no_folder'),[el('div','row2',[press(m3('pick'),'primary','inbox',choose)]),box]);
    const n=counts([['n_in',s.mail.filed],['n_busy',s.mail.busy],['n_no',s.mail.refused],['n_alone',s.mail.left_alone],['n_before',s.mail.was_there]]);
    return part('mail',s.mail.folder,[line([m3('reads')+' ',el('b','',s.mail.folder),n?'. '+n+'.':'.']),...s.mail.why.map((w)=>note(m3('not_in')+' '+m3said(w),'bad')),s.mail.passing?note(m3('passing')):null,note(m3('sender')),
      el('div','row2',[press(m3('look'),'','search',async()=>{const r=await post('run');await draw();if(!(r.last_run&&r.last_run.trouble))tell(m3('looked'),'ok')}),press(m3('other'),'','inbox',choose),press(m3('stop'),'','x',async()=>{await post('mail',{folder_id:null});await draw()})]),box]);
  }
  function teamsPart(alerts){
    if(!alerts)return null;
    const own=alerts.targets.filter((x)=>x.channel==='teams'),url=el('input','field');url.id='m365-teams-url';url.type='url';url.maxLength=500;url.autocomplete='off';url.placeholder='https://';
    const all=el('a','',m3('teams_all'));all.href='#/connections/alerts';
    return part('teams',m3(own.length?'teams_on':'is_off'),own.length?[line([el('span','pill ok',m3('teams_on')),' ',el('span','mono',own.map((x)=>x.target).join(', ')),' · ',all])]
      :[el('p','sub',m3('teams_how')),el('div','form-row',[fld(m3('teams_url'),url),el('div','',[press(m3('teams_do'),'primary','plug',async()=>{const v=url.value.trim();if(!v)return;const r=await api('/v1/alerts/targets',{method:'POST',body:{channel:'teams',target:v}});await draw();tell(r.active_from?m3('teams_wait'):m3('teams_on'),'ok')})])])]);
  }
  function filesPart(s){
    const f=s.files,has=(p)=>s.connection.parts.includes(p);
    if(f.kind){const n=counts([['f_n',f.filed],['f_stuck',f.stuck]]),kids=[m3('f_in')+' ',el('b','',f.folder),n?'. '+n+'.':'.'];
      if(/^https:\/\/[a-z0-9.-]+\.sharepoint\.com\//.test(f.web_url||'')){const a=el('a','',m3('open')+' ↗');a.href=f.web_url;a.target='_blank';a.rel='noopener noreferrer';kids.push(' ',a)}
      return part('files',f.folder,[line(kids),...f.why.map((w)=>note(m3('not_out')+' '+m3said(w),'bad')),el('div','row2',[press(m3('stop'),'','x',async()=>{await post('files',{to:null});await draw()})])])}
    const link=el('input','field');link.id='m365-link';link.type='url';link.maxLength=3000;link.autocomplete='off';link.placeholder='https://';
    return part('files',m3('is_off'),[line([el('b','',m3('od')+'. '),m3('od_why')]),el('div','row2',[press(m3('od_do'),'primary','file-check',async()=>{if(!has('onedrive'))return allow('onedrive');await post('files',{to:'onedrive'});await draw()})]),
      line([el('b','',m3('sp')+'. '),m3('sp_why')]),has('sharepoint')?el('div','form-row',[fld(m3('sp_url'),link),el('div','',[press(m3('sp_save'),'','check',async()=>{const v=link.value.trim();if(!v)return;await post('files',{to:'sharepoint',link:v});await draw()})])])
        :el('div','row2',[press(m3('sp_do'),'','shield-check',()=>allow('sharepoint'))])]);
  }
  function bookPart(){
    const d=new Date(),of=(back)=>{const x=new Date(Date.UTC(d.getFullYear(),d.getMonth()-back,1));return x.toISOString().slice(0,7)};
    return part('book','',[el('div','row2',[0,1].map((back)=>press(of(back),'','download',()=>download('/v1/m365/workbook/'+of(back),'purser-'+of(back)+'.xlsx'))))]);
  }
  async function draw(){
    const [s,alerts]=await Promise.all([api('/v1/m365'),api('/v1/alerts').catch((e)=>{if(e instanceof Expired)throw e;return null})]);
    const c=s.connection,on=c.status==='connected',t=s.last_run&&s.last_run.trouble;
    const rows=[[m3('title'),el('span','pill'+(on?' ok':c.ended_reason&&c.ended_reason!=='owner'?' warn':''),m3(on?'on':'off'))]];
    if(on&&c.account)rows.push([m3('as'),c.account]);
    if(on)rows.push([m3('last'),s.last_run?stamp(s.last_run.at):m3('never')]);
    const kids=[dl(rows)];
    if(!on&&(c.ended_reason==='refused'||c.ended_reason==='person_left'))kids.push(note(m3('e_'+c.ended_reason),'bad'));
    if(on&&t&&M365_W.en['t_'+t])kids.push(note(m3('t_'+t),t==='busy'?'info':'bad'));
    if(on&&c.parts.includes('mail')&&!s.mail.folder)open.add('mail');
    kids.push(...[mailPart(s),teamsPart(alerts),filesPart(s),bookPart()].filter(Boolean));
    if(on)kids.push(el('p','sub',m3('bye_why')),el('div','row2',[press(m3('bye'),'danger','x',async()=>{if(!confirm(m3('bye_q')))return;const r=await api('/v1/m365',{method:'DELETE'});await draw();tell(m3said(r.note),'info')})]));
    bodyBox.replaceChildren(...kids);
  }
  card.replaceChildren(el('h2','',m3('title')),el('p','',m3('lede')),said,bodyBox);
  const back=q&&q.get&&q.get('m365');
  if(back){const code=q.get('code'),state=q.get('state');history.replaceState(null,'','#/connections');
    if(back!=='back'||!code||!state)tell(m3('refused'),'bad');
    else try{await post('finish',{code,state});tell(m3('done'),'ok')}catch(e){if(e instanceof Expired)throw e;tell(m3said(e.message),'bad')}}
  try{await draw()}catch(e){if(e instanceof Expired)throw e;bodyBox.replaceChildren(note(m3said(e.message),'bad'))}
  if(back)setTimeout(()=>card.scrollIntoView({block:'start'}),0);
  return card;
}
`;

// The Microsoft 365 card on the console's Connections page (../../src/console.ts MORE_IN_CONSOLE; docs/portal-parts.md): what is
// connected, which Outlook folder is read, who hears in Teams that a payment waits, where paid invoices are filed, and the
// month's workbook. One picture of what comes in and goes out, each with its last sign of life out of the record, and the settings of each
// one press away (./officeCards.ts). Of the page's own pieces (el, btn, fld, dl, note), and only served
// where this host switched the part on (./m365.ts startM365). Every word from outside is set as text.
import { SAYS } from "./m365Words.js";
import { OFFICE_CARDS_JS } from "./officeCards.js";

const WORDS = {
  en: {
    title: "Microsoft 365", lede: "Nothing there can approve a payment: only your passkey in Purser can.", h_on: "Microsoft 365 is connected.", h_off: "Connect your Microsoft 365.", h_bad: "Microsoft 365 needs you.", h_end: "The connection ended.",
    none_yet: "Nothing yet", m_n: "invoices came in", m_look: "Looked {n}", t_say: "Hears when a payment waits", t_last: "Last message {n}", x_say: "The month for your bookkeeper", x_last: "Last written {n}", x_get: "Download", f_tile: "OneDrive or SharePoint", f_say: "Paid invoices with their proof", f_last: "Last file {n}", manage: "Account and disconnect", again: "Connect again",
    on: "Connected", off: "Not connected", as: "Account", last: "Last look", never: "Not yet",
    t_signed_out: "Microsoft refused the last look. Purser tries again; if this stays, connect again.", t_forbidden: "Microsoft does not let this account do that. An administrator of your Microsoft 365 may have to allow it. Purser tries again each hour.",
    t_not_found: "Microsoft does not find a folder you chose any more. Choose it again below.",
    t_busy: "Microsoft did not answer the last time. Purser tries again by itself.", t_agreement: "Your company's own invoices are not open in Purser yet, so nothing in Outlook is read.", t_purser: "The last look went wrong in Purser. It tries again by itself.",
    e_refused: "Microsoft took the connection back, for instance after a new password. Connect again: Purser goes on where it was.", e_person_left: "The person who connected this left the company in Purser, so the connection ended. Connect it with another account.",
    mail: "Invoices from Outlook", mail_why: "You choose one folder. A mail that comes into it with an attachment comes into Purser once, from now on. Purser changes nothing in Outlook unless you switch the label on.",
    mail_all: "Microsoft can only allow a whole mailbox, not one folder. Best is a mailbox that is only for invoices.", mail_do: "Allow Outlook", folder: "Folder", pick: "Choose a folder", save: "Read this folder", other: "Another folder", stop: "Stop",
    inbox: "Choose a folder with only invoices in it. Every mail with an attachment in it is kept in Purser.", sender: "Purser shows what Microsoft says of a sender and does not go by it yet. So somebody looks at each of these invoices before it can be paid.",
    awake: "While this page is open Purser looks every ten seconds.", last_h: "The last mails", w_passed: "Microsoft confirmed the sender", w_failed: "Microsoft could not confirm the sender", w_unclear: "Microsoft does not say clearly who sent it", open_inv: "Open the invoice", times: "Times",
    lab_h: "A label on the mail", lab_why: "In Outlook, the mail itself then says how far it is: reading, waits for you, sign, payment on its way, paid, stopped or was here already.", lab_all: "Microsoft only allows this for the whole mailbox: with it, an app could change every mail there. Purser changes the label and nothing else, and never sends mail. Use it for a mailbox that is only for invoices.",
    lab_allow: "Allow the label", lab_tick: "This mailbox is only for invoices", lab_do: "Switch the label on", lab_on: "The label is on.", lab_off: "Switch the label off", lab_need: "Tick it first: a label is for a mailbox with only invoices.",
    n_in: "{n} came in", n_busy: "{n} on the way", n_no: "{n} not taken in", n_alone: "{n} without an attachment, left alone", n_before: "{n} were there before, left alone",
    passing: "Purser is still going through what was in this folder already. Until that is done, an older mail you move into it can count as one that was there. Wait until this line is gone, then move it in.", reads: "Purser reads", look: "Look now", looked: "Purser looked.",
    teams: "A notice in Teams", teams_why: "When a payment waits for you, a message says how much, to whom, what the checks said, and has one link to the page where you sign. Nobody can approve in Teams.",
    teams_how: "In Teams, open the channel's menu, choose Workflows, then Send webhook alerts to a channel. Paste its address here.", teams_url: "Address from Teams", teams_do: "Add", teams_on: "Teams hears it", teams_wait: "Added. A new address starts to hear after a day, or as soon as a second owner confirms it.", teams_all: "All notices",
    files: "Paid invoices in OneDrive or SharePoint", files_why: "Each paid invoice and its proof go into one folder, by year and month, with the month's workbook. Purser never writes over a file somebody changed.",
    od: "OneDrive", od_why: "Purser gets a folder of its own and sees nothing else there.", od_do: "Use OneDrive", sp: "SharePoint", sp_why: "Your administrator first lets Purser into one site. Then you choose the folder.", sp_do: "Allow SharePoint", sp_url: "The folder's address", sp_save: "Use this folder",
    f_in: "Files go to", f_n: "{n} files written", f_stuck: "{n} could not be written", open: "Open the folder",
    book: "The month as a workbook", book_why: "For your bookkeeper: the booked lines, what was paid, and what is still missing.", bye: "Disconnect", bye_why: "After disconnecting, what is in Purser stays, and so do the files it wrote at Microsoft.", bye_q: "Disconnect Microsoft 365? No invoice comes in from Outlook any more, and nothing is filed there.", is_off: "Off", is_on: "On", no_folder: "Choose a folder", not_in: "Not taken in:", not_out: "Not written:", refused: "You did not allow it at Microsoft, so nothing changed.", done: "Connected. Now choose what Purser does with it.",
  },
  nl: {
    title: "Microsoft 365", lede: "Daar kan niets een betaling goedkeuren: dat kan alleen jouw passkey in Purser.", h_on: "Microsoft 365 is gekoppeld.", h_off: "Koppel je Microsoft 365.", h_bad: "Microsoft 365 heeft je nodig.", h_end: "De koppeling is gestopt.",
    none_yet: "Nog niets", m_n: "facturen binnengekomen", m_look: "Gekeken {n}", t_say: "Hoort het als een betaling wacht", t_last: "Laatste bericht {n}", x_say: "De maand voor je boekhouder", x_last: "Laatst geschreven {n}", x_get: "Downloaden", f_tile: "OneDrive of SharePoint", f_say: "Betaalde facturen met het bewijs", f_last: "Laatste bestand {n}", manage: "Account en ontkoppelen", again: "Koppel opnieuw",
    on: "Gekoppeld", off: "Niet gekoppeld", as: "Account", last: "Laatst gekeken", never: "Nog niet",
    t_signed_out: "Microsoft weigerde de laatste keer. Purser probeert het opnieuw; blijft dit staan, koppel dan opnieuw.", t_forbidden: "Microsoft laat dit account dat niet doen. Misschien moet een beheerder van jullie Microsoft 365 het toestaan. Purser probeert het elk uur opnieuw.",
    t_not_found: "Microsoft vindt een map die je koos niet meer. Kies haar hieronder opnieuw.",
    t_busy: "Microsoft gaf de laatste keer geen antwoord. Purser probeert het vanzelf opnieuw.", t_agreement: "De eigen facturen van jullie bedrijf staan nog niet open in Purser, dus er wordt niets in Outlook gelezen.", t_purser: "De laatste keer ging er iets mis in Purser. Het probeert het vanzelf opnieuw.",
    e_refused: "Microsoft trok de koppeling in, bijvoorbeeld na een nieuw wachtwoord. Koppel opnieuw: Purser gaat verder waar het was.", e_person_left: "Wie dit koppelde, is in Purser uit het bedrijf. Daarom is de koppeling gestopt. Koppel met een ander account.",
    mail: "Facturen uit Outlook", mail_why: "Je kiest één map. Een mail die daar vanaf nu in komt en een bijlage heeft, komt één keer in Purser. In Outlook verandert Purser niets, tenzij je het label aanzet.",
    mail_all: "Microsoft kan alleen een hele mailbox toestaan, niet één map. Het beste is een mailbox die alleen voor facturen is.", mail_do: "Outlook toestaan", folder: "Map", pick: "Kies een map", save: "Lees deze map", other: "Andere map", stop: "Stop",
    inbox: "Kies een map waar alleen facturen in staan. Elke mail met een bijlage die erin komt, wordt in Purser bewaard.", sender: "Purser laat zien wat Microsoft van een afzender zegt en gaat daar nog niet op af. Daarom kijkt er iemand naar elk van deze facturen voordat die betaald kan worden.",
    awake: "Zolang deze pagina open is, kijkt Purser elke tien seconden.", last_h: "De laatste mails", w_passed: "Microsoft bevestigde de afzender", w_failed: "Microsoft kon de afzender niet bevestigen", w_unclear: "Microsoft zegt niet duidelijk wie hem stuurde", open_inv: "Open de factuur", times: "Tijden",
    lab_h: "Een label op de mail", lab_why: "In Outlook staat dan op de mail zelf hoever hij is: leest, wacht op jou, tekenen, betaling onderweg, betaald, gestopt of was er al.", lab_all: "Microsoft staat dit alleen toe voor de hele mailbox: een app kan daarmee elke mail daar veranderen. Purser verandert alleen het label en verstuurt nooit mail. Gebruik het voor een mailbox die alleen voor facturen is.",
    lab_allow: "Label toestaan", lab_tick: "Deze mailbox is alleen voor facturen", lab_do: "Zet het label aan", lab_on: "Het label staat aan.", lab_off: "Zet het label uit", lab_need: "Vink dit eerst aan: een label is voor een mailbox met alleen facturen.",
    n_in: "{n} binnengekomen", n_busy: "{n} onderweg", n_no: "{n} niet binnengehaald", n_alone: "{n} zonder bijlage, met rust gelaten", n_before: "{n} stonden er al, met rust gelaten",
    passing: "Purser loopt nog door wat al in deze map stond. Tot dat klaar is, kan een oudere mail die je erin zet meetellen als een die er al stond. Wacht tot deze regel weg is en zet hem er dan in.", reads: "Purser leest", look: "Kijk nu", looked: "Purser heeft gekeken.",
    teams: "Een bericht in Teams", teams_why: "Wacht er een betaling op je, dan zegt een bericht hoeveel, aan wie en wat de controles zeiden, met één link naar de pagina waar je tekent. In Teams kan niemand goedkeuren.",
    teams_how: "Open in Teams het menu van het kanaal, kies Werkstromen, en dan die iets in een kanaal plaatst als er een webhookaanvraag komt. Plak het adres daarvan hier.", teams_url: "Adres uit Teams", teams_do: "Toevoegen", teams_on: "Teams hoort het", teams_wait: "Toegevoegd. Een nieuw adres hoort pas na een dag iets, of zodra een tweede eigenaar het bevestigt.", teams_all: "Alle meldingen",
    files: "Betaalde facturen in OneDrive of SharePoint", files_why: "Elke betaalde factuur gaat met het bewijs in één map, per jaar en maand, samen met de werkmap van de maand. Purser schrijft nooit over een bestand heen dat iemand heeft gewijzigd.",
    od: "OneDrive", od_why: "Purser krijgt daar een eigen map en ziet verder niets.", od_do: "OneDrive gebruiken", sp: "SharePoint", sp_why: "Jullie beheerder laat Purser eerst toe tot één site. Daarna kies je de map.", sp_do: "SharePoint toestaan", sp_url: "Adres van de map", sp_save: "Gebruik deze map",
    f_in: "Bestanden gaan naar", f_n: "{n} bestanden opgeborgen", f_stuck: "{n} niet gelukt", open: "Open de map",
    book: "De maand als werkmap", book_why: "Voor je boekhouder: de geboekte regels, wat er is betaald en wat nog ontbreekt.", bye: "Ontkoppelen", bye_why: "Na het ontkoppelen blijft staan wat al in Purser is, en ook de bestanden die het bij Microsoft schreef.", bye_q: "Microsoft 365 ontkoppelen? Er komt dan geen factuur meer binnen uit Outlook en er wordt daar niets meer opgeborgen.", is_off: "Uit", is_on: "Aan", no_folder: "Kies een map", not_in: "Niet binnengehaald:", not_out: "Niet opgeborgen:", refused: "Je stond het bij Microsoft niet toe, dus er is niets veranderd.", done: "Gekoppeld. Kies nu wat Purser ermee doet.",
  },
} as const satisfies Record<"en" | "nl", Record<string, string>>;

const js = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c");
export const M365_CARD_JS = OFFICE_CARDS_JS + String.raw`
const M365_W=${js(WORDS)};
const M365_NL=${js(Object.fromEntries(Object.values(SAYS)))};
const m3=(k,v)=>String(M365_W[NL?'nl':'en'][k]).replace('{n}',v===undefined?'':String(v));
const m3said=(s)=>NL?(M365_NL[s]||nx(s)):s;
async function moreConnections(m,q){
  if(m.kind!=='session'||m.demo||m.role!=='owner')return el('span','');
  const card=el('div','card panel oc');card.id='m365';$oc.style();const X=$oc.box();
  const said=el('div','oc-said');said.setAttribute('role','status');
  const tell=(text,tone)=>{said.replaceChildren(note(text,tone))};
  const press=(label,cls,icon,run)=>{const b=btn(label,cls,icon);b.onclick=async()=>{b.disabled=true;said.replaceChildren();try{await run()}catch(e){if(!(e instanceof Expired))tell(m3said(e.message),'bad')}finally{b.disabled=false}};return b};
  const post=(path,body)=>api('/v1/m365/'+path,{method:'POST',body:body||{}});
  const allow=async(part)=>{const r=await post('connect',{parts:[part]});location.assign(r.url)};
  const go=async(run)=>{said.replaceChildren();try{await run()}catch(e){if(!(e instanceof Expired))tell(m3said(e.message),'bad')}};
  const line=(kids)=>el('p','',kids);
  const counts=(list)=>list.filter((x)=>x[1]>0).map((x)=>m3(x[0],x[1])).join(' · ');
  ${/* The settings of each part: under the picture, and open only when its tile was pressed. */""}
  const part=(key,state,kids)=>{const x=X.panel(key,m3(key),[el('p','',m3(key+'_why')),...kids]);x.id='m365-'+key;return x};
  function mailPart(s){
    if(!s.connection.parts.includes('mail'))return part('mail',m3('is_off'),[note(m3('mail_all')),el('div','row2',[press(m3('mail_do'),'primary','shield-check',()=>allow('mail'))])]);
    const box=el('div','');
    const choose=async()=>{const r=await api('/v1/m365/folders');const sel=el('select','field');sel.id='m365-folder';
      for(const f of r.items){const o=el('option','','\u00a0'.repeat(f.depth*3)+f.name);o.value=f.id;sel.append(o)}
      box.replaceChildren(note(m3('inbox')),el('div','form-row',[fld(m3('folder'),sel),el('div','',[press(m3('save'),'primary','check',async()=>{await post('mail',{folder_id:sel.value});await draw()})])]));sel.focus()};
    if(!s.mail.folder)return part('mail',m3('no_folder'),[el('div','row2',[press(m3('pick'),'primary','inbox',choose)]),box]);
    const n=counts([['n_in',s.mail.filed],['n_busy',s.mail.busy],['n_no',s.mail.refused],['n_alone',s.mail.left_alone],['n_before',s.mail.was_there]]);
    ${/* The last mails, each with what Microsoft wrote of its sender: told, and nothing goes by it. */""}
    const row=(r)=>{const a=r.invoices.length===1?el('a','',m3('open_inv')):null;if(a)a.href='#/invoices/'+encodeURIComponent(r.invoices[0]);return el('li','',[el('span','',stamp(r.at)),el('span','',m3('w_'+(r.sender||'unclear'))),a])};
    const recent=(s.mail.recent||[]).length?[el('h3','',m3('last_h')),el('ul','m3-last',s.mail.recent.map(row))]:[];
    const tick=el('input','');tick.type='checkbox';tick.id='m365-only';const tl=el('label','m3-tick',[tick,m3('lab_tick')]);tl.htmlFor=tick.id;
    const label=[el('h3','',m3('lab_h')),...(s.mail.labels?[el('p','',m3('lab_on')),el('div','row2',[press(m3('lab_off'),'','x',async()=>{await post('labels',{on:false});await draw()})])]
      :[el('p','',m3('lab_why')),note(m3('lab_all')),...(s.connection.parts.includes('labels')?[tl,el('div','row2',[press(m3('lab_do'),'','check',async()=>{if(!tick.checked){tell(m3('lab_need'),'bad');tick.focus();return}await post('labels',{on:true,only_invoices:true});await draw()})])]:[el('div','row2',[press(m3('lab_allow'),'','shield-check',()=>allow('labels'))])])])];
    return part('mail',s.mail.folder,[line([m3('reads')+' ',el('b','',s.mail.folder),n?'. '+n+'.':'.']),...s.mail.why.map((w)=>note(m3('not_in')+' '+m3said(w),'bad')),s.mail.passing?note(m3('passing')):null,note(m3('sender')),el('p','sub',m3('awake')),
      el('div','row2',[press(m3('look'),'','search',async()=>{const r=await post('run');await draw();if(!(r.last_run&&r.last_run.trouble))tell(m3('looked'),'ok')}),press(m3('other'),'','inbox',choose),press(m3('stop'),'','x',async()=>{await post('mail',{folder_id:null});await draw()}),press(m3('times'),'','download',()=>download('/v1/m365/times','outlook-times.json'))]),box,...recent,...label]);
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
  ${/* What comes in at the left, what goes out at the right. Every figure and every time is the record's own. */""}
  function picture(s,alerts,panels){
    const has=(p)=>s.connection.parts.includes(p),when=(k,at)=>at?m3(k,$oc.when(at)):m3('none_yet'),m=s.mail,f=s.files,own=alerts?alerts.targets.filter((x)=>x.channel==='teams'):[],told=alerts?(alerts.deliveries||[]).filter((x)=>x.channel==='teams'&&x.status==='sent').map((x)=>String(x.updated_at||x.created_at)).sort().pop():null;
    const tiles={mail:m.folder?$oc.tile({icon:'mail',name:'Outlook',n:m.filed,say:[m3('m_n'),m.folder,when('m_look',m.looked_at||(s.last_run&&s.last_run.at))],on:true,tall:true}):$oc.tile({icon:'mail',name:'Outlook',state:m3(has('mail')?'no_folder':'is_off'),say:m3('mail'),tall:true}),
      teams:panels.teams?$oc.tile({icon:'smartphone',name:'Teams',state:m3(own.length?'is_on':'is_off'),say:own.length?when('t_last',told):m3('t_say'),on:!!own.length}):null,
      files:f.kind?$oc.tile({icon:'file-check',name:m3(f.kind==='sharepoint'?'sp':'od'),n:f.filed,say:[f.folder,f.stuck?m3('f_stuck',f.stuck):when('f_last',f.last_at)],on:true,bad:f.stuck>0}):$oc.tile({icon:'file-check',name:m3('f_tile'),state:m3('is_off'),say:m3('f_say')}),
      book:$oc.tile({icon:'layout-dashboard',name:'Excel',state:m3(f.kind?'is_on':'x_get'),say:f.kind?when('x_last',f.book_at):m3('x_say'),on:!!f.kind})};
    for(const k of Object.keys(tiles))if(tiles[k])X.tie(k,tiles[k],panels[k]);
    return $oc.flow([tiles.mail],[tiles.teams,tiles.files,tiles.book].filter(Boolean))}
  ${/* Awake while it is on a screen: the folder is looked at every ten seconds, and what came is drawn. Nobody is interrupted who has a choice open. */""}
  let waking=0,seen='';
  async function wake(){clearTimeout(waking);if(!card.isConnected)return;
    if(document.visibilityState!=='hidden')try{await post('awake');const s=await api('/v1/m365'),now=JSON.stringify([s.mail.filed,s.mail.busy,s.mail.refused,s.mail.recent]);if(seen&&now!==seen&&!card.contains(document.activeElement))await draw();seen=now}catch(e){if(e instanceof Expired||e.status===409)return}
    waking=setTimeout(wake,15000)}
  async function draw(){
    const [s,alerts]=await Promise.all([api('/v1/m365'),api('/v1/alerts').catch((e)=>{if(e instanceof Expired)throw e;return null})]);
    const c=s.connection,on=c.status==='connected',t=on&&s.last_run&&M365_W.en['t_'+s.last_run.trouble]?s.last_run.trouble:null,ended=!on&&(c.ended_reason==='refused'||c.ended_reason==='person_left'),hard=!!t&&t!=='busy';X.fresh();
    if(on&&c.parts.includes('mail')&&!s.mail.folder&&!X.open.key)X.open.key='mail';
    ${/* One thing to do where something is wrong, and only a thing that helps. */""}
    const next=ended||t==='signed_out'?$oc.go(m3('again'),()=>go(()=>allow(c.parts[0]||'mail'))):t==='not_found'?$oc.go(m3('pick'),()=>X.press('mail',true)):!on?$oc.go(m3('mail_do'),()=>X.press('mail',true)):null;
    const band=$oc.band([$oc.head(m3(ended?'h_end':hard?'h_bad':on?'h_on':'h_off'),ended||hard),ended?$oc.say(m3('e_'+c.ended_reason)):null,t?$oc.say(m3('t_'+t)):null,ended||hard?null:$oc.say(m3('lede')),next]);
    const panels={mail:mailPart(s),teams:teamsPart(alerts),files:filesPart(s),book:bookPart()},kids=[said,picture(s,alerts,panels),...Object.values(panels).filter(Boolean)];
    if(on){const x=X.panel('acc',m3('as'),[dl([[m3('as'),c.account||null],[m3('last'),s.last_run?stamp(s.last_run.at):m3('never')]]),el('p','',m3('bye_why')),el('div','row2',[press(m3('bye'),'danger','x',async()=>{if(!confirm(m3('bye_q')))return;const r=await api('/v1/m365',{method:'DELETE'});X.open.key=null;await draw();tell(m3said(r.note),'info')})])]),b=$oc.link(m3('manage'));x.id='m365-acc';X.tie('acc',b,x);kids.push(el('div','oc-e',[el('span','',c.account||''),b]),x)}
    X.mark();card.replaceChildren(band,el('div','oc-r',kids));
    if(on&&s.mail.folder&&!waking)waking=setTimeout(wake,1000);
  }
  card.replaceChildren($oc.band([$oc.head(m3('title')+'.')]),el('div','oc-r',said));
  const back=q&&q.get&&q.get('m365');
  if(back){const code=q.get('code'),state=q.get('state');history.replaceState(null,'','#/connections');
    if(back!=='back'||!code||!state)tell(m3('refused'),'bad');
    else try{await post('finish',{code,state});tell(m3('done'),'ok')}catch(e){if(e instanceof Expired)throw e;tell(m3said(e.message),'bad')}}
  try{await draw()}catch(e){if(e instanceof Expired)throw e;tell(m3said(e.message),'bad')}
  if(back)setTimeout(()=>card.scrollIntoView({block:'start'}),0);
  return card;
}
`;

// Purser Cloud's "Calendar and spreadsheet" card (24 Dec 2026), under Connections: an owner makes a read-only link for a
// calendar app or for a spreadsheet (POST /v1/feeds, cloud/src/feeds.ts), sees which ones are live and stops one.
//   - The address is shown once, right after it is made, with a button that copies it; the list never holds an address.
//   - The page says before the link is made who can read it: in Google Sheets everyone who can open the sheet also sees
//     the link (IMPORTDATA holds it as text); for Excel it gives the way without a link (a read key as the password).
//   - Making and stopping ask for the passkey: api() does that when the cloud answers step_up_required.
// Also the webhook card's last deliveries, with "Send again" where the cloud offers it (cloud/src/webhookOutbox.ts).
// It builds elements only through the console's el() and sets text as text.

export const FEEDS_JS = String.raw`
// --- Calendar and spreadsheet (cloud/src/consoleFeeds.ts) -----------------------------------------------------------
function feedCopy(text,label){const b=btn(label||t('cs.claude.copy'),'','copy');b.onclick=async()=>{try{await navigator.clipboard.writeText(text);b.replaceChildren(ic('circle-check'),t('cs.copied'))}catch(x){}};return b}
async function feedsCard(){
  const card=el('div','card panel feeds');card.id='feeds';const list=el('div','');const out=el('div','');out.setAttribute('role','status');
  const say=(e)=>{if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))};
  async function draw(){
    const live=((await api('/v1/feeds')).links||[]).filter((l)=>!l.revoked_at);
    list.replaceChildren(...(live.length?live.map((l)=>{
      const stop=btn(t('cs.feeds.stop'),'danger','x');
      stop.onclick=async()=>{stop.disabled=true;try{await api('/v1/feeds/'+encodeURIComponent(l.id),{method:'DELETE'});out.replaceChildren(note(t('cs.feeds.stopped'),'ok'));await draw()}catch(e){stop.disabled=false;say(e)}};
      return el('div','row2 feed-row',[el('p','',[el('b','',t(l.kind==='calendar'?'cs.feeds.calendar':'cs.feeds.sheet')),l.kind==='calendar'&&l.with_names?' · '+t('cs.feeds.with_names'):'',' · '+t('cs.feeds.made',{when:stamp(l.created_at)}),' · '+(l.last_used_at?t('cs.feeds.used',{when:stamp(l.last_used_at)}):t('cs.feeds.unused'))]),stop])}):[el('p','',t('cs.feeds.none'))]));
  }
  const names=el('input','');names.type='checkbox';names.id='feed-names';const lab=el('label','check',[names,' ',t('cs.feeds.names')]);lab.htmlFor='feed-names';
  const make=(kind,label)=>{const b=btn(label,'primary',kind==='calendar'?'calendar-range':'download');b.id='feed-'+kind;
    b.onclick=async()=>{b.disabled=true;out.replaceChildren();
      try{const r=await api('/v1/feeds',{method:'POST',body:kind==='calendar'?{kind,with_names:names.checked}:{kind}});
        const text=kind==='sheet'?'=IMPORTDATA("'+r.url+'")':r.url;
        out.replaceChildren(el('div','once',[el('b','',t('cs.shown_once')),' '+t(kind==='sheet'?'cs.feeds.sheet_how':'cs.feeds.calendar_how'),el('code','cmd',text),el('div','row2',[feedCopy(text)])]));
        await draw()}
      catch(e){say(e)}finally{b.disabled=false}};return b};
  const csvUrl=location.origin+'/v1/invoices.csv';
  card.replaceChildren(el('h2','',t('cs.feeds.title')),el('p','',t('cs.feeds.lede')),list,out,
    el('h3','',t('cs.feeds.calendar')),el('p','',t('cs.feeds.calendar_s')),lab,el('div','row2',[make('calendar',t('cs.feeds.make_calendar'))]),
    el('h3','',t('cs.feeds.sheet')),note(t('cs.feeds.sheet_warn')),el('div','row2',[make('sheet',t('cs.feeds.make_sheet'))]),
    el('h3','',t('cs.feeds.excel')),el('p','',t('cs.feeds.excel_s')),el('code','cmd',csvUrl),el('div','row2',[feedCopy(csvUrl)]));
  try{await draw()}catch(e){if(e instanceof Expired)throw e;list.replaceChildren(note(e.message,'bad'))}
  return card;
}
// The webhook's last deliveries: what each was, how it stands, and one more try for one Purser gave up on.
function deliveriesList(rows,again){
  if(!rows.length)return el('p','',t('cs.hook.d.none'));
  const code=(n)=>n?t('cs.hook.last',{status:String(n)}):t('cs.hook.d.silent');
  const words=(d)=>d.status==='waiting'?t('cs.hook.d.waiting',{when:stamp(d.next_at)})+' · '+code(d.last_status):d.status==='delivered'?t('cs.hook.d.delivered'):d.status==='given_up'?t('cs.hook.d.given_up',{n:String(d.sends)})+' · '+code(d.last_status):t('cs.hook.d.stopped');
  const tone={waiting:' warn',delivered:' ok',given_up:' bad',stopped:''};
  return el('ul','hook-rows',rows.map((d)=>{const li=el('li','',[el('span','pill'+(tone[d.status]||''),words(d)),' ',el('span','mono',d.type),' · '+stamp(d.created_at)]);
    if(d.can_send_again){const b=btn(t('cs.hook.again'),'','zap');b.onclick=()=>again(d,b);li.append(' ',b)}
    return li}));
}
`;

// More to try in the Sandbox (27 Dec 2026, the owner: "the sandbox may be bigger: send in real PDFs, with a privacy check that it
// is their own choice, and let their own AI make things"):
//
//   trapCard()   one trap at a time: a changed account, a name one letter off, the same invoice twice, a total that is too
//                high, a mail that pushes. Purser makes the invoice (POST /v1/sandbox/generate, trap) and the card says what
//                its checks answered, from the record.
//   madeUp()     an invoice somebody makes: typed, or by their own AI. What is sent is what stands in the form, with a test
//                account, after a tick that it is made up (POST /v1/sandbox/invoices, made_up).
//
// A PDF of one's own goes another way (./consoleOwn.ts, #/own). A company's own invoices still wait for its agreement
// (./pilotAgreement.ts); nothing here is a way around that.

export const TRAPS = ["changed_iban", "lookalike", "duplicate", "inflated", "urgent_email"] as const;

export const SANDBOX_MORE_WORDS = {
  en: {
    f_h: "Try to fool Purser", f_p: "Pick a trap. Purser makes the invoice and then has to find it.", changed_iban: "Another bank account", changed_iban_p: "A known supplier asks you to pay somewhere else.", lookalike: "Almost the same name", lookalike_p: "One letter is different.", duplicate: "The same invoice twice", duplicate_p: "With a new number on it.", inflated: "A total that is too high", inflated_p: "More than its lines add up to.", urgent_email: "A mail that pushes you", urgent_email_p: "Pay today, tell nobody.",
    f_got: "Caught. {why}", f_not: "Purser let this one through. Tell me, with the button Your pilot.", f_see: "See the invoice",
    b_h: "What do you want to try?", b_p: "Pick one. Each takes a minute, and nothing you do here can cost money.", b_n: "{a} of {b} tried", b_done: "Tried",
    g_in: "Get invoices in", g_catch: "Catch what is wrong", g_pay: "Pay", g_rest: "Run it",
    x_ten: "Bring in a week of invoices", x_pdf: "Use a PDF of your own", x_type: "Type one yourself", x_ai: "Let your own AI make some", x_fix: "Correct what was read wrong", x_trap: "Try to fool Purser", x_why: "See why one was stopped", x_no: "Refuse an invoice", x_sign: "Sign a payment", x_alone: "Let Purser pay the small ones", x_stop: "Stop every payment, and start again", x_ask: "Ask Purser a question", x_books: "Look at your books and VAT", x_team: "Invite a colleague", x_agents: "Watch two AI agents bargain", x_rule: "Set your own rules",
    m_h: "Make your own", l_h: "What there is to spend",
    y_h: "Type an invoice", y_p: "Purser makes the PDF and checks it.",
    a_h: "Let your own AI make them", a_p: "Works with ChatGPT, Claude, Copilot or any other.", a_1: "1. Copy this and give it to your AI.", a_2: "2. Paste its answer here.", a_copy: "Copy the question", a_copied: "Copied", a_ph: "Paste the answer of your AI here", a_go: "Bring them in", a_bad: "This is not a list of invoices Purser can read. Ask your AI for only the JSON.", a_many: "Purser takes the first {n}.", a_done: "{n} came in.", a_no: "{n} did not: {why}",
    ok: "I choose this. It is a test invoice: no real supplier or account is in it. Purser keeps what stands here in my test company until it is closed.", ok_no: "Tick the box first.", send: "Send it to Purser", sent: "It came in.", supplier: "Supplier",
  },
  nl: {
    f_h: "Probeer Purser te foppen", f_p: "Kies een valstrik. Purser maakt de factuur en moet hem daarna zelf vinden.", changed_iban: "Een ander rekeningnummer", changed_iban_p: "Een bekende leverancier vraagt om ergens anders te betalen.", lookalike: "Bijna dezelfde naam", lookalike_p: "Eén letter is anders.", duplicate: "Twee keer dezelfde factuur", duplicate_p: "Met een nieuw nummer erop.", inflated: "Een te hoog totaal", inflated_p: "Meer dan de regels samen.", urgent_email: "Een mail die pusht", urgent_email_p: "Betaal vandaag, vertel het niemand.",
    f_got: "Gevonden. {why}", f_not: "Purser liet deze door. Vertel het me, met de knop Jouw pilot.", f_see: "Bekijk de factuur",
    b_h: "Wat wil je proberen?", b_p: "Kies er een. Elk kost een minuut, en niets wat je hier doet kan geld kosten.", b_n: "{a} van {b} geprobeerd", b_done: "Geprobeerd",
    g_in: "Facturen binnenhalen", g_catch: "Vangen wat niet klopt", g_pay: "Betalen", g_rest: "Ermee werken",
    x_ten: "Haal een week facturen binnen", x_pdf: "Gebruik een eigen pdf", x_type: "Typ er zelf een", x_ai: "Laat je eigen AI er maken", x_fix: "Verbeter wat verkeerd gelezen is", x_trap: "Probeer Purser te foppen", x_why: "Zie waarom er een is tegengehouden", x_no: "Weiger een factuur", x_sign: "Teken een betaling", x_alone: "Laat Purser de kleine betalen", x_stop: "Stop elke betaling, en start weer", x_ask: "Stel Purser een vraag", x_books: "Bekijk je boeken en btw", x_team: "Nodig een collega uit", x_agents: "Zie twee AI-agenten onderhandelen", x_rule: "Stel je eigen regels in",
    m_h: "Maak er zelf een", l_h: "Wat er te besteden is",
    y_h: "Typ een factuur", y_p: "Purser maakt de pdf en controleert hem.",
    a_h: "Laat je eigen AI ze maken", a_p: "Werkt met ChatGPT, Claude, Copilot of een andere.", a_1: "1. Kopieer dit en geef het aan je AI.", a_2: "2. Plak het antwoord hier.", a_copy: "Kopieer de vraag", a_copied: "Gekopieerd", a_ph: "Plak hier het antwoord van je AI", a_go: "Haal ze binnen", a_bad: "Dit is geen lijst facturen die Purser kan lezen. Vraag je AI om alleen de JSON.", a_many: "Purser neemt de eerste {n}.", a_done: "{n} kwamen binnen.", a_no: "{n} niet: {why}",
    ok: "Ik kies hier zelf voor. Het is een testfactuur: er staat geen echte leverancier of rekening in. Purser bewaart wat hier staat in mijn testbedrijf tot dat wordt gesloten.", ok_no: "Vink eerst het vakje aan.", send: "Stuur hem naar Purser", sent: "Hij is binnen.", supplier: "Leverancier",
  },
} as const;

/** How many invoices of somebody's own AI go in at once. */
export const AI_LIST_MAX = 10;

/** The list somebody's own AI made, and an amount as people write it. Pure, so its test needs no page. */
export const AI_LIST_JS = String.raw`
${/* The list an AI answered with, whatever it wrote around it, as bodies for POST /v1/sandbox/invoices; null: no list in it. The route judges each. */""}
${/* An amount as people write it, "1.250,00" and "1,250.00" and "1.250" alike, as "1250.00"; what cannot be read stays as it is, so the route refuses it by name. Pure. */""}
const smMoney=(v)=>{const r=String(v==null?'':v).replace(/[\s\u00a0]|EUR|USD|GBP|[€$£]/gi,''),d=/[.,](\d{1,2})$/.exec(r),p=d?r.slice(0,-d[0].length):r,w=/^[1-9]\d{0,2}(?:([.,])\d{3})(?:\1\d{3})*$/.test(p)?p.replace(/[.,]/g,''):p;return /^\d{1,9}$/.test(w)?w+'.'+(d?d[1].padEnd(2,'0'):'00'):r||'?'};
function aiInvoices(text,ibans,now){
  const s=String(text||''),b=s.lastIndexOf(']'),list=(v)=>{const l=(Array.isArray(v)?v:[v]).filter((x)=>x&&typeof x==='object'&&!Array.isArray(x));return l.length?l:null};let xs=null;
  ${/* A bracket in the words before the list is not the list: each place it can start is tried, a few. */""}
  for(let a=s.indexOf('['),n=0;!xs&&a>=0&&a<b&&n<20;a=s.indexOf('[',a+1),n++)try{xs=list(JSON.parse(s.slice(a,b+1)))}catch(e){}
  if(!xs)try{xs=list(JSON.parse(s))}catch(e){}if(!xs)return null;
  const day=(d)=>new Date(now+d*864e5).toISOString().slice(0,10),str=(v,n)=>String(v==null?'':v).replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,n),${/* An amount that cannot be read stays as it was written, so the route refuses that invoice by name: it is never filed as another amount. */""}
    money=(v)=>{if(typeof v==='number')return v>0&&v<1e9?v.toFixed(2):String(v);return smMoney(v)},isDay=(v)=>/^\d{4}-\d{2}-\d{2}$/.test(String(v||''))?String(v):null;
  return xs.map((x,k)=>{const issue=isDay(x.issue_date)||day(0),due=isDay(x.due_date)||day(30),ls=(Array.isArray(x.lines)&&x.lines.length?x.lines:[{description:x.description,unit_price:x.amount}]).slice(0,20);
    return {supplier:{name:str(x.supplier&&typeof x.supplier==='object'?x.supplier.name:x.supplier||x.supplier_name,80)||'Example Supplier',iban:ibans[k%ibans.length]},invoice_no:str(x.invoice_no||x.number,32)||'AI-'+(1001+k),issue_date:issue,due_date:due<issue?issue:due,
      lines:ls.map((l)=>({description:str(l&&l.description,120)||'Services',quantity:Math.max(1,Math.min(10000,Math.round(Number(l&&l.quantity)||1))),unit_price:money(l&&l.unit_price)})),vat_rate:[0,9,21].includes(Number(x.vat_rate))?Number(x.vat_rate):21,...(x.note?{note:str(x.note,240)}:{})}})}
`;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const SANDBOX_MORE_JS = AI_LIST_JS + String.raw`
${/* --- More to try in the Sandbox (cloud/src/consoleSandboxMore.ts) ---------------------------------------------------------- */""}
const SM_W=` + json(SANDBOX_MORE_WORDS) + String.raw`;
const smw=(k,v)=>{let s=SM_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/* The pages read again after new invoices. Before the first passkey the server did it already, and asking would open the passkey's window for nothing. */""}
const smSync=()=>S.via==='starter'?Promise.resolve():engineCall('/v1/engine/sync',{method:'POST'}).catch((e)=>{if(e instanceof Expired)throw e;return null});
const SM_ASK='Make 5 made-up supplier invoices to test an accounts-payable program. Invent every company; use no real company and no real person. Two of the five must have something wrong that a careful bookkeeper would notice. Answer with only a JSON array. Each item: {"supplier": "name", "invoice_no": "2026-104", "issue_date": "YYYY-MM-DD", "due_date": "YYYY-MM-DD", "vat_rate": 21, "lines": [{"description": "text", "quantity": 2, "unit_price": "125.00"}], "note": "a line of text printed on the invoice"}';
${/* A small invoice, drawn: a letterhead, lines, an amount; what is wrong with it stands out in red. kind: a trap, or a pack's three sheets. */""}
function sheetArt(kind){
  ${/* Its colours are the paper's own, by day and by night, so they are said here and not in the stylesheet. */""}
  const INK='#0f1b26',LINE='#c3cdd2',RED='#c42f08',R=(x,y,w,h,fill)=>sv('rect',{x,y,width:w,height:h,rx:Math.min(h/2,1.6),fill}),T=(x,y,s,size,bad)=>{const n=sv('text',{x,y,fill:bad?RED:INK,'font-size':size,'font-weight':size>8?740:640,'letter-spacing':size>8?-.3:0});n.textContent=s;return n},ring=(x,y,rx,ry)=>sv('ellipse',{cx:x,cy:y,rx,ry,fill:'none',stroke:'#e0401a','stroke-width':1.3,transform:'rotate(-3 '+x+' '+y+')'});
  const sheet=(x,y,turn,o)=>sv('g',{transform:'translate('+x+' '+y+') rotate('+turn+' 27 36)'},[sv('rect',{width:54,height:72,rx:2.5,fill:'#fcfcfa',stroke:'#9fb0b8','stroke-width':.5}),R(0,0,54,3.4,['#17415c','#6b3b1f','#1f5a52'][o.hue||0]),o.name?T(6,14,o.name,5.6):R(6,9.5,22,3.2,INK),R(38,10,10,2.2,LINE),R(6,20,30,2,LINE),R(6,25,24,2,LINE),T(6,41,o.amt||'€ 480',11,o.red==='amt'),R(6,48,18,2,LINE),T(6,57,o.acc||'NL •• 3000',5.6,o.red==='acc'),o.say?T(6,66,o.say,5.6,true):R(6,63,26,2,LINE),...(o.more||[])]);
  const A={changed_iban:()=>[sheet(33,8,-3,{acc:'XX •• 4931',red:'acc',more:[ring(20.5,55,20,5)]})],
    lookalike:()=>[sheet(10,10,-7,{name:'Bergtex'}),sheet(56,8,5,{name:'Bergtexe',hue:1,more:[ring(27.5,12.6,6,5)]})],
    duplicate:()=>[sheet(22,6,-8,{}),sheet(44,10,5,{more:[ring(41,11,9.5,4.4)]})],
    inflated:()=>[sheet(33,8,3,{amt:NL?'€ 1.480':'€ 1,480',red:'amt',more:[ring(20,37.5,20,7)]})],
    urgent_email:()=>[sheet(33,8,-3,{say:NL?'VANDAAG!':'TODAY!',more:[ring(17,64,17,5)]})],
    mixed:()=>[sheet(8,12,-10,{hue:1}),sheet(34,7,-1,{amt:'€ 240',hue:2}),sheet(60,11,9,{red:'acc',acc:'XX •• 4931',more:[ring(20.5,55,20,5)]})],
    fraud_week:()=>[sheet(8,12,-10,{amt:NL?'€ 1.480':'€ 1,480',red:'amt',more:[ring(20,37.5,20,7)]}),sheet(34,7,-1,{red:'acc',acc:'XX •• 4931',more:[ring(20.5,55,20,5)]}),sheet(60,11,9,{say:NL?'VANDAAG!':'TODAY!',more:[ring(17,64,17,5)]})],
    month_end:()=>[sheet(8,12,-10,{amt:NL?'$ 1.758':'$ 1,758',hue:1}),sheet(34,7,-1,{amt:'£ 912',hue:2}),sheet(60,11,9,{amt:'- € 96'})]};
  return sv('svg',{viewBox:'0 0 122 92',class:'sa','aria-hidden':'true',focusable:'false'},A[kind]())}
${/* A trap as a card: the drawing, its name, one line. */""}
function trapTile(k,act){const b=el('button','sm-t',[sheetArt(k),el('b','',smw(k)),el('span','',smw(k+'_p'))]);b.type='button';b.id='sm-'+k;b.onclick=act;return b}
function trapCard(after){
  const said=el('div','sm-said');said.setAttribute('role','status');const all=[];
  const g=el('div','sm-traps',` + json(TRAPS) + String.raw`.map((k)=>{const b=trapTile(k,async()=>{for(const x of all)x.disabled=true;said.replaceChildren();
      try{let f=null,bad=null;await liveMake({pack:'fraud_week',n:1,trap:k},{done:async(rs)=>{engineStale();const l=rs.at(-1);if(l&&l.answer)f=l.answer;else bad=l&&l.error}});if(!f)throw bad||new Error(smw('f_not'));const stopped=!!(f.invoice&&!f.invoice.payable);
        const a=f.invoice?el('a','btn primary',[smw('f_see'),ic('arrow-right')]):null;if(a)a.href='#/invoices/'+encodeURIComponent(f.invoice.id);
        said.replaceChildren(note(stopped?smw('f_got',{why:heldWhy({status:f.invoice.status,findings:f.invoice.findings.map((code)=>({code}))})+'.'}):smw('f_not'),stopped?'ok':'warn'),...(a?[el('div','row2',[a])]:[]));after()}
      catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{for(const x of all)x.disabled=false}});all.push(b);return b}));
  return el('section','card sm-fool',[el('h2','',smw('f_h')),el('p','m',smw('f_p')),g,said])}
${/* Everything there is to try, as things to do (27 Dec 2026, the owner: "people must really be able to test it"): each goes to the
   place where it is done; its tick is the company's own record where there is one, else that this person went there in this browser. */""}
async function tryBoard(){
  const [ev,H,us]=await Promise.all([wlSoft('/v1/engine/invoices'),wlSoft('/v1/home'),S.via==='starter'?null:wlSoft('/v1/users?limit=5')]),items=(ev&&ev.items)||[],T=(H&&H.totals)||{alone:0,signed:0},M=wlMarks();
  const inv=(i)=>i?'#/invoices/'+encodeURIComponent(i.id):'#/invoices',D=wlDone(items),held=items.find((i)=>wlHeld(i)&&wlFraud(i))||items.find(wlHeld),big=items.filter(wlBig).sort((a,b)=>(b.practice?1:0)-(a.practice?1:0))[0];
  const to=(id,open)=>()=>{const n=document.getElementById(id);if(!n)return;const d=n.closest('details');if(d&&open)d.open=true;const at=d||n.closest('.card')||n;at.scrollIntoView({block:'start',behavior:WL_CALM()?'auto':'smooth'});const f=open?d.querySelector('summary'):n;f.focus({preventScroll:true})};
  const G=[['g_in',[['ten','file-text',to('sb-gen'),!!M.pack||items.filter((i)=>i.practice).length>4],['pdf','receipt','#/own',D.own],['type','file-text',to('sm-name',true)],['ai','sparkles',to('sm-ai',true)]]],
    ['g_catch',[['trap','triangle-alert',to('sm-changed_iban'),D.trick],['why','octagon-x',inv(held)],['no','ban',inv(items.filter(wlHeld)[1]||held),items.some((i)=>i.status==='rejected')],['fix','receipt',inv(items.find((i)=>i.status==='needs_review')||held)]]],
    ['g_pay',[['sign','scan-face',inv(big),T.signed>0],['alone','circle-check',T.alone>0?'#/transactions':to('practice-limit'),T.alone>0],['stop','octagon-x',()=>openStop()],['rule','sliders-horizontal','#/security-settings']]],
    ['g_rest',[['ask','sparkles',()=>{const b=$('#pask-fab');if(b)b.click();else openFb('ask')}],['books','book-open','#/books'],['team','users','#/settings?at=people',!!(us&&(us.items||[]).length>1)],['agents','bot','https://purseragent.com/negotiate']]]];
  const all=G.flatMap((g)=>g[1]),did=(x)=>x[3]===undefined?!!M['x_'+x[0]]:x[3],n=el('span','num sm-n','');
  const count=()=>{n.textContent=smw('b_n',{a:all.filter(did).length,b:all.length})};count();
  ${/* Three that are paid or were looked at: enough to look back on. */""}
  const done=items.filter((i)=>['paid','paid_elsewhere','rejected'].includes(i.status)||wlHeld(i)).length;
  const one=(x)=>{const [k,icon,go]=x,link=typeof go==='string',b=el(link?'a':'button','sm-x'+(did(x)?' done':''),[el('span','hu-ic',ic(did(x)?'check':icon)),el('b','',smw('x_'+k)),did(x)?el('span','vh',smw('b_done')):null]);b.id='sm-x-'+k;
    if(link){b.href=go;if(/^https:/.test(go)){b.target='_blank';b.rel='noopener noreferrer'}}else b.type='button';b.addEventListener('click',()=>{if(x[3]===undefined){wlMark('x_'+k);b.classList.add('done');b.querySelector('.hu-ic').replaceChildren(ic('check'));M['x_'+k]=true;count()}if(!link)go()});return b};
  return el('section','card sm-board',[el('div','sm-bh',[el('div','',[el('h2','',smw('b_h')),el('p','m',smw('b_p'))]),n]),el('div','sm-bg',G.map(([h,xs])=>el('div','',[el('h3','',smw(h)),...xs.map(one)]))),done>=3?hubEnough():null])}
${/* The box somebody ticks themselves: that it is made up, and that Purser keeps it. */""}
function smTick(){const i=el('input','');i.type='checkbox';const l=el('label','consent sm-ok',[i,el('span','',smw('ok'))]);return {el:l,get on(){return i.checked},off(){i.checked=false},ask(said){said.replaceChildren(note(smw('ok_no'),'bad'));i.focus()}}}
function madeUp(sb,recount,seeLink,fold){
  const inp=(id,max,v)=>{const i=el('input','field');i.id=id;i.maxLength=max;i.value=v;return i},today=new Date().toISOString().slice(0,10),later=new Date(Date.now()+30*864e5).toISOString().slice(0,10);
  const form=(pre)=>{const said=el('div','');said.setAttribute('role','status');
    const name=inp(pre+'-name',80,'Example Supplier B.V.'),no=inp(pre+'-no',32,'INV-'+today.slice(0,4)+'-'+(100+crypto.getRandomValues(new Uint16Array(1))[0]%899)),desc=inp(pre+'-desc',120,NL?'Diensten':'Services'),price=inp(pre+'-price',13,'250.00'),qty=inp(pre+'-qty',5,'1');qty.type='number';qty.min='1';price.inputMode='decimal';
    const pick=(xs)=>{const s=el('select','field');for(const [v,l] of xs){const o=el('option','',l);o.value=v;s.append(o)}return s},iban=pick(sb.test_ibans.map((x)=>[x.iban,x.iban+' ('+x.country+')'])),vat=pick(['21','9','0'].map((p)=>[p,p+'%'])),date=(v)=>{const i=el('input','field');i.type='date';i.value=v;return i},issue=date(today),due=date(later),tick=smTick(),send=btn(smw('send'),'primary','file-text');
    send.onclick=async()=>{if(!tick.on)return tick.ask(said);send.disabled=true;said.replaceChildren();
      try{const r=await api('/v1/sandbox/invoices',{method:'POST',body:{made_up:true,supplier:{name:name.value.trim(),iban:iban.value},invoice_no:no.value.trim(),issue_date:issue.value,due_date:due.value,lines:[{description:desc.value.trim()||'Services',quantity:Math.max(1,Number(qty.value)||1),unit_price:smMoney(price.value)}],vat_rate:Number(vat.value)}});
        await smSync();engineStale();recount();said.replaceChildren(note(smw('sent')+(r.invoice&&!r.invoice.payable?' '+heldWhy(r.invoice)+'.':''),'ok'),seeLink(r.invoice&&r.invoice.id))}
      catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{send.disabled=false}};
    return {nodes:[el('div','form-row',[fld(smw('supplier'),name),fld('IBAN',iban),fld(t('cs.sbx.no'),no)]),el('div','form-row',[fld(t('cs.sbx.issue'),issue),fld(t('cs.sbx.due'),due),fld(t('cs.sbx.vat'),vat)]),el('div','form-row',[fld(t('cs.sbx.desc'),desc),fld(t('cs.sbx.qty'),qty),fld(t('cs.sbx.price'),price)]),tick.el,el('div','row2',[send]),said]}};
  const typed=form('sm');
  const q=el('textarea','field sm-q');q.readOnly=true;q.rows=5;q.value=SM_ASK;q.setAttribute('aria-label',smw('a_1'));const copy=btn(smw('a_copy'),'','file-text');copy.onclick=()=>navigator.clipboard.writeText(SM_ASK).then(()=>{copy.lastChild.textContent=smw('a_copied')},()=>{q.focus();q.select()});
  const ans=el('textarea','field');ans.id='sm-ai';ans.rows=6;ans.maxLength=60000;ans.placeholder=smw('a_ph');ans.setAttribute('aria-label',smw('a_2'));const tick=smTick(),go1=btn(smw('a_go'),'primary','sparkles'),said=el('div','');said.setAttribute('role','status');
  go1.onclick=async()=>{const xs=aiInvoices(ans.value,sb.test_ibans.map((x)=>x.iban),Date.now());if(!xs){said.replaceChildren(note(smw('a_bad'),'bad'));ans.focus();return}if(!tick.on)return tick.ask(said);go1.disabled=true;let ok=0;const no=[];
    try{for(const b of xs.slice(0,` + String(AI_LIST_MAX) + String.raw`)){said.replaceChildren(el('p','wl-w',[el('i','wl-dot'),(ok+no.length+1)+' / '+Math.min(xs.length,` + String(AI_LIST_MAX) + String.raw`)]));try{await api('/v1/sandbox/invoices',{method:'POST',body:Object.assign({made_up:true},b)});ok++}catch(e){if(e instanceof Expired)throw e;no.push(e.message)}}
      await smSync();engineStale();recount();said.replaceChildren(...[ok?note(smw('a_done',{n:ok}),'ok'):null,no.length?note(smw('a_no',{n:no.length,why:no[0]}),'bad'):null,xs.length>` + String(AI_LIST_MAX) + String.raw`?note(smw('a_many',{n:` + String(AI_LIST_MAX) + String.raw`}),'info'):null,ok?seeLink():null].filter(Boolean))}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{go1.disabled=false}};
  return [el('h2','',smw('m_h')),fold('receipt',smw('y_h'),smw('y_p'),typed.nodes),
    fold('sparkles',smw('a_h'),smw('a_p'),[el('p','',smw('a_1')),q,el('div','row2',[copy]),el('p','',smw('a_2')),ans,tick.el,el('div','row2',[go1]),said])]}
`;

export const SANDBOX_MORE_CSS = `
.signed-in #view .sm-fool { padding: 24px; margin: 0 0 16px; } .signed-in #view .sm-fool h2 { margin: 0 0 4px; } .sm-fool > p { margin: 0 0 16px; } .sm-traps { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; } .sm-t { display: grid; align-content: start; gap: 4px; padding: 0 0 16px; border: 1px solid var(--border); border-radius: 14px; background: var(--bg); color: var(--text); font: inherit; text-align: left; cursor: pointer; overflow: hidden; transition: border-color .15s, transform .2s; } .sm-t > .sa { width: 100%; margin: 0 0 12px; background: var(--sunken); } .sm-t > b { padding: 0 16px; font-size: 16px; } .sm-t > span { padding: 0 16px; font-size: 14px; line-height: 1.4; color: var(--muted); } .sm-t:hover:not(:disabled) { border-color: var(--text); transform: translateY(-3px); } .sm-t:disabled { opacity: .5; cursor: progress; }
.signed-in #view .sm-board { padding: 26px; } .sm-bh { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px 20px; margin: 0 0 20px; } .signed-in #view .sm-bh h2 { margin: 0 0 4px; font-size: 24px; letter-spacing: -.02em; } .sm-bh p { margin: 0; } .sm-n { padding: 6px 12px; border-radius: 9px; background: var(--sunken); font-size: 14px; font-weight: 640; }
.sm-bg { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 22px; } .sm-bg > div { display: grid; align-content: start; gap: 8px; } .signed-in #view .sm-bg h3 { margin: 0 0 2px; font-size: 14px; font-weight: 600; color: var(--muted); } .sm-x { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 60px; padding: 8px 12px 8px 8px; border: 1px solid var(--border); border-radius: 12px; background: var(--bg); color: var(--text); font: inherit; text-align: left; text-decoration: none; cursor: pointer; transition: border-color .15s; } .sm-x:hover { border-color: var(--text); } .sm-x b { font-size: 15px; font-weight: 600; line-height: 1.3; } .sm-x.done .hu-ic { background: var(--accent); color: var(--bg); }
@media (max-width: 1180px) { .sm-bg { grid-template-columns: repeat(2, minmax(0, 1fr)); } } @media (max-width: 640px) { .sm-bg { grid-template-columns: minmax(0, 1fr); } .signed-in #view .sm-board { padding: 18px 16px; } }
.sa { display: block; } .sa g { transition: translate .3s; } :is(.sm-t, .gp.cards label):hover .sa g:last-child { translate: 0 -2px; } .sa text { font-family: var(--face); }
.gp.cards label > .sa { width: 100%; border-radius: 10px; background: var(--sunken); } .gp.cards label:has(> .sa) { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 14px; padding: 12px 12px 18px; } .gp.cards label > .sa ~ .gp-w { padding: 0 6px; }
@media (max-width: 1180px) { .sm-traps { grid-template-columns: repeat(3, minmax(0, 1fr)); } } @media (max-width: 760px) { .sm-traps { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; } .sm-t > :is(b, span) { padding: 0 12px; } .sm-t > b { font-size: 15px; } .gp.cards label:has(> .sa) { grid-template-columns: 104px minmax(0, 1fr) !important; align-items: center; padding: 10px !important; } } @media (prefers-reduced-motion: reduce) { .sm-t, .sa g { transition: none; } } .sm-said:not(:empty) { margin-top: 16px; }
.sm-ok { display: flex; align-items: flex-start; gap: 10px; margin: 14px 0; font-size: 15px; font-weight: 400; line-height: 1.5; } .sm-ok[hidden], .in > [hidden] { display: none !important; } .sm-ok input { flex: none; width: 20px; height: 20px; margin: 2px 0 0; } .sm-q { font: 14px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; } .in textarea.field { width: 100%; margin: 0 0 10px; }
`;

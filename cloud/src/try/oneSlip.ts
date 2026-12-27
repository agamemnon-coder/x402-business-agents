// The full demo's own path (/try/full; 24 Dec 2026, the owner: "it needs to be clean"). One invoice on paper goes through
// the whole demo and never leaves the screen: it is read, the visitor signs it with a passkey, one cent more is refused,
// the signed amount is paid, and the same paper ends as the receipt. Words: ./oneSlipCopy.ts. The picture on the first
// screen is the trial's (./scene.ts); the seal and the payment note are the site's (src/ui/seal.ts).
//
// Plain script and CSS as strings: no template literal inside them, no function turned into text. The script stands at
// the end of the page's own one (cloud/src/tryPage.ts, the slot before boot()) and adds no route and no check of its own:
// it calls the engine's, and what it says is what they answered. Kept true here, and held by test/one-slip.test.ts:
//   - no seal is drawn as signed before the approval route answered "approved";
//   - no refusal is drawn before the pay route answered "refused", and a changed cent that is accepted stops the page
//     (only on an answer that says so: where it was lost, the page says it does not know what came of the cent);
//   - what became of a payment is said by one function, slipKit.say, from the engine's own answers, on every screen and
//     after every reload: "paid" only of an invoice the engine has as paid (its pay route's "paid" says that the payment
//     ran, not that the bank finished it); "nothing was paid" only where the engine refused before anything ran, gave the
//     invoice back, or says the payout failed for good; else "we don't know yet" (unsure), whose button only reads
//     (test/one-slip-says.test.ts walks every combination);
//   - no older screen of the page can speak here: show() works from a list (the start, the slip, own details, the end of
//     the visit, and the books of a paid invoice, with no way on from them). Every other name, from a call, Back,
//     Forward, a reload or a visit of the page before this one, lands on the slip as the engine has it now
//     (test/one-slip-screens.test.ts walks them all);
//   - that a payment was sent is kept before it is sent; nothing is sent a second time unless the visitor presses (and
//     then the engine pays once);
//   - nobody signs what the page could not read (noSign, termsOf): there is no button then;
//   - making a passkey is not signing, and says so.
import { SCENE_CSS, SCENE_JS, SCENE_NARROW_CSS } from "./scene.js";
import { SLIP_COPY, START_SAID, type SlipLang } from "./oneSlipCopy.js";

/** The rules as pure functions, so that a test can ask them without a page. */
export const SLIP_KIT_JS = String.raw`
const slipKit=(()=>{
  const nb='\u00a0',SIGN={EUR:'€',USD:'$',GBP:'£'};
  const parts=(cur,amount,nl)=>{const m=/^(\d+)(?:\.(\d{1,2}))?$/.exec(String(amount===undefined||amount===null?'':amount));if(!m)return null;
    const s=SIGN[cur],whole=m[1].replace(/\B(?=(\d{3})+(?!\d))/g,nl?'.':',');
    return {head:s?(nl?s+nb:s):String(cur||'')+nb,whole,point:nl?',':'.',cents:(m[2]||'').padEnd(2,'0')}};
  ${/** €1,850.00 in English, € 1.850,00 in Dutch. An amount that is not one is shown as it came. */""}
  const money=(cur,amount,nl)=>{const p=parts(cur,amount,nl);return p?p.head+p.whole+p.point+p.cents:String(amount===undefined||amount===null?'':amount)};
  const centsOf=(a)=>{const m=/^(\d+)\.(\d{2})$/.exec(String(a));return m?Number(m[1])*100+Number(m[2]):null};
  const centMore=(a)=>{const c=centsOf(a);if(c===null)return null;const n=c+1;return Math.floor(n/100)+'.'+String(n%100).padStart(2,'0')};
  const moved=(j)=>{const n=Number(j.transfers_after)-Number(j.transfers_before);return j.transfers_after===undefined||j.transfers_before===undefined||!isFinite(n)?null:n};
  ${/**
   * What the page may say after one cent more was sent. "refused" only on the engine's own "refused" with nothing moved;
   * "stop" when the change was accepted, which must never happen.
   */""}
  const cent=(status,j)=>{const o=status===200&&j?j.outcome:null;
    if(o==='refused')return moved(j)>0?'stop':'refused';
    if(o==='paid')return 'stop';
    return o==='paid_once'||o==='expired'||o==='not_signed'?o:'unknown'};
  ${/** And after the signed terms were sent. Everything that is not a clear answer is unknown, and the state is read. */""}
  const paid=(status,j)=>{const o=status===200&&j?j.outcome:null;return ['paid','paid_once','expired','not_signed','refused'].indexOf(o)>=0?o:o==='failed'?'failed':'unknown'};
  ${/** Why an invoice is held: the engine's own sentences (a "warn" does not hold a payment). [] when it is ready to pay. */""}
  const held=(j)=>{const i=j&&j.invoice;if(!i)return [];const f=Array.isArray(i.findings)?i.findings:[];
    if(i.payable===true&&i.status==='ready'){const c=j.cash;return c&&c.outcome==='hold'&&typeof c.why==='string'&&c.why?[c.why]:[]}
    if(i.status==='waiting_cfo'&&i.proposal&&i.proposal.status==='PENDING_APPROVAL')return []; // made ready before: it waits for the visitor's own signature
    const said=f.filter((x)=>x&&x.level!=='warn'&&typeof x.message==='string'&&x.message).map((x)=>x.message);
    return said.length?said:[typeof i.status_words==='string'&&i.status_words?i.status_words:String(i.status||'held')]};
  ${/** Whether this invoice's payment ran, or may be running, without the invoice being paid: its outcome is not known. */""}
  const begun=(i)=>!!(i&&i.status==='waiting_cfo'&&i.proposal&&['EXECUTING','FAILED','EXECUTED'].indexOf(i.proposal.status)>=0);
  const GIVEN_BACK=['ready','blocked','needs_review','needs_vendor','rejected'],NO_PAYOUT=['','FAILED','CANCELLED'];
  ${/**
   * What the page may say became of a payment: the only place that decides it. From the engine's answers alone: i, the
   * invoice as the engine lists it now (null: not read), and of the page's own payment its id, whether the agent made it
   * alone, and what the engine last settled for it (transfer_status: its payout at the bank). An error in there says that
   * a step failed, never whether money moved, so it is not looked at.
   *   is     'paid', 'nothing' (nothing was paid) or 'unknown'
   *   why    paid | unsigned, approved (nothing ran yet), failed (the payout, for good), over (given back, to pay again),
   *          stopped (held or refused), back (sent, then failed or returned: a person looks) | bank, open, unread
   *   head, line   the words for it (./oneSlipCopy.ts)
   */""}
  const say=(i,o)=>{
    const q=o||{},t=q.settled&&typeof q.settled==='object'?q.settled:{},p=i&&i.proposal||null,st=p?String(p.status||''):'',mine=!!p&&(!q.id||p.id===q.id);
    const alone=!!q.alone&&!(p&&p.signed_note),bank=mine&&t.transfer_status?String(t.transfer_status):'',none=NO_PAYOUT.indexOf(bank)>=0;
    const as=(is,why,line,head)=>({is,why,head:head||(is==='nothing'?'notYetHead':'unsureHead'),line:line||''}),at=i?i.status:t.invoice_status;
    if(at==='paid')return as('paid','paid','',alone?'aloneHead':'paidHead');
    if(!i)return as('unknown','unread','noAnswer');
    if(at==='waiting_cfo'){
      if(none&&st==='PENDING_APPROVAL')return as('nothing','unsigned','nothingPaid');
      if(none&&st==='APPROVED')return as('nothing','approved',alone?'nothingPaid':'notPaidYet');
      if(none&&bank&&(st==='FAILED'||st==='EXECUTED'))return as('nothing','failed','failedForGood');
      ${/* Expired or rejected before anybody signed it. One that was signed may have a payout at the bank all the same. */""}
      if(none&&!alone&&!(p&&p.signed_note)){if(st==='EXPIRED')return as('nothing','over','freed');if(st==='REJECTED')return as('nothing','stopped','nothingPaid')}
      return st==='FAILED'||st==='EXPIRED'?as('unknown','bank','bankOpen'):as('unknown','open','stillOpen')}
    ${/* The engine gives an invoice back only once nothing of its payment is under way. */""}
    if(GIVEN_BACK.indexOf(at)<0||st==='EXECUTING')return as('unknown','open','stillOpen');
    if(at==='needs_review'&&(st==='EXECUTED'||st==='FAILED'))return as('nothing','back','bankBack');
    if(st==='EXECUTED'||st==='FAILED'&&at!=='ready')return as('unknown','open','stillOpen');
    return at==='ready'?as('nothing','over','freed'):as('nothing','stopped','nothingPaid')};
  ${/** Whether the invoice has a payment that ran, may be running, or is approved: never offered as a new one, never called held. */""}
  const open=(i)=>{if(!i||!i.proposal)return false;const v=say(i);return v.is==='unknown'||['approved','failed','back'].indexOf(v.why)>=0};
  ${/** Whether the agent made this invoice's payment alone: within the limit, and nobody signed it. */""}
  const byAgent=(i)=>!!(i&&i.alone_limit&&i.alone_limit.within&&!(i.proposal&&i.proposal.signed_note));
  ${/** What an answer to the approval says: only a clear no is one. A lost or broken answer, or "already", is unknown. */""}
  const approval=(status,j)=>{const s=status===200&&j?String(j.status||''):'';
    if(s==='approved'||s==='expired')return s;
    return s==='refused'||s==='rejected'||(status>=400&&status<500&&[401,408,429].indexOf(status)<0)?'refused':'unknown'};
  ${/** Why no company could be started, from the start route's own sentence. */""}
  const why=(status,message,said)=>status===0?'noStart':message===said.limitNetwork?'limitNetwork':message===said.limitDay?'limitDay':message===said.paused?'paused':'';
  ${/** Which signatures the payment's record carries, as the note names them; null: no note is drawn. */""}
  const signatures=(n)=>{const s=n&&Array.isArray(n.signatures)?n.signatures:[];return s.indexOf('passkey')<0?null:s.indexOf('post_quantum')>=0?'passkey,pq':'passkey'};
  ${/** Whether a passkey is post-quantum by itself (ML-DSA: COSE -48, -49, -50): the engine binds no second key to one. */""}
  const own=(alg)=>alg===-48||alg===-49||alg===-50;
  return {parts,money,centsOf,centMore,moved,cent,paid,held,begun,say,open,byAgent,approval,why,signatures,own};
})();
`;

const SLIP_JS = String.raw`
${/* --- One slip (cloud/src/try/oneSlip.ts) --- */""}
__KIT__
{
const K=__WORDS__,SAID=__SAID__,EX=__EXAMPLE__,NL=__NL__,PILOT=__PILOT__;
KEEP.push('akey');
SCREENS.slip=SCREENS.own={heading:'',draw(){}};
const money=(cur,amt)=>slipKit.money(cur,amt,NL);
const calm=()=>{try{return matchMedia('(prefers-reduced-motion: reduce)').matches}catch(e){return false}};
const DAYS=NL?'nl-NL':'en-GB';
const day=(v)=>{const d=new Date(String(v||'').slice(0,10)+'T12:00:00Z');return isNaN(d)?String(v||''):d.toLocaleDateString(DAYS,{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})};
const clock=(v)=>{const d=new Date(String(v||''));return isNaN(d)?String(v||''):d.toLocaleTimeString(DAYS,{hour:'2-digit',minute:'2-digit'})};
const stampOf=(v)=>{const d=new Date(String(v||''));return isNaN(d)?'':d.toLocaleString(DAYS,{day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'})+' UTC'};
const via=()=>methodOf(K.method,navigator.userAgent||'');
const path=(p)=>'/v1/engine/'+p;
const pid=()=>encodeURIComponent(S.proposal.id);
${/* Every screen has a number; an answer that comes back after the visitor went on is dropped. */""}
let RUN=0;
const here=(n)=>n===RUN;
const go=(label,fn)=>{const b=el('button','sl-go',label);b.type='button';if(fn)b.addEventListener('click',fn);return b};
const link=(label,fn)=>{const b=el('button','sl-a',label);b.type='button';b.addEventListener('click',fn);return b};
const away=(label,href,solid)=>{const a=el('a',solid?'sl-go':'sl-a',label);a.href=href;return a};
${/* A button that waits is off, and a browser drops the focus from it: it comes back with the button, unless it was moved. */""}
const HELD=new WeakSet();
const wait=(b,label)=>{if(document.activeElement===b)HELD.add(b);b.disabled=true;b.classList.add('sl-wait');b.replaceChildren(el('span','sl-ring'),el('span','',label));say(label)};
const rest=(b,label)=>{b.disabled=false;b.classList.remove('sl-wait');b.replaceChildren(label);if(HELD.delete(b)&&b.isConnected&&(!document.activeElement||document.activeElement===document.body))b.focus({preventScroll:true})};
const amber=()=>el('span','sl-test',K.testMoney);

${/* The frame: the quiet row, the heading, one line, the paper, one button with what it answered, the links. On a phone in
   that order; from 900 px the paper stands beside the words and stays where it is. */""}
const F={root:null};
const ROW=['read','sign','cent','paid'];
function frame(row){
  const root=el('div','slip'),lang=el('a','sl-lang',NL?'English':'Nederlands');
  lang.href=location.pathname+(NL?'':'?lang=nl');lang.lang=NL?'en':'nl';lang.hreflang=lang.lang;
  F.root=root;F.row=el('ol','sl-row');F.row.setAttribute('aria-label',K.rowLabel);F.h=el('h1','sl-h');F.h.tabIndex=-1;F.line=el('div','sl-line');F.paper=el('div','sl-on');F.act=el('div','sl-act');F.said=el('div','sl-said');F.second=el('div','sl-second');F.links=el('div','sl-links');
  root.append(lang,F.row,F.h,F.line,F.paper,el('div','sl-do',[F.act,F.said]),F.second,F.links);
  $('#main').lang=NL?'nl':'en';$('#main').replaceChildren(root);
}
function at(stage,row,heading,line){
  if(!F.root||!F.root.isConnected)frame();
  F.root.dataset.at=stage;F.row.hidden=!row;
  F.row.replaceChildren(...(row?ROW.map((k)=>{const li=el('li','',K.row[k]);if(k===row)li.setAttribute('aria-current','step');return li}):[]));
  F.h.replaceChildren(heading);F.line.replaceChildren(...[].concat(line||[]).filter(Boolean).map((x)=>typeof x==='string'?el('p','',x):x));
  F.act.replaceChildren();F.said.replaceChildren();F.second.replaceChildren();F.links.replaceChildren();
  window.scrollTo(0,0);F.h.focus({preventScroll:true});
}
${/* Said aloud through the page's own live line: this box is not drawn while it is empty, and a box that only just appears is often not read. */""}
const tell=(text)=>{F.said.replaceChildren(...(text?[el('p','',text)]:[]));if(text)say(text)};
${/** The way out where the bank or the engine keeps saying no. */""}
const leave=()=>link(K.restart,()=>{forget();show('start')});
const enter=(name,how)=>{RUN++;pollStop();askCloseAll();revokeAll();S.screen=name;save();remember(name,null,how||(history.state&&history.state.screen===name?'replace':undefined));return RUN};
const mark=(o)=>{S.slip=Object.assign({},S.slip,o);save()};
${/* A changed cent was accepted: no button forgets that but the one on that screen. */""}
const halted=()=>!!(S.slip&&S.slip.at==='stop');
${/* The payment this page holds is not the one on the slip: it is dropped, and the slip is drawn from the engine's own invoice. */""}
const astray=(how)=>{S.proposal=null;S.cred=null;S.settled=null;T=null;save();resume(how||'replace')};

${/* What became of this page's payment (slipKit.say): from the answer just given, where it says the invoice is paid, else
   from the invoice as the engine has it now. With no invoice read nothing kept from before is used. */""}
const saidOf=(inv)=>slipKit.say(inv,S.proposal?Object.assign({id:S.proposal.id,alone:!!S.proposal.alone},inv?{settled:S.settled}:{}):{});
async function became(answer){
  const v=slipKit.say(null,{alone:!!S.proposal.alone,settled:answer});if(v.is==='paid')return {v,inv:null};
  const inv=await invoiceNow(S.proposal.invoice);return {v:saidOf(inv),inv};
}
const toSend=(v)=>v.why==='approved'||v.why==='unsigned';

${/* --- The paper --- */""}
let PAPER=null;
function amountNode(cur,amt,o){
  const p=slipKit.parts(cur,amt,NL),q=o||{};if(!p)return [String(amt||'')];
  const last=p.cents[1],digit=q.from!==undefined&&q.from!==last?el('span','sl-dg',[el('span','n',last),(()=>{const old=el('span','o',q.from);old.setAttribute('aria-hidden','true');return old})()]):last;
  return [p.head+p.whole+p.point,el('span','sl-cents',[p.cents[0],digit])];
}
function newPaper(v){
  const P={};P.who=el('p','sl-who',v.vendor||'');P.no=el('p','sl-no',v.no||'');P.amt=el('p','sl-amt',v.total?amountNode(v.cur,v.total):'');P.rows=el('dl','sl-rows');P.more=el('div','sl-more');P.seal=el('div','sl-seal');P.seal.setAttribute('role','img');
  P.node=el('section','sl-paper',[el('div','sl-top',[el('div','',[P.who,P.no]),amber()]),P.amt,P.rows,el('div','sl-foot',[P.more,P.seal])]);
  P.print=null;P.v=v;P.shown=v.total||'';F.paper.replaceChildren(P.node);PAPER=P;
  sealAs({state:'waiting',sha:EX.sha});rows(v.due?[[K.rows.due,day(v.due)]]:[]);
  return P;
}
function rows(list){PAPER.rows.replaceChildren(...list.map(([k,v,cls])=>el('div',cls||'',[el('dt','',k),v instanceof Node?v:el('dd','',v)])))}
function amount(cur,amt,bad){const P=PAPER,was=String(P.shown||'');P.amt.classList.toggle('bad',!!bad);
  P.amt.replaceChildren(...amountNode(cur,amt,was&&was!==amt&&was.slice(0,-1)===String(amt).slice(0,-1)?{from:was.slice(-1)}:{}));P.shown=amt;
  const d=P.amt.querySelector('.sl-dg'),x=d&&d.querySelector('.n');if(x){if(calm())d.replaceWith(x.textContent);else x.addEventListener('animationend',()=>d.replaceWith(x.textContent))}}
${/* The seal as the server's answers have it: plain rings until the engine said "approved", split when it said "refused". */""}
function sealAs(o,print){
  const P=PAPER,t=S.slip&&S.slip.text||{};P.seal.setAttribute('aria-label',o.state==='refused'?K.sealRefused:o.state==='signed'?K.sealSigned:K.sealWaiting);P.seal.dataset.state=o.state;P.seal.dataset.sha=o.sha||'';P.seal.dataset.asked=o.asked||'';
  const d=Object.assign({signatures:S.pq?'passkey,pq':'passkey',text:t.a||'',askedText:t.b||''},o);
  try{if(!P.drawn)P.drawn=PurserSeal.seal(P.seal,d);else if(print)P.drawn.print(d);else P.drawn.set(d)}catch(e){P.drawn=null}
}
const press=()=>{if(calm())return;PAPER.node.classList.remove('press');void PAPER.node.offsetWidth;PAPER.node.classList.add('press')};
const paperFor=(v)=>{if(!PAPER||!PAPER.node.isConnected)newPaper(v);return PAPER};
const viewOf=(i)=>({vendor:String(i.vendor||''),no:String(i.invoice_no||''),due:i.due_date||'',cur:String(i.currency||'EUR'),total:String(i.total||'')});

${/* --- 1. Start --- */""}
const SCENE=(()=>{
  const C=K,CFG={example:EX},main=$('#main'),icon0=(name)=>{const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('class','ic');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');for(const [k,v] of [['fill','none'],['stroke','currentColor'],['stroke-width','2'],['stroke-linecap','round'],['stroke-linejoin','round']])s.setAttribute(k,v);const p=document.createElementNS('http://www.w3.org/2000/svg','path');p.setAttribute('d','m5 12 5 5L20 7');s.append(p);return s};
  const icon=icon0;
  __SCENE__
  ${/* Pressed: the example is over. Its steps go out and its seal empties; what follows is the visitor's own payment. */""}
  return {scene,runScene,empty(){sceneRun++;for(const li of main.querySelectorAll('.scene li.on'))li.className='';if(sceneSeal)try{sceneSeal.set({state:'waiting'})}catch(e){}}};
})();
let starting=false;
function drawStart(how){
  enter('start',how);frame();PAPER=null;
  at('start',null,K.startHead,K.startLine);
  const main=go(K.startGo,()=>begin('clean',main));
  F.paper.replaceChildren(SCENE.scene());
  const fine=el('p','sl-fine',[amber(),'. '+K.startFine]);
  if(!hasPasskeys()){tell(K.noPasskeys);F.act.replaceChildren(away(K.runs,RUNS,true));F.links.replaceChildren(copyLink(),el('p','sl-fine',amber()))}
  else{F.act.replaceChildren(main);F.links.replaceChildren(link(K.startOwn,()=>begin('own',main)),fine)}
  SCENE.runScene();return true;
}
function copyLink(){const b=link(K.copyLink,async()=>{let done=false;try{await navigator.clipboard.writeText(location.href);done=true}catch(e){}b.replaceChildren(done?K.copied:location.href)});return b}
${/* The company starts on a press only. One that already runs in this tab is used again; the sample is found in it, and
   where it was paid already a new company is made, because an invoice is never paid twice. */""}
async function begin(what,b){
  if(starting)return;if(halted()){resume();return}starting=true;const n=RUN;tell('');wait(b,K.starting);F.root.classList.add('sl-going');SCENE.empty();
  for(const x of F.links.querySelectorAll('button'))x.disabled=true;
  let r={ok:true},known=null;
  if(S.session&&what==='clean'){const q=await api('GET',path('invoices'));if(!here(n)){starting=false;return}if(halted()){starting=false;resume();return}
    known=q.status===200&&Array.isArray(q.json.items)?q.json.items.find((x)=>x&&x.invoice_no===EX.no&&x.vendor===EX.payee)||null:null;
    ${/* Paid, and a changed cent is still unanswered: the slip stays, for that answer. */""}
    if(known&&known.status==='paid'&&!(S.slip&&S.slip.centOut)){forget();known=null}}
  if(!S.session)r=await startCompany();
  starting=false;if(!here(n))return;
  if(r.ok){
    if(what==='own')show('own');
    else if(known&&S.slip&&S.slip.inv&&S.slip.inv.id===known.id)resume();
    else read({kind:'clean'});
    return}
  F.root.classList.remove('sl-going');for(const x of F.links.querySelectorAll('button'))x.disabled=false;
  const said=r.json&&typeof r.json.message==='string'?r.json.message:'',key=slipKit.why(r.status,said,SAID);
  rest(b,K.startGo);tell(key?K[key]:said||K.noStart);
  if(r.status===429||r.status===503){F.act.replaceChildren(away(K.runs,RUNS,true));F.links.replaceChildren(away(K.own,PILOT))}
}

${/* --- 2. Read --- */""}
let READ0=0;
${/* Two lines that tick in the same moment are shown apart; a tap or a key shows the rest at once. */""}
const beat=(ms)=>new Promise((ok)=>{if(calm()||beat.skip){ok();return}const end=()=>{clearTimeout(id);removeEventListener('pointerdown',end);removeEventListener('keydown',end);ok()};const cut=()=>{beat.skip=true;end()};const id=setTimeout(end,ms);addEventListener('pointerdown',cut,{once:true});addEventListener('keydown',cut,{once:true})});
function ticks(){const ol=el('ol','sl-ticks'),li=[K.row.read,K.checked,K.ready].map((w)=>{const x=el('li','',[el('span','sl-ck',icon('check',14)),el('span','',w)]);ol.append(x);return x});
  return {node:ol,on(i,w){li[i].className='on';if(w)li[i].lastChild.replaceChildren(w)}}}
async function read(src,how){
  if(halted()){resume(how);return}
  const n=enter('slip',how);
  S.proposal=null;S.settled=null;S.cred=null;S.awx=null;S.proof=null;S.cost=null;S.slip={at:'read',src};save();READ0=performance.now();beat.skip=false;
  frame();PAPER=null;at('read','read',K.readHead);
  const T=ticks();F.line.replaceChildren(T.node);
  const b=src.body,guess=src.kind==='clean'?{vendor:EX.payee,no:EX.no,due:EX.dueIso,cur:'EUR',total:EX.total}:b?{vendor:String(b.payee_name||src.name||''),no:b.invoice_no,due:b.due_date,cur:b.currency||'EUR',total:b.amount}:{};
  newPaper(guess);PAPER.node.classList.add('sl-new','sl-reading');
  const slow=setTimeout(()=>{if(here(n))tell(K.slow)},30000);
  const r=await (b?api('POST',path('compose'),b):api('POST',path('samples/')+encodeURIComponent(src.kind)));
  clearTimeout(slow);if(!here(n))return;tell('');
  let inv=r.json&&r.json.invoice&&typeof r.json.invoice==='object'?r.json.invoice:null;
  if(r.status===400&&b){show('own',{body:b,name:src.name,said:words(r.json,K.readFailed),field:r.json.field});return}
  ${/* No answer: it may have been filed all the same. The invoices are read before anything is sent again. */""}
  if(!inv&&r.status===0&&guess.no){const q=await api('GET',path('invoices'));if(!here(n))return;
    ${/* The number alone is not enough: two suppliers may use the same one, and a small invoice is paid without a signature. */""}
    inv=q.status===200&&Array.isArray(q.json.items)?q.json.items.find((x)=>x&&x.invoice_no===guess.no&&x.vendor===guess.vendor&&x.total===guess.total)||null:null}
  if(!inv){PAPER.node.classList.remove('sl-reading');tell(r.status===0?K.noAnswer:K.readFailed);F.act.replaceChildren(go(K.again,()=>read(src,'replace')));return}
  await took(n,T,r.json.invoice?r.json:{invoice:inv},src);
}
async function took(n,T,j,src){
  const inv=j.invoice,v=viewOf(inv);
  PAPER.v=v;PAPER.who.replaceChildren(v.vendor);PAPER.no.replaceChildren(v.no);PAPER.amt.replaceChildren(...(v.total?amountNode(v.cur,v.total):[]));PAPER.shown=v.total;rows(v.due?[[K.rows.due,day(v.due)]]:[]);PAPER.node.classList.remove('sl-reading');PAPER.node.classList.add('sl-read');
  mark({inv:{id:inv.id,vendor:v.vendor,no:v.no,due:v.due,cur:v.cur,total:v.total},alone:!!(inv.alone_limit&&inv.alone_limit.within),limit:inv.alone_limit||null,by:String(inv.read_by||''),cash:j.cash||null});
  ${/* This exact file came in before and is paid: it is not paid again. The small one that paid itself shows its receipt. */""}
  if(inv.status==='paid'){if(src.kind==='within'){await already(n,inv);return}held([],inv);return}
  if(slipKit.open(inv)){keepProposal(inv.proposal,inv,slipKit.byAgent(inv));unsure();return}
  T.on(0,/^claude/i.test(String(inv.read_by||''))?K.readByClaude:K.readByCode);
  const why=slipKit.held(j),next=why.length?null:propose(n,inv);
  const checks=Array.isArray(inv.checks_passed)?inv.checks_passed.length:0;
  await beat(180);if(!here(n))return;
  if(why.length){await beat(180);if(here(n))held(why,inv);return}
  T.on(1,checks>1?fill(K.checksPassed,{n:checks}):checks===1?K.checkPassed:K.checked);
  const p=await next;if(!here(n))return;
  if((p.ok||p.alone)&&READ0)mark({ms:Math.round(performance.now()-READ0)});
  READ0=0;
  await beat(180);if(!here(n))return;
  if(p.ok||p.alone)T.on(2,p.alone?K.readySelf:K.ready);
  await beat(p.alone?700:420);if(!here(n))return;
  land(p,inv);
}
${/* The payment made ready by the engine (POST .../pay), or as it stands already: { ok, proposal } to sign, { alone } paid
   by the agent within the limit, { paid } before, { why } the engine's reason (nothing ran), { unsure } it ran or may be
   running and the invoice is not paid, { lost } no answer and nothing begun. n: the screen that asked. Once the visitor
   went on from it, nothing is kept: a late answer never puts its payment behind another slip. */""}
async function propose(n,inv){
  const r=await api('POST',path('invoices/')+encodeURIComponent(inv.id)+'/pay');if(!here(n))return null;
  let p=r.status===200&&r.json.proposal&&typeof r.json.proposal.id==='string'?r.json.proposal:null;
  if(p&&r.json.alone){
    keepProposal(p,inv,true);S.settled=r.json.settled&&typeof r.json.settled==='object'?r.json.settled:null;S.awx=r.json.airwallex_payout&&typeof r.json.airwallex_payout==='object'?r.json.airwallex_payout:null;save();
    ${/* That it ran, with or without an error, is not that it is paid: the invoice says. */""}
    const {v}=await became(S.settled);return v.is==='paid'?{alone:r.json.alone,said:v}:{unsure:true}}
  if(!p){const cur=await invoiceNow(inv.id);if(!here(n))return null;
    if(cur&&cur.status==='paid')return {paid:cur};
    if(cur&&cur.proposal&&cur.proposal.status==='PENDING_APPROVAL')p=cur.proposal;
    else if(slipKit.open(cur)){keepProposal(cur.proposal,cur,slipKit.byAgent(cur));return {unsure:true}}
    else if(r.status===0||r.status>=500||!cur)return {lost:true};
    else return {why:[words(r.json,cur.status_words||K.heldHead)],inv:cur}}
  keepProposal(p,inv,false);return {ok:true,proposal:p};
}
function keepProposal(p,inv,alone){const o=S.proposal,same=!!o&&o.id===p.id&&o.challenge===p.challenge&&o.terms_sha256===p.terms_sha256&&o.invoice===inv.id;
  S.proposal={id:p.id,challenge:p.challenge,terms_sha256:p.terms_sha256,invoice:inv.id,alone,facts:p.facts,kind:p.kind};
  ${/* The same payment again keeps its signature and what is known of it. */""}
  if(!same){S.cred=null;S.settled=null;S.awx=null;S.proof=null;T=null}save()}
function land(p,inv){
  if(p.alone){mark({alone:true});paid(p.said);return}
  if(p.paid){already(RUN,p.paid);return}
  if(p.ok){sign();return}
  if(p.unsure){unsure();return}
  if(p.lost){tell(K.noAnswer);F.act.replaceChildren(go(K.again,()=>again(inv)));return}
  held(p.why||[],p.inv||inv);
}
async function again(inv){const n=enter('slip','replace'),b=F.act.querySelector('.sl-go');if(b)wait(b,K.moment);const p=await propose(n,inv);if(here(n))land(p,inv)}
${/* Paid before this screen knew: the receipt, from the engine's own record. */""}
async function already(n,inv,how){
  if(inv.proposal&&!(S.proposal&&S.proposal.id===inv.proposal.id))keepProposal(inv.proposal,inv,slipKit.byAgent(inv));
  if(!S.proposal){held([],inv);return}
  if(inv.proposal&&inv.proposal.signed_note)S.proposal.alone=false;
  if(!S.settled)S.settled={};mark({alone:!!S.proposal.alone});if(!S.proposal.alone&&!T)await termsNow(n);if(here(n))paid(saidOf(inv),how);
}

${/* Held: the page stops here, in the engine's own words. The seal stays empty. "Nothing was paid" stands there only where
   slipKit.say has it so; an invoice that was paid before is only said not to be paid again. */""}
function held(why,inv){
  const v=slipKit.say(inv),none=why.length&&v.is==='nothing'&&v.why!=='back';
  enter('slip','replace');mark({at:'held',why});if(inv)paperFor(viewOf(inv));
  at('held','read',K.heldHead,[...(why.length?why.map((w)=>{const s=w[0].toUpperCase()+w.slice(1);if(!NL)return el('p','sl-why',s);const p=el('p','sl-why',[el('span','',s),' '+K.heldLang]);p.firstChild.lang='en';return p}):[el('p','sl-why',K.sameFile)]),...(none?[el('p','sl-calm',K.nothingPaid)]:[])]);
  ${/* The sample itself stands here (paid, or held): in this company it would only come back to this screen. */""}
  const sample=inv&&inv.invoice_no===EX.no;
  const b=go(K.paySample,()=>{if(sample)forget();S.slip=null;drawn(b)});F.act.replaceChildren(b);
  F.links.replaceChildren(link(K.startOwn,()=>show('own')));
  say(K.heldHead+' '+(why.length?why[0]+(none?' '+K.nothingPaid:''):K.sameFile));
}
${/* "Pay the sample invoice" from any screen: the start's own press, with this button. */""}
async function drawn(b){starting=false;await begin('clean',b)}

${/* --- 3. Sign --- */""}
let T=null,ENG=null;
const row4=(iban)=>iban.replace(/\s/g,'').replace(/(.{4})/g,'$1 ').trim();
${/* The exact terms, only when they are readable and are the ones this payment's challenge is for (termsOf); else null. */""}
async function termsNow(n){const r=await api('GET',path('proposals/')+pid()+'/terms');if(here(n))T=termsOf(r,S.proposal.terms_sha256)}
const onFile=()=>suppliersOnFile().then((l)=>{const x=l.find((y)=>y&&typeof y.iban==='string'&&y.name===T.beneficiary_name&&y.iban.replace(/\s/g,'').slice(-4)===T.iban_last4);return x?x.iban:null});
${/* What the button signs, said with it to who cannot see the slip: the payment from its terms, the whole account number once
   it is the one on file, and that it is test money (cloud/src/everyone.ts sayTerms). Hidden: the slip shows the same. */""}
function signSays(b){const p=el('p','');p.id='sl-says';p.hidden=true;b.setAttribute('aria-describedby',p.id);
  const put=(iban)=>{p.textContent=sayTerms(Object.assign({test_money:true},T),NL?'nl':'en',{file:[iban?{state:'match',account:iban}:null]}).map((x)=>x.say).join(' ')};
  put(null);onFile().then((iban)=>{if(iban&&p.isConnected)put(iban)});return p}
function slipRows(){
  const s=S.slip,cv=T.conversion&&typeof T.conversion==='object'?T.conversion:null,R=K.rows,acc=el('dd','sl-iban','… '+String(T.iban_last4||''));
  ${/* The whole account number stands here once it is the one on file for this name, with the signed last four digits. */""}
  onFile().then((iban)=>{if(iban&&acc.isConnected)acc.replaceChildren(row4(iban))});
  const conv=cv&&cv.sell_amount&&cv.buy_amount?fill(K.converts,{sell:money(cv.sell_currency,cv.sell_amount),buy:money(cv.buy_currency,cv.buy_amount)}):'';
  const no=String(T.invoice_no||'').split(' · ')[0];
  ${/* What leaves the account stands on the slip on every screen size: the fee and the conversion are signed too.
     Who is paid and for which invoice stand at the head of the slip, from the signed terms and not from the invoice. */""}
  PAPER.who.replaceChildren(String(T.beneficiary_name));PAPER.no.replaceChildren(no);
  rows([...(T.iban_last4?[[R.account,acc]]:[]),...(T.due_date?[[R.due,day(T.due_date)]]:s.inv&&s.inv.due?[[R.dueInvoice,day(s.inv.due)]]:[]),...(T.fee_max?[[R.fee,money(T.currency,T.fee_max)]]:[]),...(conv?[[R.converts,conv]]:[])]);
  const M=K.more,d=el('dl',''),add=(k,v,cls)=>{if(v)d.append(el('div',cls||'',[el('dt','',k),el('dd','',String(v))]))};
  add(M.bic,T.bic);add(M.method,T.method);add(M.reference,T.reference);if(cv){add(M.rate,rateLine(cv));add(M.quote,cv.quote_id)}add(M.expires,T.expires_at?clock(T.expires_at):'');add(M.sha,S.proposal.terms_sha256,'sl-sha');
  ${/* And all of it as it is signed, field by field: nothing under the signature that this page does not show. */""}
  const pre=el('pre','terms mono',JSON.stringify(T,null,2));pre.lang='en';pre.tabIndex=0;
  PAPER.more.replaceChildren(el('details','',[el('summary','',K.details),d,el('details','sl-exact',[el('summary','',K.exact),pre])]));
  const t=(a)=>[T.beneficiary_name,money(T.currency,a),no,K.testMoney].join('  ').toUpperCase();
  mark({text:{a:t(T.amount),b:t(slipKit.centMore(T.amount)||T.amount)}});
}
async function sign(how){
  const n=enter('slip',how||'replace');mark({at:'sign',cent:null,asked:null});
  const [,st]=await Promise.all([termsNow(n),api('GET',path('').slice(0,-1))]);if(!here(n))return;
  ENG=st.status===200?st.json:{passkey:null};
  if(!PAPER||!PAPER.node.isConnected){frame();newPaper(S.slip.inv||{})}
  PAPER.node.classList.remove('sl-new','sl-read');
  at('sign','sign',K.signHead);
  if(T){amount(T.currency,T.amount);slipRows()}
  sealAs({state:'waiting',sha:S.proposal.terms_sha256});
  stage();
}
function stage(){
  const b=go('');F.links.replaceChildren(link(K.dont,()=>show('start')),savedFold());
  ${/* Nobody signs what this page does not show: no amount or payee in the engine's words, or no terms, means no button. */""}
  const unseen=noSign({kind:S.proposal.kind,facts:S.proposal.facts},NL?'nl':'en');
  if(unseen){F.line.replaceChildren(el('p','',unseen));F.act.replaceChildren();return}
  if(!T){F.line.replaceChildren(el('p','',K.noTerms));F.act.replaceChildren(go(K.again,()=>sign()));return}
  if(!hasPasskeys()){F.line.replaceChildren(el('p','',K.noPasskeys));F.act.replaceChildren();F.links.replaceChildren(copyLink());return}
  F.act.replaceChildren(b);
  if(!ENG||!ENG.passkey){F.line.replaceChildren(el('p','',K.twoTouches));b.textContent=K.make;b.onclick=()=>make(b)}
  else{F.line.replaceChildren(el('p','',K.keyReady));b.textContent=fill(K.sign,{money:money(T.currency,T.amount),method:via()});F.act.append(signSays(b));
    ${/* What the button names is what it signs: the payment and the terms this screen was drawn from. */""}
    const q={id:S.proposal.id,challenge:S.proposal.challenge,sha:S.proposal.terms_sha256,terms:T};b.onclick=()=>approve(b,q)}
}
const savedFold=()=>el('details','sl-saved',[el('summary','',K.saved),el('p','',K.savedLine)]);
const why=(e,made)=>e&&e.name==='PasskeyTimeout'?K.tooLong:e&&/^(NotSupportedError|SecurityError)$/.test(e.name||'')?K.noPasskeys:cancelled(e)?K.notSigned:made?K.makeFailed:K.notSigned;
${/* One touch makes the key. It signs nothing. */""}
async function make(b){
  const n=RUN;tell('');wait(b,K.making);let id=null,err=null;
  try{id=await makeDemoPasskey()}catch(e){err=e}
  if(!here(n))return;
  if(!id){tell(err?why(err,true):K.makeFailed);rest(b,K.make);return}
  ENG=Object.assign({},ENG,{passkey:{credential_id:id}});stage();say(K.keyReady);const g=F.act.querySelector('.sl-go');if(g)g.focus({preventScroll:true});
}
${/* The other signs these exact terms. The prompt opens on the press itself. */""}
async function approve(b,q){
  const p=S.proposal;if(!p||T!==q.terms||p.id!==q.id||p.challenge!==q.challenge||p.terms_sha256!==q.sha){astray();return}
  const n=RUN,label=b.textContent;tell('');wait(b,fill(K.waiting,{method:via()}));F.links.hidden=true;let cred;
  ${/* Which keys sign is the engine's to say: a list without one is read again, so a key added since signs too. */""}
  if(PQ_WRAPS&&!(PQ_WRAPS.legs||[]).length)PQ_WRAPS=null;
  try{cred=await withTimeout((signal)=>signTerms(q.challenge,ENG.passkey.credential_id,signal))}
  catch(e){if(here(n)){F.links.hidden=false;tell(why(e));rest(b,label)}return}
  if(!here(n))return;
  ${/* Kept before it is sent: who leaves before the answer goes on from this signature, once the engine says it is approved. */""}
  S.cred=cred;save();
  const r=await api('POST',path('proposals/')+encodeURIComponent(q.id)+'/approve',withPq({terms_sha256:q.sha,credential:cred}));
  if(!here(n))return;F.links.hidden=false;
  await answered(n,b,label,r);
}
${/* What came of the approval. Only a clear no drops the signature; after any other answer the engine's state is read. */""}
async function answered(n,b,label,r){
  const j=r.json||{},no=async()=>{const {v}=await became();if(!here(n))return;if(v.is!=='nothing'){unsure();return}S.cred=null;save();F.act.replaceChildren(b);tell(K.signFailed);rest(b,label)};
  let is=slipKit.approval(r.status,j);
  if(is==='unknown'){
    const q=await api('GET',path('proposals/')+pid());if(!here(n))return;const st=q.status===200?String((q.json.proposal||q.json).status||''):'';
    if(!st){tell(K.signUnknown);const g=go(K.checkAgain,()=>{wait(g,K.checking);answered(n,b,label,{status:0,json:{}})});F.act.replaceChildren(g);return}
    if(st==='PENDING_APPROVAL'&&r.status!==200){F.act.replaceChildren(b);tell(K.signLost);rest(b,label);return}
    if(['EXECUTING','FAILED','EXECUTED'].indexOf(st)>=0){unsure();return}
    is=st==='APPROVED'?'approved':st==='EXPIRED'?'expired':'refused';
  }
  if(is==='expired'){await ranOut(n);return}
  if(is==='refused'){await no();return}
  mark({signed:true});
  if(j.settled&&j.held!==true){S.settled=j.settled;save();const {v}=await became(j.settled);if(!here(n))return;if(v.is==='paid')paid(v);else unsure();return}
  cent(true);
}
${/* The engine says the time is over. That is no word on a try before it whose payout may be at the bank: the invoice says. */""}
async function ranOut(n){const {v}=await became();if(!here(n))return;if(v.is==='paid')paid(v);else if(toSend(v)||v.why==='over')expired();else unsure()}
function expired(){enter('slip','replace');S.cred=null;mark({at:'expired'});at('expired','sign',K.expired);if(T&&PAPER&&PAPER.node.isConnected)amount(T.currency,T.amount);sealAs({state:'waiting',sha:EX.sha});const inv={id:S.slip.inv.id};F.act.replaceChildren(go(K.makeAgain,()=>again(inv)));F.links.replaceChildren(link(K.startOwn,()=>show('own')))}

${/* --- 4. One cent, then the signed amount --- */""}
function cent(fresh){
  enter('slip','replace');mark({at:'cent'});at('cent','cent',K.centHead,K.centLine);
  amount(T.currency,T.amount);sealAs({state:'signed',sha:S.proposal.terms_sha256,asked:undefined},!!fresh);if(fresh)press();
  const b=go(K.centGo,()=>tryCent(b));F.act.replaceChildren(b);
  F.links.replaceChildren(link(fill(K.skip,{money:money(T.currency,T.amount)}),()=>{const p=go(K.pay,()=>pay(p));F.act.replaceChildren(p);F.links.replaceChildren();pay(p)}));
  say(K.centHead);
}
const VALUES=()=>{const v={};for(const k of ['amount','currency','beneficiary_name','iban_last4','bic','invoice_no'])v[k]=T[k];return v};
async function tryCent(b){
  const n=RUN,more=slipKit.centMore(T.amount);if(!more)return;
  tell('');F.links.hidden=true;amount(T.currency,more);wait(b,fill(K.sending,{money:money(T.currency,more)}));
  const body=payBody(T,Object.assign(VALUES(),{amount:more}),S.cred);mark({centOut:true}); // kept until it is answered: a reload asks what came of it
  const id=S.proposal.id,r=await payCall(id,body),o=slipKit.cent(r.status,r.json);
  ${/* What came of the cent is kept whoever waits for it: after Back, only the drawing is left out. An accepted one stops
     the slip also then, where it stands on the screen again. */""}
  if(o!=='unknown'&&S.proposal&&S.proposal.id===id&&S.slip){
    mark({centOut:false});
    if(o==='refused')mark(Object.assign({cent:'refused',asked:String(r.json.sent_sha256||''),more},!here(n)&&S.slip.at==='cent'?{at:'refused'}:{}));
    if(o==='stop'){mark({at:'stop'});if(!here(n)&&S.screen==='slip'){stop();return}}
  }
  if(!here(n))return;F.links.hidden=false;
  if(o==='refused'){
    ${/* The cent was refused; whether the payment itself was made before it is another question. */""}
    const {v}=await became();if(!here(n))return;if(v.is==='paid')paid(v);else if(toSend(v))refused(true);else unsure();return}
  if(o==='stop'){stop();return}
  if(o==='expired'){await ranOut(n);return}
  if(o==='not_signed'){S.cred=null;save();sign();return}
  if(o==='paid_once'){const {v}=await became();if(!here(n))return;if(v.is==='paid')paid(v);else unsure();return}
  ${/* The answer was lost: not called refused, and not called accepted either, whatever the payment's own state is by now (it
     may have been paid from another tab). Where the payment still waits, the cent is offered again. */""}
  amount(T.currency,T.amount);tell(K.centUnknown);
  const inv=await invoiceNow(S.proposal.invoice);if(!here(n))return;
  if(inv){const v=saidOf(inv);mark({centOut:false});if(!toSend(v)){mark({cent:'unknown'});if(v.is==='paid')await already(n,inv);else unsure();return}}
  tell(inv?K.centAgain:K.noAnswer);rest(b,K.centGo);
}
function stop(){enter('slip','replace');mark({at:'stop'});at('stop','cent',K.stop);F.links.replaceChildren(leave())}
function refused(fresh){
  enter('slip','replace');mark({at:'refused'});const s=S.slip;
  at('refused','cent',K.refusedHead,fill(K.refusedLine,{signed:money(T.currency,T.amount),asked:money(T.currency,s.more)}));
  F.h.classList.add('bad');amount(T.currency,s.more,true);sealAs({state:'refused',sha:S.proposal.terms_sha256,asked:s.asked},!!fresh);
  const b=go(K.pay,()=>pay(b));F.act.replaceChildren(b);say(K.refusedHead);
}
async function pay(b){
  ${/* Kept before it is sent: a reload from here on asks what came of it, and never says refused or not paid by itself. */""}
  const n=RUN;S.settled=null;mark({at:'paying',centOut:false});tell('');wait(b,K.paying);amount(T.currency,T.amount);sealAs({state:'signed',sha:S.proposal.terms_sha256,asked:undefined});title(K.payHead);if(!S.slip.asked)F.line.replaceChildren();
  const r=await payCall(S.proposal.id,payBody(T,T,S.cred));if(!here(n))return;
  const o=slipKit.paid(r.status,r.json);
  if(o!=='unknown'&&r.json.settled&&typeof r.json.settled==='object'){S.settled=r.json.settled;save()}
  if(o==='paid'||o==='paid_once'){if(r.json.proof)S.proof=r.json.proof;S.awx=r.json.airwallex_payout&&typeof r.json.airwallex_payout==='object'?r.json.airwallex_payout:null;mark({once:o==='paid'&&slipKit.moved(r.json)===1});
    ${/* The payment ran. Whether the bank finished it, so that it is paid, the invoice says. */""}
    const {v}=await became(S.settled);if(!here(n))return;if(v.is==='paid')paid(v);else unsure();return}
  if(o==='expired'){await ranOut(n);return}
  if(o==='not_signed'){S.cred=null;save();sign();return}
  if(o==='refused'){
    ${/* Refused before anything ran, or refused because an earlier try is still under way: the payment's own state says which. */""}
    const {v,inv}=await became();if(!here(n))return;
    if(toSend(v)&&inv.proposal.id===S.proposal.id){mark({at:S.slip.asked?'refused':'cent'});title(K.notYetHead);tell(K.signFailed);rest(b,K.pay);F.links.replaceChildren(leave());return}}
  unsure();
}
${/* Under the payment's own state, where the answer to the extra cent was lost. */""}
const centLost=()=>S.slip&&S.slip.cent==='unknown'?K.centLost:null;
const title=(w)=>{F.h.classList.remove('bad');F.h.replaceChildren(w)};
${/* The payment ran, or may be running, and no answer said what came of it. This screen only reads the engine's state, also
   after a reload; it never says refused or not paid by itself. Nothing is sent again unless the visitor presses, and the
   engine pays a payment once. */""}
async function unsure(how){
  const n=enter('slip',how||'replace'),alone=!!S.proposal.alone;mark({at:'paying'});
  if(!PAPER||!PAPER.node.isConnected){frame();newPaper(S.slip.inv||{})}
  PAPER.node.classList.remove('sl-reading','sl-new','sl-read');
  at('paying',alone?'read':'cent',K.unsureHead,centLost());say(K.unsureHead);
  if(!alone&&T){amount(T.currency,T.amount);if(S.cred)sealAs({state:'signed',sha:S.proposal.terms_sha256,asked:undefined})}
  await whether(n);
}
async function whether(n){
  const g=go('');F.act.replaceChildren(g);wait(g,K.checking);F.links.replaceChildren(leave());tell('');title(K.unsureHead);
  let inv=null,v=null;
  ${/* An approved payment may be on its way to the engine: it is asked a few times before it is called not paid. */""}
  for(let i=0;i<5;i++){inv=await invoiceNow(S.proposal.invoice);if(!here(n))return;
    ${/* Another payment of this invoice since: that one is asked about from here on. */""}
    if(inv&&inv.proposal&&inv.proposal.id!==S.proposal.id)keepProposal(inv.proposal,inv,slipKit.byAgent(inv));
    v=saidOf(inv);if(v.is==='paid'){already(n,inv);return}if(v.is==='nothing'&&v.why!=='approved')break;
    await new Promise((ok)=>setTimeout(ok,i?2000:600));if(!here(n))return}
  const act=(b)=>F.act.replaceChildren(b),over=()=>{F.links.replaceChildren();act(go(K.restart,()=>{forget();show('start')}))};
  ${/* A press sends it once more through the engine's own retry (it looks for this payout first), and what came of it is read again. */""}
  const once=async(b)=>{wait(b,K.paying);S.settled=null;save();const r=await retryCall(S.proposal.id);if(!here(n))return;if(r.status===200&&r.json.settled&&typeof r.json.settled==='object'){S.settled=r.json.settled;save()}whether(n)};
  if(v.is==='unknown'){
    tell(K[v.line]);act(go(K.checkAgain,()=>whether(n)));
    if(inv&&inv.proposal&&inv.proposal.status==='FAILED'){const b=link(K.askBank,()=>once(b));F.links.prepend(b)}
    return}
  if(v.why==='unsigned'){sign();return}
  if(v.why==='stopped'){held(slipKit.held({invoice:inv}),inv);return}
  title(K[v.head]);tell(K[v.line]);
  if(v.why==='approved'){
    if(S.proposal.alone){const b=go(K.again,()=>once(b));act(b);return}
    if(!S.cred){tell(K.signatureGone);over();return}
    if(!T){tell(K.noTerms);act(go(K.again,()=>resume('replace')));return}
    const b=go(K.pay,()=>pay(b));act(b);return}
  if(v.why==='failed'||v.why==='back'){over();return}
  ${/* Given back: this payment is over and did not pay. */""}
  act(go(K.makeAgain,()=>again(inv)));
}

${/* --- 5. Paid --- */""}
let NOTE=null,BOOKED=[];
${/* Drawn only on slipKit.say's word that it is paid, and only for the invoice on the slip. */""}
function paid(v,how){
  if(!S.proposal||!S.slip||!S.slip.inv||S.slip.inv.id!==S.proposal.invoice){astray(how);return}
  if(!v||v.is!=='paid'){unsure(how);return}
  const n=enter('slip',how||'replace');NOTE=null;BOOKED=[];mark({at:'paid'});const s=S.slip,alone=!!(S.proposal&&S.proposal.alone),inv=s.inv||{};
  if(!PAPER||!PAPER.node.isConnected){frame();newPaper(inv)}
  const cur=alone||!T?inv.cur:T.currency,sum=money(cur,alone||!T?inv.total:T.amount),limit=s.limit&&s.limit.amount?money(s.limit.currency,s.limit.amount):'';
  at('paid','paid',K[v.head],alone&&limit?fill(K.aloneLine,{limit}):null);
  PAPER.node.classList.remove('sl-reading','sl-read');PAPER.node.classList.add('sl-paid');
  amount(cur,alone||!T?inv.total:T.amount);
  ${/* Each fact has a source in this run or is left out. */""}
  const secs=s.ms?Math.max(1,Math.round(s.ms/1000)):0,facts=el('ul','sl-facts'),fact=(w)=>{const li=el('li','',[el('span','sl-ck',icon('check',14)),el('span','',w)]);li.style.setProperty('--i',String(facts.children.length));facts.append(li)};
  if(secs)fact(secs===1?K.factRead1:fill(K.factRead,{s:secs}));
  if(!alone&&s.signed)fact(fill(K.factSigned,{money:sum}));
  if(!alone&&s.cent==='refused')fact(K.factCent);
  fact(fill(s.once?K.factPaid:K.factPaidPlain,{money:sum}));
  F.line.append(facts);if(!alone&&centLost())F.line.append(el('p','',centLost()));
  F.act.replaceChildren(away(K.own,PILOT,true));
  const keep=link(K.save,()=>{if(NOTE)NOTE.print()});keep.hidden=true;
  F.links.replaceChildren(keep,...(alone?[]:[link(K.small,(e)=>small(e.currentTarget,v))]),more());
  if(!alone)second(n);
  say(K[v.head]);
  if(alone){PAPER.seal.remove();PAPER.drawn=null}else{sealAs({state:'signed',sha:S.proposal.terms_sha256,asked:undefined});note(n,fact,keep)}
  booked(n,fact);
}
${/* The small one runs in a test company of its own: this one's euros stand at the owner's cash floor after a payment, and
   the engine would rightly hold it. No new company to be had: this receipt stays. */""}
async function small(b,v){
  const n=++RUN,was={};for(const k of KEEP)was[k]=S[k];b.disabled=true;tell(K.starting);
  forget();const r=await startCompany();if(!here(n))return;
  if(r.ok){read({kind:'within'});return}
  Object.assign(S,was);save();paid(v);const said=r.json&&typeof r.json.message==='string'?r.json.message:'',key=slipKit.why(r.status,said,SAID);tell(key?K[key]:said||K.noStart);
}
${/* The payment note takes the paper's place, from the payment's own record of its signatures; without one, the paper stays.
   Its blank sheet stands there from the first moment, so that nothing on the page moves when it is drawn. */""}
async function note(n,fact,keep){
  const paper=el('div','purser-note sl-note'),back=()=>{if(here(n))F.paper.replaceChildren(PAPER.node)};F.paper.replaceChildren(paper);
  const r=await api('GET',path('proposals/')+pid());if(!here(n))return;const j=r.status===200?(r.json.proposal||r.json):{},s=j.signed_note||null,sigs=slipKit.signatures(s);if(!s||!sigs){back();return}
  ${/* On a phone the note is too small to read: that both keys signed stands in the list, from the same record. */""}
  if(sigs==='passkey,pq')fact(K.factBoth);
  const f={sha:S.proposal.terms_sha256,signatures:sigs,amount:money(s.currency,s.amount),payee:String(s.payee||''),invoice:String(s.invoice_no||'').split(' · ')[0],due:s.due?new Date(String(s.due).slice(0,10)+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}):undefined,account:s.account_ending?String(s.account_ending):undefined,at:enStamp(s.signed_at)};
  paper.lang='en'; // the note is in English in both languages
  try{NOTE=PurserSeal.note(paper,f)}catch(e){NOTE=null;back();return}
  keep.hidden=false;
}
const enStamp=(v)=>{const d=new Date(String(v||''));return isNaN(d)?'':d.toLocaleString('en-GB',{day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'})+' UTC'};
${/* "Booked, with the invoice attached" is said when the books hold this payment's lines, in balance, and its own file. */""}
async function booked(n,fact){
  for(let i=0;i<4;i++){
    const [v,f,ps,txs,es]=await Promise.all([api('GET',path('invoices')),api('GET',path('vault')),everyPage('/v1/payments'),everyPage('/v1/transactions'),everyPage('/v1/ledger/entries')]);if(!here(n))return;
    const items=v.status===200&&Array.isArray(v.json.items)?v.json.items:[],inv=items.find((x)=>x&&x.id===(S.proposal&&S.proposal.invoice));
    if(inv&&ps.items&&es.items&&f.status===200){
      const p=booksKit.paymentOf(inv,ps.items,txs.items||[]),mine=p&&booksKit.isPaid(p)?booksKit.entriesOf(inv,p,txs.items||[],es.items):[],file=booksKit.filesOf(inv,f.json.files,items).original;
      if(mine.length&&booksKit.balance(mine).even&&file){BOOKED=mine;fact(K.factBooked);return}}
    await new Promise((ok)=>setTimeout(ok,1500));if(!here(n))return}
}
${/* The passkey plus a post-quantum key, in plain sight: on a press only, where this passkey said it can hold one and is
   not post-quantum already. From then on both sign, and the engine refuses a payment that carries only one of the two. */""}
function second(n){
  const k=S.akey;if(!k||!k.prf||k.own||k.pq)return;
  const said=el('p','',K.secondLine),tellKey=(w)=>{said.replaceChildren(w);say(w)};let read=false;
  ${/* After any error the engine is asked which keys it holds: the answer to the last step may be what was lost. */""}
  const holds=async()=>{PQ_WRAPS=null;try{const w=await engineCall('/v1/engine/passkey/pq/wraps');if(!Array.isArray(w.legs))return null;PQ_WRAPS=w;return !!pqLegOf(k.id)}catch(e){return null}};
  let tap=null;
  const b=link(K.second,async()=>{
    if(tap){tap();return}
    wait(b,read?K.checking:fill(K.secondWait,{method:via()}));let has=true,no=null;
    ${/* The browser wants a fresh tap for its prompt (Safari), and the first one is spent: this same button asks for it. */""}
    const touch=()=>new Promise((go)=>{if(!here(n))return;tellKey(K.secondTap);rest(b,fill(K.secondTapGo,{method:via()}));tap=()=>{tap=null;wait(b,fill(K.secondWait,{method:via()}));go()}});
    if(read)has=await holds();else try{await pqEnrol(touch)}catch(e){no=e;has=await holds()}
    if(has&&S.akey&&S.akey.id===k.id){S.akey=Object.assign({},S.akey,{pq:true});save()}
    if(!here(n))return;
    if(has){const g=link(K.signNext,()=>show('own')),at=HELD.has(b);g.classList.add('sl-key');F.second.replaceChildren(g,said);tellKey(K.secondDone);if(at&&(!document.activeElement||document.activeElement===document.body))g.focus({preventScroll:true});return}
    read=has===null;
    ${/* Why it was not added, in the visitor's words: they stopped it, this passkey or browser cannot, or something else went wrong. */""}
    const x=no&&no.name,why2=x==='NoKeyMaterial'?K.secondCannot:x==='NoWorker'?K.secondBrowser:cancelled(no)?fill(K.secondStopped,{method:via()}):K.secondNo;
    tellKey(read?K.secondUnknown:why2);if(!read&&(x==='NoKeyMaterial'||x==='NoWorker')){b.remove();return}rest(b,read?K.checkAgain:K.second)});
  b.classList.add('sl-key');F.second.replaceChildren(b,said);
}
${/* The rest, behind one word. */""}
function more(){
  const box=el('div','sl-morelist'),d=el('details','sl-moref',[el('summary','',K.moreHead),box]);
  const add=(x)=>box.append(x);
  add(link(K.books,()=>show('books')));
  if(S.proof){const p=el('div','sl-proof',[el('p','',K.proofLine)]);const dl=link(K.proofFile,()=>{const a=el('a');a.href=blobUrl(new Blob([JSON.stringify(S.proof,null,2)+'\n'],{type:'application/json'}));a.download=C.verifyYourself.file;a.hidden=true;document.body.append(a);a.click();a.remove()});p.append(dl,away(K.proofPage,C.verifyYourself.url));add(el('details','',[el('summary','',K.proof),p]))}
  add(away(K.pilot,C.pilot.url));add(leave());
  return d;
}
${/* Printed: the note, then what happened and the booking lines, on one page. Written when the print window opens. */""}
addEventListener('beforeprint',()=>{
  const box=document.querySelector('.purser-print');if(!box||S.screen!=='slip'||box.querySelector('.pr'))return;
  const pr=el('div','pr',[el('h2','',K.printFacts),el('ul','',[...document.querySelectorAll('.sl-facts li')].map((x)=>el('li','',x.textContent)))]);
  if(BOOKED.length){const tb=el('tbody');for(const e of BOOKED)for(const l of e.lines||[])tb.append(el('tr','',[el('td','',String(l.account||'')),el('td','',String(e.description||'')),el('td','r',Number(l.debit_cents)?money(l.currency,booksKit.fromCents(l.debit_cents)):''),el('td','r',Number(l.credit_cents)?money(l.currency,booksKit.fromCents(l.credit_cents)):'')]));
    pr.append(el('h2','',K.printBooks),el('table','',[el('thead','',el('tr','',[el('th',''),el('th',''),el('th','r',K.printDebit),el('th','r',K.printCredit)])),tb]))}
  box.append(pr);
});

${/* --- Own details ---
   A second invoice in the same company starts on another amount: the same total from the same supplier is held as a possible duplicate, and rightly. */""}
function own(arg,how){
  const n=enter('own',how);frame();PAPER=null;const was=arg&&arg.body?arg.body:null;
  at('own','read',K.ownHead,[K.ownLine,fill(K.ownLimit,{limit:money(EX.limit.currency,EX.limit.amount).replace(/[.,]00$/,'')})]);
  const f=el('form','sl-form'),sup=el('select'),no=input('text',was?was.invoice_no:'INV-'+String(1000+crypto.getRandomValues(new Uint16Array(1))[0]%9000)),amt=input('text',was?slipKit.money('EUR',was.amount,NL).replace(/^€\u00a0?/,''):S.slip&&S.slip.inv?slipKit.money('EUR',String(900+crypto.getRandomValues(new Uint16Array(1))[0]%60*10)+'.00',NL).replace(/^€\u00a0?/,''):NL?'1.850,00':'1,850.00');
  no.maxLength=40;no.required=true;no.autocomplete='off';amt.inputMode='decimal';amt.required=true;amt.autocomplete='off';
  const b=go(K.startGo);b.type='submit';b.disabled=true;
  f.append(field(K.ownSupplier,sup,'o-sup'),field(K.ownNo,no,'o-no'),field(K.ownAmount,amt,'o-amt'));f.id='o-form';b.setAttribute('form','o-form');
  F.paper.replaceChildren(el('section','sl-paper sl-own',[el('div','sl-top',[el('p','sl-who',K.rows.invoice),amber()]),f]));PAPER=null;F.act.replaceChildren(b);
  if(arg&&arg.said)tell(arg.said);
  let list=[];const load=()=>suppliersOnFile().then((l)=>{if(!here(n))return;list=l.filter((x)=>x&&typeof x.key==='string');
    if(!list.length){tell(K.ownLoad);F.act.replaceChildren(go(K.again,()=>{tell('');F.act.replaceChildren(b);load()}));return}
    sup.replaceChildren(...list.map((x)=>{const o=el('option','',x.name);o.value=x.key;return o}));if(was&&list.some((x)=>x.key===was.supplier_key))sup.value=was.supplier_key;b.disabled=false});
  load();
  f.addEventListener('submit',(e)=>{e.preventDefault();if(b.disabled)return;
    ${/* Dutch and English ways of writing an amount: the last comma or point is the decimal one. */""}
    const raw=amt.value.replace(/[€\s\u00a0]/g,''),m=/^(\d{1,3}(?:[.,]\d{3})*|\d+)(?:[.,](\d{1,2}))?$/.exec(raw),v=m?m[1].replace(/[.,]/g,'')+'.'+(m[2]||'').padEnd(2,'0'):null;
    if(!v){tell(K.ownBad);amt.focus();return}if(Number(v)<100||Number(v)>5000){tell(K.ownRange);amt.focus();return}
    const x=list.find((y)=>y.key===sup.value);if(!x||!no.value.trim())return;
    read({kind:'compose',name:x.name,body:{supplier_key:x.key,invoice_no:no.value.trim(),amount:v,issue_date:today(0),due_date:today(14),iban:x.iban,payee_name:x.name,currency:'EUR'}})});
  F.links.replaceChildren(el('details','sl-moref',[el('summary','',K.ownStops),el('div','sl-morelist',Object.keys(K.stops).map((k)=>link(K.stops[k],()=>read({kind:k}))))]),link(K.backStart,()=>show('start')));
  return true;
}

${/* The visit is over. */""}
function over(name,how){enter(name,how);frame();PAPER=null;at('over',null,name==='gone'?K.goneHead:K.endedHead);F.act.replaceChildren(go(K.restart,()=>{forget();show('start')}));return true}

${/* --- Back to where it stood: a reload, or the browser's Back --- */""}
async function resume(how){
  ${/* The release's page may have left a payment with no slip, or with the slip of another invoice: the slip is drawn from
     the engine's invoice of that payment. */""}
  if(!halted()&&S.session&&S.proposal&&S.proposal.invoice&&!(S.slip&&S.slip.at&&S.slip.inv&&S.slip.inv.id===S.proposal.invoice))S.slip={at:'paying',inv:{id:S.proposal.invoice}};
  const s=S.slip;if(!s||!s.at||!S.session){return drawStart(how)}
  const n=enter('slip',how);READ0=0;frame();newPaper(s.inv||{});
  ${/* A changed cent that was accepted: the page stays stopped, whatever the invoice says by now. */""}
  if(s.at==='stop'){stop();return}
  at('read','read',K.moment);
  const inv=s.inv?await invoiceNow(s.inv.id):null;if(!here(n))return;
  if(!s.inv){if(s.src)read(s.src,'replace');else drawStart(how);return}
  if(!inv){tell(K.noAnswer);F.act.replaceChildren(go(K.again,()=>resume('replace')));return}
  if(!s.inv.total){mark({inv:Object.assign({id:inv.id},viewOf(inv))});newPaper(S.slip.inv)}
  const mine=!!(S.proposal&&inv.proposal&&S.proposal.id===inv.proposal.id);
  if(mine&&!S.proposal.facts){S.proposal=Object.assign({},S.proposal,{facts:inv.proposal.facts,kind:inv.proposal.kind});save()}
  ${/* This page's own invoice, paid: the receipt. (Held without a reason is a file that was paid before it came in here.) */""}
  const v=saidOf(inv);
  ${/* Left before the cent was answered, and the payment went on since: that answer is lost. */""}
  if(s.centOut&&s.at==='cent'&&!toSend(v))mark({centOut:false,cent:'unknown'});
  if(v.is==='paid'&&inv.proposal&&!(s.at==='held'&&!(s.why||[]).length)){await already(n,inv,how);return}
  ${/* Approved while nobody waited for the answer (Back, or a reload, right after the passkey): the kept signature goes on. */""}
  const signed=!!(S.cred&&mine&&v.why==='approved'),open=slipKit.open(inv)||v.why==='failed';
  ${/* Sent, or under way without a word from it: what came of it is asked, and nothing is said before that. */""}
  if((s.at==='paying'||s.at==='paid')&&S.proposal||open&&!(v.why==='approved'&&s.at==='expired')&&!signed){
    if(!mine&&open)keepProposal(inv.proposal,inv,slipKit.byAgent(inv));
    if(!S.proposal.alone)await termsNow(n);if(!here(n))return;if(T)slipRows();unsure(how);return}
  ${/* Still held, or freed since: then it goes on. */""}
  if(s.at==='held'){const now=inv.status==='paid'?[]:slipKit.held({invoice:inv,cash:s.cash});if(inv.status==='paid'||now.length){held(now.length?now:s.why||[],inv);return}}
  if(s.at==='expired'){expired();return}
  if((s.at==='cent'||s.at==='refused')&&S.cred&&S.proposal||signed){
    await termsNow(n);if(!here(n))return;
    if(!T){tell(K.noTerms);F.act.replaceChildren(go(K.again,()=>resume('replace')));return}
    slipRows();if(signed)mark({signed:true});if(s.at==='refused'&&s.asked)refused();else cent();return}
  await took(n,{on(){}},{invoice:inv,cash:s.cash},s.src||{kind:''});
}

${/* --- The screens this page has ---
   A list, not an exception per screen: a name that is not on it is the slip, drawn from what the engine answers now. */""}
const back=()=>{const b=el('button','link cb-back',[icon('arrow-right',14),K.back]);b.type='button';b.addEventListener('click',()=>resume());return el('nav','crumb',b)};
${/* Paid is what this page knows here. That it was booked too, only the engine's answer says: where that was lost, or names
   an error, the heading says paid and the strip leaves "Booked" open. */""}
const show0=show;
const books=(how)=>{RUN++;$('#main').lang='en';const s=S.settled||{};show0('books',{only:true,settled:Object.assign({},s,{error:s.error||s.fed!==true})},how)};
const WAYS={
  start:(arg,how)=>drawStart(how),slip:(arg,how)=>resume(how),own:(arg,how)=>halted()?resume(how):own(arg,how),
  ${/* Back to the end of an earlier visit, with a visit running: the slip. */""}
  gone:(arg,how)=>S.session?resume(how):over('gone',how),ended:(arg,how)=>S.session?resume(how):over('ended',how),
  ${/* The one older screen: the books of an invoice the engine has as paid. */""}
  books:(arg,how)=>{
    if(!S.proposal||S.slip&&S.slip.at==='stop'){resume(how);return}
    const n=++RUN;became().then(({v,inv})=>{if(!here(n))return;
      if(v.is!=='paid'){resume(how);return}
      if(inv&&inv.proposal&&inv.proposal.id!==S.proposal.id)keepProposal(inv.proposal,inv,slipKit.byAgent(inv));
      if(!(S.slip&&S.slip.at))mark({at:'paid',inv:Object.assign({id:S.proposal.invoice},inv?viewOf(inv):{})});
      books(how)})},
};
if(!SECOND_LINK){
  steps=function(){return null};band=function(){return null};crumb=back;
  show=function(name,arg,how){
    const listed=Object.prototype.hasOwnProperty.call(WAYS,name);
    (listed?WAYS[name]:WAYS.slip)(arg,!listed&&how==='pop'?'replace':how);return true};
  onBack=(st)=>show(S.session?st.screen:'start',null,'pop');
}
${/* A passkey made on this page is one touch: the second, post-quantum key is a choice at the end, never an unasked prompt. */""}
const make0=makeDemoPasskey;
makeDemoPasskey=function(alone,seen){return make0(true,(made)=>{
  const o={id:b64u(made.rawId),prf:prfReported(made)};
  try{o.own=slipKit.own(made.response.getPublicKeyAlgorithm())}catch(e){}
  S.akey=o;save();if(seen)seen(made)})};
const boot0=boot;
boot=async function(){
  if(SECOND_LINK)return boot0();
  restore();
  const skip=el('a','skip',C.invoice.skip);skip.href='#main';skip.addEventListener('click',(e)=>{e.preventDefault();const h=$('#main h1');if(h)h.focus()});document.body.prepend(skip);
  if(!S.session){show('start',null,'replace');return}
  ${/* No answer to the renewal: the visit is still there, so its start is shown and the next press asks again. */""}
  if(due()&&!(await renew())){if(S.session)show('start',null,'replace');return}
  armRenewal();
  show(S.screen||'start',null,'replace');
};
}
`;

export const ONE_SLIP_CSS = `
:root body:has(.slip) main#main { max-width: 1180px !important; padding: 20px 20px 72px !important; }
:root body:has(.slip) a.hdr-pilot { background: none; color: var(--text); box-shadow: inset 0 0 0 1.5px currentColor; }
.slip { --sl-amber: #8a5a00; position: relative; display: grid; grid-template-columns: minmax(0, 1fr); font-size: 17px; line-height: 1.5; color: var(--text); }
.slip > * { min-width: 0; } .slip p { margin: 0; } .slip [hidden] { display: none !important; }
.sl-lang { position: absolute; right: 0; top: 0; font-size: 15px; line-height: 24px; color: var(--muted); text-underline-offset: 3px; }
.sl-row { display: flex; gap: 14px; margin: 0 0 14px; padding: 0; white-space: nowrap; list-style: none; font-size: 15px; line-height: 24px; color: var(--muted); }
.sl-row li[aria-current] { color: var(--text); font-weight: 640; }
:root body main#main .slip h1.sl-h { margin: 0; padding: 0; max-width: 15ch; font-size: 34px; line-height: 1.06; font-weight: 720; font-stretch: 112%; letter-spacing: -.045em; text-wrap: balance; outline: none; }
:root body main#main .slip .bad { color: var(--bad); }
.sl-line, .sl-facts li { text-wrap: pretty; } .sl-line { margin-top: 10px; max-width: 34em; color: var(--muted); } .sl-line p + p { margin-top: 8px; } .sl-line:empty { display: none; }
.sl-line .sl-why { color: var(--text); overflow-wrap: anywhere; }
.sl-on { margin: 18px 0; } .slip:not([data-at="start"], [data-at="own"], [data-at="paid"], [data-at="over"]) .sl-on { margin-bottom: 46px; } .sl-do { display: grid; gap: 10px; } .sl-act:empty, .sl-said:empty { display: none; }
.sl-said p { color: var(--text); }
.slip .sl-go { display: inline-flex; align-items: center; justify-content: center; gap: 10px; box-sizing: border-box; width: 100%; min-height: 54px; padding: 12px 26px; border: 0; border-radius: 12px; background: var(--text); color: var(--bg); font: 640 17px/1.3 var(--font); text-align: center; text-decoration: none; cursor: pointer; transition: transform .16s var(--ease), background-color .16s; }
.slip .sl-go:hover { background: color-mix(in srgb, var(--text) 88%, var(--bg)); } .slip .sl-go:active { transform: translateY(1px); } .slip .sl-go:disabled { cursor: default; background: var(--raise); color: var(--text); }
.slip :is(.sl-go, .sl-a, summary, a, select, input):focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; }
.sl-ring { width: 18px; height: 18px; flex: none; border-radius: 50%; border: 2px solid var(--line); border-top-color: var(--accent); animation: sl-turn .8s linear infinite; }
.sl-links { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 22px; margin-top: 10px; } .sl-links:empty { display: none; }
.slip .sl-a, .slip summary { padding: 8px 0; min-height: 28px; border: 0; background: none; color: var(--text); font: 450 17px/1.4 var(--font); letter-spacing: 0; text-align: left; text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 4px; cursor: pointer; }
.slip .sl-a:hover, .slip summary:hover { text-decoration-thickness: 2px; } .slip .sl-a:disabled { color: var(--muted); cursor: default; }
:root .slip summary { list-style: none; width: fit-content; padding-right: 6px; font-weight: 450 !important; } .slip summary::-webkit-details-marker { display: none; }
.slip summary::after { content: ""; display: inline-block; width: 7px; height: 7px; margin: 0 0 3px 9px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); transition: transform .16s var(--ease); } .slip details[open] > summary::after { transform: rotate(-135deg); margin-bottom: -1px; }
:root .slip details { margin: 0; padding: 0; border: 0; background: none; } .sl-links > details { flex: 1 1 100%; } .sl-saved p { max-width: 34em; color: var(--muted); }
.sl-fine { flex: 1 1 100%; margin-top: 6px !important; font-size: 15px; color: var(--muted); }
.sl-test { flex: none; font-size: 15px; font-weight: 640; line-height: 24px; color: var(--sl-amber); white-space: nowrap; }
.sl-morelist { display: grid; justify-items: start; }
.sl-proof { display: grid; justify-items: start; padding: 0 0 6px; color: var(--muted); }

${/* The paper: the one raised surface. */""}
.sl-paper { position: relative; box-sizing: border-box; padding: 20px 20px 16px; border: 1px solid var(--line); border-radius: 12px; background: var(--card); box-shadow: 0 34px 50px -38px rgba(4,14,24,.55); transform-origin: 50% 100%; }
.sl-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; } .slip .sl-who { font-size: 18px; font-weight: 700; line-height: 1.3; overflow-wrap: anywhere; } .sl-no { color: var(--muted); font-size: 15px; overflow-wrap: anywhere; }
.slip .sl-amt { margin: 10px 0 12px; font-size: 40px; line-height: 1.1; font-weight: 720; letter-spacing: -.035em; overflow-wrap: anywhere; } .sl-amt:empty { height: 44px; width: 60%; border-radius: 6px; background: var(--raise); }
.slip[data-at="cent"] .sl-cents { text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 7px; text-decoration-color: var(--accent); }
.sl-dg { display: inline-grid; overflow: hidden; vertical-align: bottom; } .sl-dg > * { grid-area: 1 / 1; } .sl-dg .o { opacity: 0; }
.sl-rows { margin: 0; border-top: 1px solid var(--line); } .sl-rows > div { display: flex; justify-content: space-between; gap: 12px; padding: 7px 0; border-bottom: 1px solid var(--line); font-size: 16px; line-height: 1.4; } .sl-rows > div:last-child { border-bottom: 0; }
.slip dt { flex: none; color: var(--muted); font-weight: 450; } .slip dd { margin: 0; min-width: 0; text-align: right; font-weight: 600; overflow-wrap: anywhere; }
.slip .sl-iban { font-size: 15px; letter-spacing: 0; word-spacing: .02em; white-space: nowrap; }
@media (max-width: 359px) { .slip { padding-top: 30px; } .slip .sl-iban { font-size: 14px; white-space: normal; } }
.sl-foot { display: grid; grid-template-columns: minmax(0, 1fr) 132px; align-items: start; gap: 12px; } .sl-more { padding-top: 6px; min-width: 0; } .sl-more dl { margin: 0; } .sl-more dl > div { padding: 5px 0; font-size: 15px; line-height: 1.4; } .sl-more dd { text-align: left; }
.sl-seal { position: relative; align-self: end; width: 132px; aspect-ratio: 1; margin: -6px -14px -56px auto; }
.sl-sha dd { font-family: var(--mono); font-size: 15px; font-weight: 450; }
.sl-paid .sl-foot:not(:has(.sl-seal)) { display: none; }

${/* 2. Read. */""}
.sl-ticks, .sl-facts { list-style: none; margin: 6px 0 0; padding: 0; display: grid; gap: 10px; color: var(--muted); }
.sl-ticks li, .sl-facts li { display: grid; grid-template-columns: 24px minmax(0, 1fr); gap: 12px; align-items: start; transition: color .3s; } .sl-ck { display: grid; place-items: center; box-sizing: border-box; width: 24px; height: 24px; border-radius: 50%; border: 1.5px solid var(--line); color: transparent; transition: background-color .3s, border-color .3s; }
.sl-ticks li.on, .sl-facts li { color: var(--text); } .sl-ticks li.on .sl-ck, .sl-facts .sl-ck { background: var(--accent); border-color: var(--accent); color: var(--bg); } .sl-ck .i { stroke-width: 2.6; }
.sl-facts { margin-top: 4px; } .sl-line p + .sl-facts { margin-top: 14px; }
.sl-reading { overflow: hidden; } .sl-reading::after { content: ""; position: absolute; inset: 0 auto 0 0; width: 34%; background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--accent) 16%, transparent), transparent); animation: sl-light 1.7s var(--ease-2) infinite; }

.sl-exact pre { max-height: 340px; overflow: auto; font-size: 14px; }
${/* The signed fields, read in full: over the whole width of the slip, and the seal below them. */""}
.slip .sl-foot:has([open] > .sl-exact[open]) { grid-template-columns: minmax(0, 1fr); }

${/* 5. Paid: the note is the paper, right under the heading on a phone and beside it on a desktop. */""}
.sl-note { box-shadow: 0 34px 50px -38px rgba(4,14,24,.55); }
.sl-second { display: grid; gap: 8px; margin-top: 14px; color: var(--muted); } .sl-second:empty { display: none; } .sl-second p { max-width: 40em; text-wrap: pretty; }
.slip .sl-second .sl-key { display: inline-flex; align-items: center; justify-content: center; gap: 10px; box-sizing: border-box; width: 100%; min-height: 50px; padding: 10px 22px; border-radius: 12px; box-shadow: inset 0 0 0 1.5px currentColor; font-weight: 640; line-height: 1.3; text-align: center; text-decoration: none; }
.slip .sl-second .sl-key:hover:not(:disabled) { background: var(--raise); }

${/* Own details. */""}
.sl-form { display: grid; gap: 14px; margin-top: 14px; } .sl-form .f { display: grid; gap: 6px; margin: 0; } .sl-form label { font-size: 16px; color: var(--muted); }
.slip .sl-form :is(input, select) { box-sizing: border-box; width: 100%; height: 50px; padding: 0 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--bg); color: var(--text); font: 600 17px var(--font); }

${SCENE_CSS}.scene .ic{flex:none}.scene{pointer-events:auto}
@media (max-width: 899px) { .slip[data-at="paid"] { padding-bottom: 0; } .slip[data-at="paid"] .sl-on { order: 1; margin: 16px -8px 8px; } .slip[data-at="paid"] .sl-line { order: 2; } .slip[data-at="paid"] .sl-do { order: 3; margin-top: 20px; } .slip[data-at="paid"] .sl-second { order: 4; } .slip[data-at="paid"] .sl-links { order: 5; } }
.sl-going :is(.sl-h, .sl-line) { opacity: .35; transition: opacity .32s; }
@media (max-width: 899px) { .slip[data-at="start"], .slip[data-at="over"] { padding-top: 32px; } ${SCENE_NARROW_CSS} .slip[data-at="start"] { grid-template-areas: "lang" "row" "h" "line" "do" "links" "on"; } .slip[data-at="start"] .sl-h { grid-area: h; } .slip[data-at="start"] .sl-line { grid-area: line; } .slip[data-at="start"] .sl-do { grid-area: do; margin-top: 20px; } .slip[data-at="start"] .sl-links { grid-area: links; } .slip[data-at="start"] .sl-on { grid-area: on; margin-top: 26px; } }
@media (min-width: 480px) { .slip .sl-go { width: fit-content; min-width: 260px; } }
@media (min-width: 900px) {
  :root body:has(.slip) main#main { padding: 56px 28px 96px !important; }
  ${/* The words and the paper keep their place from the first step to the receipt. */""}
  .slip { grid-template-columns: minmax(0, 1fr) minmax(0, 540px); grid-template-rows: auto auto auto auto auto 1fr; column-gap: 72px; padding-top: 12px; min-height: 600px; }
  .slip[data-at="start"] { grid-template-rows: 1fr auto auto auto auto 1.3fr; padding-top: 0; min-height: 560px; }
  .sl-lang { top: -34px; }
  .sl-row { grid-area: 1 / 1; margin: 34px 0 20px; } :root body main#main .slip h1.sl-h { grid-area: 2 / 1; font-size: 54px; line-height: 1.02; } .sl-line { grid-area: 3 / 1; margin-top: 18px; font-size: 19px; } .sl-ck { margin-top: 2px; } .sl-do { grid-area: 4 / 1; margin-top: 28px; } .sl-links { grid-area: 5 / 1; margin-top: 14px; }
  .slip .sl-on.sl-on { grid-area: 1 / 2 / -1 / 3; align-self: start; margin: 0; } .slip[data-at="start"] .sl-on.sl-on { align-self: center; }
  ${/* The receipt: the note is the best thing here, so it gets the width. Its foot ends in the facts' row, and the second key stands under it. */""}
  .slip[data-at="paid"] { grid-template-columns: minmax(0, 1fr) minmax(0, 1.55fr); grid-template-rows: auto auto 1fr auto auto; column-gap: 56px; min-height: 0; }
  .slip[data-at="paid"] .sl-on.sl-on { grid-area: 2 / 2 / 4 / 3; margin-top: 7px; } .sl-second { grid-area: 4 / 2; margin-top: 28px; grid-template-columns: auto minmax(0, 1fr); gap: 22px; align-items: center; align-self: start; } .slip .sl-second .sl-key { width: auto; min-height: 54px; }
  .sl-paper { padding: 30px 32px 26px; } .slip .sl-who { font-size: 21px; } .slip .sl-amt { margin: 18px 0 20px; font-size: 52px; } .sl-rows > div { padding: 10px 0; font-size: 17px; } .slip .sl-iban { font-size: 16px; }
  .sl-foot { grid-template-columns: minmax(0, 1fr) 220px; } .sl-seal { width: 220px; margin: -14px -46px -92px auto; } .sl-more { padding-top: 10px; }
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .slip { --sl-amber: #f0b429; } } :root[data-theme="dark"] .slip { --sl-amber: #f0b429; }
@keyframes sl-turn { to { transform: rotate(1turn); } }
@keyframes sl-light { from { transform: translateX(-110%); } to { transform: translateX(320%); } }
@keyframes sl-flat { from { opacity: .3; transform: translateX(-26px) rotate(-3deg) scale(.95); } to { opacity: 1; transform: none; } }
@keyframes sl-press { 40% { transform: translateY(6px); } }
@keyframes sl-up { from { transform: translateY(100%); } to { transform: none; } }
@keyframes sl-out { from { opacity: 1; transform: none; } to { opacity: 1; transform: translateY(-100%); } }
@keyframes sl-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: no-preference) {
  .sl-new { animation: sl-flat .32s var(--ease) both; } .press { animation: sl-press .42s var(--ease); }
  .sl-dg .n { animation: sl-up .3s var(--ease) both; } .sl-dg .o { animation: sl-out .3s var(--ease) both; }
  .sl-facts li { animation: sl-in .36s var(--ease) calc(var(--i, 0) * 120ms) both; } .sl-note { animation: sl-in .4s var(--ease) both; }
}
@media (prefers-reduced-motion: reduce) { .slip *, .slip *::after { animation: none !important; transition: none !important; } .sl-reading::after { display: none; } }
.pr { margin-top: 10mm; color: #0b1c2c; font: 11pt/1.45 var(--font); } .pr h2 { margin: 6mm 0 2mm; font-size: 13pt; letter-spacing: 0; } .pr ul { margin: 0; padding-left: 5mm; } .pr table { width: 180mm; border-collapse: collapse; font-size: 9.5pt; } .pr :is(td, th) { padding: 1.4mm 2mm 1.4mm 0; border-bottom: .3mm solid #c5d1d6; text-align: left; vertical-align: top; } .pr .r { text-align: right; white-space: nowrap; }
`;

/** The example on the first screen, and what the sample invoice says: the sample's own row, never a figure of the page's. */
export interface SlipExample { sha: string; payee: string; amount: string; due: string; no: string; dueIso: string; total: string; limit: { currency: string; amount: string } }

export function oneSlipScript(lang: SlipLang, example: SlipExample, pilotUrl: string, json: (v: unknown) => string): string {
  return SLIP_JS.replace("__KIT__", () => SLIP_KIT_JS).replace("__SCENE__", () => SCENE_JS).replace("__WORDS__", () => json(SLIP_COPY[lang])).replace("__SAID__", () => json(START_SAID)).replace("__EXAMPLE__", () => json(example)).replace("__NL__", () => String(lang === "nl")).replace("__PILOT__", () => json(pilotUrl));
}

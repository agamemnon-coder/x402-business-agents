// The live /try's look and its second demo (12 Dec 2026, the owner: "two /try things: one is the passport with A2A, the
// other one with the CFO; really clean, thin text, visual, animations, like the homepage and Purser Cloud"; then a
// landing page's flowing light as the level to reach, in Purser's own colours: docs/design/site-motion-direction.md).
//
// AGENTS_JS (put into the page's one script, cloud/src/tryPage.ts): the screen 'agents', the italic accent word of every
// heading, the pilot's invitation at the end of both demos, and the second approver's own screen (/try#second=…). The
// choice between the two demos is ./entry.ts. AGENTS_CSS: their styles, in Purser's blues only (no other hue).
//
// 13 Dec 2026 (the owner: "make agent to agent a cinematic show: each step a full stage with rich animated visuals and
// short captions, so a visitor understands without reading; camera-like transitions; auto-play where no input is
// needed; stop only where a real passkey is needed, with one big button"):
// - One stage, a world on it: your agent and a shop's agent (Purser's agent mark) on a thick strand of light, the gate
//   where Purser holds the limit, the passport card, the signed request that travels, the shop's checks, the meter, the
//   CFO's phone, the receipt. A camera (the world's transform: zoom, pan, depth) moves to each stage's place.
// - Seven stages on the real routes of ./agentsDemo.ts: the passport (create a passkey, sign it), pay within (auto),
//   the same request again (auto), over the limit (auto), your Face ID (one button), the second approver (a QR code and
//   link for another device, or "Continue with one passkey", which switches this test company to the CFO alone and says
//   so), the receipt (auto). A rail over the stage, a caption under it, the server's answer folded beneath.
// - What the stage shows comes from the server's answers: the amounts are the signed requests' own, the meter is the
//   answer's "left today", each verdict is the answer's decision or code; nothing is invented. Every value goes on the
//   page as text; nothing is drawn from markup. Reduced motion: no camera move and no travel; each stage stands still.
// - The second approver's screen (another browser, or a phone, from the QR code): it opens the invite once, makes its own
//   passkey and signs the exact request, never with the CFO's session (its calls carry no session at all).

export const AGENTS_JS = String.raw`
// --- The look: one accent word per heading, and the pilot's invitation ---
const AG=C.agents,PI=C.pilot,SA=C.secondApprover;
// The last word of a heading in italics (its punctuation kept outside): "Agent to *agent*."
function accent(text){const m=/^(.*\s)?([^\s]+?)([.!?…]*)$/.exec(String(text||''));if(!m)return text;return [m[1]||'',el('em','',m[2]),m[3]||'']}
// main: false on the CFO demo's finish, whose one main button stays "See a full company in Purser Cloud (demo)".
function pilotInvite(main=true){
  const b=el('a','btn'+(main?' primary':'')+' big pilotgo',[PI.button,icon('arrow-right',18)]);b.href=PI.url;
  return el('section','invite',[el('p','inv-line',accent(PI.line)),b]);
}

// --- Passkeys and the approval challenge ---
const b64u=(buf)=>{const a=new Uint8Array(buf);let s='';for(let i=0;i<a.length;i++)s+=String.fromCharCode(a[i]);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
const hexBytes=(h)=>{const o=new Uint8Array(h.length/2);for(let i=0;i<o.length;i++)o[i]=parseInt(h.substr(i*2,2),16);return o};
// The approval challenge Purser's approval verifies, worked out here from the request's SHA-256: SHA-256("purser/approve/v1" || it).
async function approvalChallenge(sha){const tag=new TextEncoder().encode('purser/approve/v1');const m=new Uint8Array(tag.length+32);m.set(tag);m.set(hexBytes(sha),tag.length);return b64u(await crypto.subtle.digest('SHA-256',m))}
const moneyOf=(c,cur)=>(cur||AG.cur)+' '+Math.floor(c/100).toLocaleString('en-GB')+'.'+String(c%100).padStart(2,'0');
const cents=(c)=>moneyOf(c,AG.cur);
const FIG=()=>({per:cents(AG.fig.per_payment_cents),day:cents(AG.fig.per_day_cents),month:cents(AG.fig.per_month_cents),within:cents(AG.fig.within_cents),over:cents(AG.fig.over_cents)});
// A new P-256 passkey for this site (one prompt), its public key read from the browser's answer.
async function newPasskey(name){
  const made=await navigator.credentials.create({publicKey:{rp:{id:CFG.rpId,name:'Purser'},user:{id:crypto.getRandomValues(new Uint8Array(16)),name,displayName:name},challenge:crypto.getRandomValues(new Uint8Array(32)),
    pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{userVerification:'required',residentKey:'discouraged'},attestation:'none',timeout:120000}});
  const spki=new Uint8Array(made.response.getPublicKey());const pt=spki.slice(spki.length-65);if(pt[0]!==4)throw new Error('not P-256');
  return {credential_id:b64u(made.rawId),x:b64u(pt.slice(1,33)),y:b64u(pt.slice(33,65))};
}
async function signWith(credentialId,challenge){
  const a=await navigator.credentials.get({publicKey:{challenge:fromB64u(challenge),rpId:CFG.rpId,allowCredentials:[{type:'public-key',id:fromB64u(credentialId)}],userVerification:'required',timeout:120000}});
  return {authenticatorData:b64u(a.response.authenticatorData),clientDataJSON:b64u(a.response.clientDataJSON),signature:b64u(a.response.signature)};
}
const agCalm=()=>!!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
const short=(h)=>typeof h==='string'?h.slice(0,12)+'…':'';
function agSvg(tag,attrs,kids){const e=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const k of Object.keys(attrs||{}))e.setAttribute(k,String(attrs[k]));for(const c of kids||[])e.append(c);return e}
// A QR code as the server drew it (its size and one path), on white, read by a phone's camera.
function qrOf(q,label){const n=Number(q&&q.size)||0;const s=agSvg('svg',{viewBox:'0 0 '+n+' '+n,'shape-rendering':'crispEdges',role:'img','aria-label':label},[agSvg('rect',{width:n,height:n,fill:'#fff'}),agSvg('path',{fill:'#000',d:String(q&&q.d||'')})]);return s}

// --- Agent to agent: seven stages on the real routes (./agentsDemo.ts) ---
const ORDER=['passport','within','again','over','approve','second','once'];
const AUTO={1:'within',2:'again',3:'over',6:'once'};
function agState(){if(!S.ag||typeof S.ag!=='object')S.ag={at:0,cards:{}};if(!S.ag.cards)S.ag.cards={};return S.ag}
let agTimer=null,agPollTimer=null,agRunning=false;
screen('agents',{heading:AG.heading,band:false,draw(box){
  clearTimeout(agTimer);clearTimeout(agPollTimer);agRunning=false;
  const G=agState(),F=FIG();box.classList.add('ag','ag2s');
  const lede=el('p','lede',AG.lede);
  // The rail: one segment per stage, the done ones lit, the current one filling.
  const rail=el('ol','agr');rail.setAttribute('aria-label',AG.heading);
  ORDER.forEach((k,i)=>rail.append(el('li','',[el('span','agr-b',el('span','agr-f')),el('span','agr-l',[el('span','agr-n',String(i+1).padStart(2,'0')),el('span','agr-t',AG.steps[k].title)])])));
  // The stage and its world.
  const D='M60 200 C 300 90, 640 300, 940 170';
  const grad=agSvg('linearGradient',{id:'ag-g',x1:'0',x2:'1'},[['0','#1e3a6e'],['.5','#6ea0ff'],['1','#a8c6ff']].map(([o,c])=>agSvg('stop',{offset:o,'stop-color':c})));
  const strand=agSvg('svg',{viewBox:'0 0 1000 400',preserveAspectRatio:'none','class':'ag-strand','aria-hidden':'true'},[agSvg('defs',{},[grad]),...['k0','k1','k2','k3'].map((c)=>agSvg('path',{d:D,'class':c}))]);
  const mark=(k,label)=>el('div','ag-node ag-'+k,[el('span','ag-mk',icon('agent',38)),el('span','ag-nl',label)]);
  const pk=el('div','ag-pk',[icon('file-check',16),el('b','ag-pka','')]);
  const lim=(k,v)=>el('span','agp-l',[el('small','',k),el('b','',v)]);
  const pass=el('div','ag-pass',[el('span','agp-h',[icon('shield-check',16),el('span','',AG.facts.passport)]),el('span','agp-ls',[lim(C.choose.agents.pv.per,F.per),lim(C.choose.agents.pv.day,F.day),lim(C.choose.agents.pv.month,F.month)]),el('span','agp-seal',[el('i'),'Ed25519 + ML-DSA-65'])]);
  const checks=el('ul','ag-checks',AG.checks.map((w,i)=>{const li=el('li','',[el('span','ck',icon('check',12)),w]);li.style.setProperty('--i',String(i));return li}));
  const gate=el('div','ag-gate',[el('span','ag-bar'),el('span','ag-gl',[icon('lock',14),AG.nodes.purser])]);
  const stamp=el('div','ag-stamp',[icon('ban',18),el('b','','')]);
  const ask=el('div','ag-ask',[icon('scan-face',16),el('b','','')]);
  const mfill=el('span','ag-mf'),meter=el('div','ag-meter',[el('span','ag-ml',[AG.facts.left+' ',el('b','ag-mv','')]),el('span','ag-mt',[mfill,el('i','ag-mc')])]);
  const phone=el('div','ag-phone',[el('span','ag-notch'),el('span','ag-ring',[agSvg('svg',{viewBox:'0 0 120 120','class':'ag-rs','aria-hidden':'true'},[agSvg('circle',{cx:60,cy:60,r:54,'class':'r0'}),agSvg('circle',{cx:60,cy:60,r:54,'class':'r1'}),agSvg('circle',{cx:60,cy:60,r:54,'class':'r2',pathLength:100})]),icon('scan-face',34)]),el('b','',AG.nodes.cfo),el('small','',C.choose.agents.pv.scan)]);
  const rcpt=el('div','ag-rcpt',[el('span','agr-h',[icon('receipt',16),el('span','','')]),el('dl','agf','')]);
  const world=el('div','agw',[el('div','agw-grid'),strand,mark('you',AG.nodes.agent),mark('shop',AG.nodes.shop),gate,pass,checks,stamp,ask,pk,meter,phone,rcpt]);
  const stage=el('div','agst',[world]);stage.setAttribute('aria-hidden','true');
  const q=el('div','agq');
  const cap=el('div','agcap');
  const said=el('div','agsaid');said.setAttribute('aria-live','polite');
  const act=btn('',true);act.classList.add('agact');
  const alt=el('button','btn agalt','');alt.type='button';
  const fine=el('p','fine',AG.demo);
  box.append(lede,rail,el('div','agsw',[stage,q]),cap,said,el('div','agbtns',[act,alt]),fine);
  const busy=(t)=>{act.disabled=true;act.hidden=false;act.replaceChildren(el('span','ring'),t);alt.hidden=true};
  const ready=(t,f)=>{act.disabled=false;act.replaceChildren(t);act.onclick=f;act.hidden=false};
  const fail=(j,e)=>{said.replaceChildren(note(e&&e.name==='NotAllowedError'?AG.cancelled:e&&(e.name==='NotSupportedError'||e.name==='SecurityError'||e.message==='not P-256')?AG.noPasskey:words(j||{},AG.failed)))};
  const keep=(k,c)=>{G.cards[k]=c;save()};
  const answerCard=(k,j)=>{const a=j.answer||{};const kind=a.ok?a.decision:(a.code==='replayed'||a.code==='needs_cfo'?a.code:'other');
    keep(k,{kind,amount:j.request&&typeof j.request.amount_cents==='number'?j.request.amount_cents:null,left:typeof a.left_today_cents==='number'?a.left_today_cents:null,
      facts:[[AG.facts.left,typeof a.left_today_cents==='number'?cents(a.left_today_cents):null],[AG.facts.sha,short(a.request_sha256||(a.charge&&a.charge.request_sha256))],[AG.facts.ask,a.ask_id?short(a.ask_id):null],['A2A',j.a2a?j.a2a.method+' · '+j.a2a.skill:null],[kind==='other'?a.code:'',kind==='other'?a.reason:null]],raw:j})};
  // The stage as the answers say: the stage shown (the one just answered while its verdict lands, else the current
  // one), its verdict, the request's amount, the meter from "left today".
  let view=null;
  function paint(){
    const at=view===null?Math.min(G.at,6):view,k=ORDER[at],c=G.cards[k]||null,now=Math.min(G.at,7);
    stage.dataset.at=String(at);stage.dataset.res=c?c.kind:'';stage.dataset.first=G.first?'1':'';
    rail.querySelectorAll('li').forEach((li,i)=>{li.className=i<now?'done':i===now?'now':'';if(i===now)li.setAttribute('aria-current','step');else li.removeAttribute('aria-current')});
    const req=at>=3?(G.cards.once||G.cards.over):(G.cards.again||G.cards.within);
    pk.querySelector('.ag-pka').textContent=req&&req.amount!==null&&req.amount!==undefined?cents(req.amount):at>=3?F.over:F.within;
    let left=null;for(const kk of ['once','again','within'])if(left===null&&G.cards[kk]&&G.cards[kk].left!==null&&G.cards[kk].left!==undefined)left=G.cards[kk].left;
    meter.querySelector('.ag-mv').textContent=left===null?F.day:cents(left);
    mfill.style.setProperty('--m',left===null?'0':String(Math.max(0,Math.min(1,1-left/AG.fig.per_day_cents))));
    stamp.querySelector('b').textContent=AG.verdict[(G.cards.again&&G.cards.again.kind)||'replayed']||AG.verdict.other;
    ask.querySelector('b').textContent=AG.verdict.needs_cfo;
    const end=G.cards.once;rcpt.querySelector('.agr-h span').textContent=end?AG.verdict[end.kind]||AG.verdict.other:'';
    const dl=rcpt.querySelector('dl');dl.replaceChildren(...(end?end.facts.filter((f)=>f[1]).slice(0,3).map(([a,b])=>el('div','',[el('dt','',a),el('dd','',String(b))])):[]));
  }
  // The caption under the stage: the stage's number, title and line, the server's facts, the answer folded.
  function caption(){
    const at=view===null?Math.min(G.at,6):view,k=ORDER[at],T=AG.steps[k],c=G.cards[k];
    const kids=[el('p','agc-n',String(at+1).padStart(2,'0')+' / 07'),el('h2','agc-t',accent(T.title)),el('p','agc-l',fill(T.line,F))];
    if(c){const dl=el('dl','agf');for(const [a,b] of c.facts)if(b!==null&&b!==undefined&&b!=='')dl.append(el('div','',[el('dt','',a),el('dd','',String(b))]));
      kids.push(el('p','agv'+(c.kind==='replayed'||c.kind==='other'?' bad':''),[el('span','agd'),AG.verdict[c.kind]||AG.verdict.other]),dl,el('details','agraw',[el('summary','',AG.answer),el('pre','',JSON.stringify(c.raw,null,2))]))}
    cap.replaceChildren(...kids);
  }
  function draw(){view=null;clearTimeout(agTimer);clearTimeout(agPollTimer);alt.hidden=true;q.replaceChildren();q.hidden=true;paint();caption();next()}
  async function pay(kind,k,nextAt){agRunning=true;busy(AG.working);const r=await api('POST','/v1/try/agents/pay',{kind});agRunning=false;if(!box.isConnected)return;if(r.status!==200){fail(r.json);return ready(AG.failed,()=>{said.replaceChildren();draw()})}
    G[kind]={request:r.json.request,signature:r.json.signature};if(kind==='over'&&r.json.answer){G.ask=r.json.answer.ask_id||null;G.reqSha=r.json.answer.request_sha256||null}
    answerCard(k,r.json);G.at=nextAt;save();hold(ORDER.indexOf(k))}
  async function again(which,k,nextAt){agRunning=true;busy(AG.working);const s=G[which];const r=await api('POST','/v1/try/agents/pay/again',{request:s.request,signature:s.signature});agRunning=false;if(!box.isConnected)return;if(r.status!==200){fail(r.json);return ready(AG.failed,()=>{said.replaceChildren();draw()})}
    answerCard(k,r.json);G.at=nextAt;save();hold(ORDER.indexOf(k))}
  // An answer stays on its stage a moment (the verdict lands) before the camera moves on; sooner under reduced motion.
  function hold(i){view=i;paint();caption();act.hidden=true;alt.hidden=true;said.replaceChildren();agTimer=setTimeout(()=>{if(box.isConnected)draw()},agCalm()?900:3200)}
  // The CFO's approval of the ask (as: cfo): two people by default, so first_approved; under the CFO-alone rule, approved.
  async function approveCfo(){said.replaceChildren();busy(AG.waiting);let a;try{a=await signWith(G.cfo.credential_id,await approvalChallenge(G.reqSha))}catch(e){fail(null,e);return draw()}
    busy(AG.working);const r=await api('POST','/v1/try/agents/asks/'+encodeURIComponent(G.ask)+'/approve',{as:'cfo',credential_id:G.cfo.credential_id,assertion:a});
    if(r.status!==200){fail(r.json);return draw()}
    const alone=r.json.rule==='cfo_alone';
    keep(G.at===4?'approve':'second',{kind:r.json.status,facts:[[AG.facts.ask,short(r.json.ask_id)],[AG.facts.sha,short(r.json.request_sha256)],[AG.facts.rule,alone&&G.alone?G.alone.line:null]],raw:r.json});
    const was=G.at;G.first=true;G.at=r.json.status==='approved'?6:5;save();hold(was)}
  // The second approver: an invite for another device (a link and its QR code), waited for; or one passkey.
  async function invite(){busy(AG.working);const r=await api('POST','/v1/try/agents/asks/'+encodeURIComponent(G.ask)+'/invite',{});
    if(r.status!==201){fail(r.json);return draw()}
    G.invite={url:r.json.url,qr:r.json.qr,expires_at:r.json.expires_at};save();draw()}
  function poll(){agPollTimer=setTimeout(async()=>{if(!box.isConnected||G.at!==5)return;if(document.hidden)return poll();
    const r=await api('GET','/v1/try/agents');if(!box.isConnected||G.at!==5)return;
    const a=r.status===200&&Array.isArray(r.json.asks)?r.json.asks.find((x)=>x.id===G.ask):null;
    if(a&&a.status==='approved'){keep('second',{kind:'approved',facts:[[AG.facts.ask,short(a.id)],[AG.facts.status,a.status]],raw:a});G.invite=null;G.at=6;save();q.hidden=true;return hold(5)}
    poll()},2500)}
  function secondStage(){
    const I=G.invite,B=AG.buttons;
    if(G.alone){
      q.hidden=false;q.replaceChildren(el('div','agq-in agq-alone',[el('p','agq-rule',[icon('shield-check',16),G.alone.line]),el('p','agq-honest',AG.second)]));
      return ready(B.aloneSign,approveCfo);
    }
    if(!I||Date.parse(I.expires_at)<=Date.now())return invite();
    const ends=new Date(I.expires_at);const hm=String(ends.getHours()).padStart(2,'0')+':'+String(ends.getMinutes()).padStart(2,'0');
    const link=el('a','agq-link',I.url.replace(/^https?:\/\//,'').replace(/\.[A-Za-z0-9_-]{43}$/,'.…'));link.href=I.url;link.target='_blank';link.rel='noopener';
    const re=el('button','link agq-new',[icon('arrow-right',14),B.invite]);re.type='button';re.addEventListener('click',()=>{G.invite=null;save();invite()});
    q.hidden=false;q.replaceChildren(el('div','agq-in',[el('div','agq-code',qrOf(I.qr,I.url)),el('div','agq-w',[el('p','agq-h',AG.scan),link,el('p','agq-wait',[el('span','agq-dot'),AG.waitingSecond]),
      el('dl','agf',[el('div','',[el('dt','',AG.facts.expires),el('dd','',hm)])]),re,el('p','agq-honest',AG.second)])]));
    act.hidden=true;
    alt.hidden=false;alt.replaceChildren(AG.buttons.alone);alt.onclick=async()=>{alt.disabled=true;const r=await api('POST','/v1/try/agents/rule',{asks:'cfo_alone'});alt.disabled=false;
      if(r.status!==200){fail(r.json);return}G.alone={line:r.json.line};save();draw()};
    said.replaceChildren(el('p','agnote',AG.aloneLine));
    poll();
  }
  function next(){
    const B=AG.buttons;
    if(G.at===0){
      if(!G.cfo)return ready(B.create,async()=>{said.replaceChildren();busy(AG.waiting);let k;try{k=await newPasskey('Test CFO (you)')}catch(e){fail(null,e);return draw()}
        busy(AG.working);const d=await api('POST','/v1/try/agents/passport/draft',k);
        if(d.status===409&&d.json.code==='already_issued'){G.at=1;save();return draw()}
        if(d.status!==200){fail(d.json);return draw()}
        G.cfo={credential_id:k.credential_id};G.draft={body:d.json.body,challenge:d.json.challenge,sha256:d.json.sha256};save();draw()});
      return ready(B.sign,async()=>{said.replaceChildren();busy(AG.waiting);let a;try{a=await signWith(G.cfo.credential_id,G.draft.challenge)}catch(e){fail(null,e);return draw()}
        busy(AG.working);const r=await api('POST','/v1/try/agents/passport',{body:G.draft.body,assertion:a});
        if(r.status!==201){G.cfo=null;G.draft=null;save();fail(r.json);return draw()}
        keep('passport',{kind:'issued',facts:[[AG.facts.passport,short(r.json.sha256)],[AG.facts.agent,r.json.agent]],raw:r.json});G.draft=null;G.at=1;save();hold(0)});
    }
    // Where nothing needs a passkey, the show plays on by itself: the agent pays, sends the copy, goes over the limit.
    if(AUTO[G.at]){
      const k=AUTO[G.at];busy(AG.working);act.disabled=true;
      if(agRunning)return;
      agTimer=setTimeout(()=>{if(!box.isConnected)return;
        if(k==='within')pay('within','within',2);else if(k==='again')again('within','again',3);else if(k==='over')pay('over','over',4);else again('over','once',7)},agCalm()?300:1500);
      return;
    }
    if(G.at===4)return ready(B.approveCfo,approveCfo);
    if(G.at===5)return secondStage();
    // Done: the company's Know Your Agent card for the passport, three chips, and the pilot's invitation.
    act.hidden=true;act.replaceChildren();
    api('GET','/v1/try/agents').then((r)=>{const k=r.status===200&&r.json.kya&&r.json.kya.body;if(!k||!box.isConnected)return;
      const rec=k.record||{};const p=k.passport||{};
      const dl=el('dl','agf',[[AG.facts.agent,k.agent&&k.agent.name],[AG.facts.owner,k.owner&&k.owner.company],[AG.facts.status,p.status],[AG.facts.record,typeof rec.payments==='number'?String(rec.payments):'']].filter((x)=>x[1]).map(([a,b])=>el('div','',[el('dt','',a),el('dd','',String(b))])));
      box.insertBefore(el('section','kya',[el('p','kya-h',accent(AG.kya)),dl,el('ul','chips',AG.chips.map((c)=>el('li','',c)))]),inv)});
    const inv=pilotInvite();box.insertBefore(inv,fine);
  }
  draw();
}});

// --- The second approver's own screen: another browser (a phone) from the QR code's link ---
// The link carries the test company, the ask and the one-time invite in its fragment (never sent to a server by the
// browser); it is read once, before the page takes the fragment out of the address bar (SECOND_LINK, tryPage.ts). Its
// calls go without any session: the server refuses the test CFO's session and the browser that made the invite.
const SK2='purser.try.second';
async function bare(method,path,body){
  let r;try{r=await fetch(path,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body),credentials:'same-origin'})}catch(e){return {status:0,json:{}}}
  let json={};try{json=await r.json()}catch(e){}
  return {status:r.status,json:json&&typeof json==='object'?json:{}};
}
function showSecond(){
  const h=el('h1','',accent(SA.heading));h.tabIndex=-1;
  const box=el('div','screen second ag2');
  $('#main').replaceChildren(h,box);
  drawSecond(box);h.focus();
}
async function drawSecond(box){
  const L=SECOND_LINK;
  const card=el('div','ag2-card');const said=el('div','agsaid');said.setAttribute('aria-live','polite');
  const act=btn('',true);act.classList.add('agact');const fine=el('p','fine',SA.honest);
  box.append(el('p','lede',SA.lede),card,said,act,fine);
  const busy=(t)=>{act.disabled=true;act.hidden=false;act.replaceChildren(el('span','ring'),t)};
  const ready=(t,f)=>{act.disabled=false;act.replaceChildren(t);act.onclick=f;act.hidden=false};
  const fail=(j,e)=>{said.replaceChildren(note(e&&e.name==='NotAllowedError'?AG.cancelled:e&&(e.name==='NotSupportedError'||e.name==='SecurityError'||e.message==='not P-256')?AG.noPasskey:words(j||{},AG.failed)))};
  if(!L||L.bad){act.hidden=true;said.replaceChildren(note(SA.missing));return}
  let st=null;try{st=JSON.parse(sessionStorage.getItem(SK2)||'null')}catch(e){}
  const keep=()=>{try{sessionStorage.setItem(SK2,JSON.stringify(st))}catch(e){}};
  if(!st||st.ask_id!==L.ask||st.tenant!==L.tenant){
    busy(SA.opening);
    const r=await bare('POST','/v1/try/second/open',{tenant:L.tenant,ask_id:L.ask,invite:L.invite});
    if(r.status!==200||!r.json.ask){act.hidden=true;fail(r.json);return}
    st={tenant:L.tenant,ask_id:L.ask,session:r.json.session,ends:r.json.session_expires_at,ask:r.json.ask,key:null,done:false};keep();
  }
  const A=st.ask,ends=new Date(st.ends);
  const row=(k,v)=>el('div','',[el('dt','',k),el('dd','',v)]);
  card.replaceChildren(el('div','ag2-amt',[icon('scan-face',22),el('b','',moneyOf(A.amount_cents,A.currency))]),
    el('dl','agf',[row(SA.facts.payee,String(A.payee)),row(SA.facts.sha,short(A.request_sha256)),row(SA.facts.ends,String(ends.getHours()).padStart(2,'0')+':'+String(ends.getMinutes()).padStart(2,'0'))]));
  function step(){
    if(st.done){act.hidden=true;card.classList.add('ok');said.replaceChildren(el('p','agv',[el('span','agd'),SA.done]));return}
    if(!st.key)return ready(SA.create,async()=>{said.replaceChildren();busy(AG.waiting);try{st.key=await newPasskey('Second approver (a test passkey)')}catch(e){fail(null,e);return step()}keep();step()});
    ready(SA.approve,async()=>{said.replaceChildren();busy(AG.waiting);let a;try{a=await signWith(st.key.credential_id,A.challenge)}catch(e){fail(null,e);return step()}
      busy(AG.working);
      const r=await bare('POST','/v1/try/second/approve',{tenant:st.tenant,ask_id:st.ask_id,session:st.session,credential_id:st.key.credential_id,x:st.key.x,y:st.key.y,assertion:a});
      if(r.status!==200){fail(r.json);if(r.json.code==='passkey_used'||r.json.code==='cfo_passkey'){st.key=null;keep()}return step()}
      st.done=true;keep();step()});
  }
  step();
}
`;

export const AGENTS_CSS = `
/* The look (12 Dec 2026; docs/design/site-motion-direction.md): thin type, one italic accent word, glass, Purser's own blues. */
:root #main h1 { font-weight: 300 !important; letter-spacing: -.035em; }
#main h1 em, .inv-line em, .kya-h em, .agc-t em { font-style: italic; font-weight: 300; color: #a8c6ff; padding-right: .04em; }
#main .lede { font-weight: 300; }

/* Agent to agent, the show (13 Dec 2026): wider than the run's card, the stage first. */
body:has(#main .screen.ag2s) main#main { max-width: 1120px !important; }
.ag2s .lede { margin: 0 0 14px; color: var(--muted); }
ol.agr { list-style: none; margin: 0 0 14px; padding: 0; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 8px; }
ol.agr li { display: grid; gap: 7px; min-width: 0; font-size: 12px; color: var(--faint); transition: color .4s ease; }
.agr-b { position: relative; height: 3px; border-radius: 3px; overflow: hidden; background: rgba(168,198,255,.12); }
.agr-f { position: absolute; inset: 0; transform-origin: 0 50%; transform: scaleX(0); background: linear-gradient(90deg, #5996f9, #a8c6ff); box-shadow: 0 0 10px rgba(110,160,255,.8); transition: transform .9s cubic-bezier(.2,.7,.2,1); }
ol.agr li.done .agr-f { transform: none; opacity: .6; } ol.agr li.now .agr-f { transform: scaleX(.5); }
ol.agr li.now { color: var(--text); }
.agr-l { display: flex; gap: 6px; min-width: 0; line-height: 1.3; } .agr-n { font: 500 10.5px/1.3 var(--mono, ui-monospace, monospace); color: #6ea0ff; } .agr-t { min-width: 0; }
/* The stage: a world the camera moves over (transform only). */
.agsw { position: relative; }
.agst { position: relative; height: clamp(320px, 52vh, 520px); border-radius: 26px; overflow: hidden; isolation: isolate; border: 1px solid rgba(124,196,255,.18);
  background: radial-gradient(120% 90% at 80% -10%, rgba(110,160,255,.22), transparent 60%), radial-gradient(90% 80% at 0% 110%, rgba(30,58,110,.8), transparent 70%), linear-gradient(180deg, #06112a, #020814);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.06), 0 60px 120px -60px rgba(80,140,255,.55); }
.agw { position: absolute; inset: 0; transform-origin: 50% 50%; transition: transform 1.4s cubic-bezier(.65,0,.25,1), opacity .8s ease; }
.agst[data-at="0"] .agw { transform: scale(1.1) translate(0, -2%); }
.agst[data-at="2"] .agw { transform: scale(1.22) translate(-17%, 2%); }
.agst[data-at="3"] .agw { transform: scale(1.12) translate(-6%, 0); }
.agst[data-at="4"] .agw { transform: scale(1.12) translate(0, 4%); }
.agst[data-at="5"] .agw { transform: scale(.94); opacity: .35; }
.agw-grid { position: absolute; inset: -10%; pointer-events: none; opacity: .55; background-image: radial-gradient(circle, rgba(124,196,255,.2) 1px, transparent 1.3px); background-size: 26px 26px;
  -webkit-mask-image: radial-gradient(70% 60% at 50% 50%, #000, transparent 80%); mask-image: radial-gradient(70% 60% at 50% 50%, #000, transparent 80%); }
svg.ag-strand { position: absolute; left: 0; right: 0; top: 22%; width: 100%; height: 50%; fill: none; overflow: visible; }
.ag-strand path { stroke: url(#ag-g); stroke-linecap: round; } .ag-strand .k0 { stroke-width: 44; opacity: .1; } .ag-strand .k1 { stroke-width: 14; opacity: .3; } .ag-strand .k2 { stroke-width: 3.2; opacity: .95; }
.ag-strand .k3 { stroke: #fff; stroke-width: 3.2; stroke-dasharray: 70 1200; opacity: .9; }
.ag-node { position: absolute; top: 30%; display: grid; justify-items: center; gap: 8px; width: 140px; z-index: 2; }
.ag-you { left: 3%; } .ag-shop { right: 3%; }
.ag-node { transition: opacity .8s ease; } .agst[data-at="4"] .ag-node, .agst[data-at="5"] .ag-node { opacity: .3; }
.ag-mk { width: 84px; height: 84px; border-radius: 26px; display: grid; place-items: center; color: #fff; background: radial-gradient(circle at 30% 25%, #2a4f8f, #071226 75%); border: 1px solid rgba(168,198,255,.45); box-shadow: 0 0 0 8px rgba(110,160,255,.08), 0 0 60px -6px rgba(110,160,255,.9); }
.ag-nl { font-size: 13.5px; color: var(--muted); white-space: nowrap; }
.ag-pass { position: absolute; left: 50%; top: 52%; z-index: 3; display: grid; gap: 10px; padding: 16px 18px; border-radius: 20px; min-width: 300px; border: 1px solid rgba(168,198,255,.45);
  background: linear-gradient(160deg, rgba(30,58,110,.95), rgba(6,16,36,.97)); box-shadow: 0 30px 70px -24px rgba(110,160,255,.65); transform: translate(-50%, 0); transition: transform 1.2s cubic-bezier(.65,0,.25,1), opacity .8s ease; }
.agst:not([data-at="0"]) .ag-pass { transform: translate(-50%, 24px) scale(.9); opacity: 0; visibility: hidden; transition: transform .8s ease, opacity .6s ease, visibility 0s linear .6s; }
.agp-h { display: inline-flex; align-items: center; gap: 8px; font: 500 11.5px/1 var(--mono, ui-monospace, monospace); letter-spacing: .14em; text-transform: uppercase; color: #a8c6ff; }
.agp-ls { display: grid; grid-template-columns: repeat(3, auto); gap: 18px; } .agp-l { display: grid; gap: 4px; } .agp-l small { font-size: 11.5px; color: var(--faint); } .agp-l b { font-weight: 300; font-size: 19px; font-variant-numeric: tabular-nums; }
.agp-seal { display: inline-flex; align-items: center; gap: 8px; font: 500 11px/1 var(--mono, ui-monospace, monospace); letter-spacing: .06em; color: var(--muted); opacity: .35; transition: opacity .6s ease; }
.agp-seal i { width: 14px; height: 14px; border-radius: 50%; border: 1.5px solid #a8c6ff; }
.agst[data-res="issued"] .agp-seal, .agst:not([data-at="0"]) .agp-seal { opacity: 1; color: #fff; } .agst[data-res="issued"] .agp-seal i { background: #a8c6ff; box-shadow: 0 0 12px rgba(110,160,255,.9); }
ul.ag-checks { list-style: none; margin: 0; padding: 0; position: absolute; right: 4%; top: 62%; display: grid; gap: 6px; z-index: 3; }
ul.ag-checks li { display: inline-flex; align-items: center; gap: 8px; font-size: 13.5px; color: var(--muted); opacity: 0; transform: translateX(8px); transition: opacity .3s ease, transform .3s ease; }
.ag-checks .ck { width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; color: #04112a; background: #a8c6ff; box-shadow: 0 0 12px rgba(110,160,255,.8); }
.agst[data-at="1"][data-res="within"] ul.ag-checks li, .agst[data-at="6"][data-res="cfo_approved"] ul.ag-checks li { opacity: 1; transform: none; color: var(--text); transition-delay: calc(.2s + var(--i) * .35s); }
.agst[data-at="3"][data-res="needs_cfo"] ul.ag-checks li:not(:last-child) { opacity: 1; transform: none; color: var(--text); transition-delay: calc(.2s + var(--i) * .35s); }
.ag-gate { position: absolute; left: 62%; top: 16%; height: 58%; width: 0; z-index: 2; opacity: .35; transition: opacity .6s ease; }
.ag-bar { position: absolute; left: -2px; top: 0; bottom: 0; width: 4px; border-radius: 4px; background: linear-gradient(180deg, transparent, #fff 30%, #a8c6ff 70%, transparent); box-shadow: 0 0 22px 4px rgba(168,198,255,.6); transform-origin: 50% 50%; transition: transform .8s cubic-bezier(.65,0,.25,1); }
.ag-gl { position: absolute; left: 14px; top: 0; display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; border-radius: 999px; white-space: nowrap; font: 500 11px/1 var(--mono, ui-monospace, monospace); letter-spacing: .1em; text-transform: uppercase; color: #fff; border: 1px solid rgba(168,198,255,.5); background: rgba(4,12,30,.9); }
.agst[data-at="4"] .ag-gate, .agst[data-at="3"] .ag-gate, .agst[data-at="5"] .ag-gate { opacity: 1; }
.agst[data-at="6"][data-res="cfo_approved"] .ag-bar { transform: scaleY(.15); transition-delay: .2s; } .agst[data-at="6"] .ag-gate { opacity: 1; }
.ag-pk { position: absolute; left: 16%; top: 33%; z-index: 4; display: inline-flex; align-items: center; gap: 8px; padding: 9px 15px; border-radius: 999px; font-size: 14px; white-space: nowrap; color: var(--text);
  border: 1px solid rgba(168,198,255,.6); background: rgba(4,12,30,.92); box-shadow: 0 0 34px -2px rgba(110,160,255,.85); transform: translate(-50%, -50%); opacity: 0; }
.ag-pk .i { color: #a8c6ff; } .ag-pk b { font-weight: 500; font-variant-numeric: tabular-nums; }
.agst[data-at="4"] .ag-pk, .agst[data-at="5"] .ag-pk, .agst[data-at="6"][data-res=""] .ag-pk { opacity: 1; left: 56%; top: 30%; }
.agst[data-res=""]:is([data-at="1"], [data-at="2"], [data-at="3"]) .ag-pk { opacity: 1; }
.ag-stamp, .ag-ask { position: absolute; z-index: 5; display: inline-flex; align-items: center; gap: 8px; padding: 9px 15px; border-radius: 14px; font-size: 14px; white-space: nowrap; opacity: 0; transform: scale(1.4); transition: opacity .3s ease, transform .5s cubic-bezier(.2,1.4,.3,1); }
.ag-stamp { right: 6%; top: 18%; color: #ffd0d1; border: 1px solid rgba(255,107,112,.6); background: rgba(40,8,14,.9); }
.ag-stamp b, .ag-ask b { font-weight: 500; }
.agst[data-at="2"][data-res="replayed"] .ag-stamp { opacity: 1; transform: rotate(-4deg); transition-delay: 1.4s; }
.ag-ask { left: 50%; top: 62%; color: #fff; border: 1px solid rgba(168,198,255,.6); background: rgba(14,32,70,.95); box-shadow: 0 20px 50px -20px rgba(110,160,255,.8); }
.agst[data-at="3"][data-res="needs_cfo"] .ag-ask { opacity: 1; transform: translate(-50%, 0); transition-delay: 2.2s; } .agst[data-at="4"] .ag-ask { opacity: 1; transform: translate(-50%, 0); }
.ag-meter { position: absolute; left: 8%; right: 8%; bottom: 7%; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 16px; align-items: center; font-size: 13.5px; color: var(--muted); z-index: 2; }
.ag-ml b { font-weight: 500; color: var(--text); font-variant-numeric: tabular-nums; }
.ag-mt { position: relative; height: 10px; border-radius: 10px; background: rgba(168,198,255,.1); }
.ag-mf { position: absolute; inset: 0; border-radius: 10px; transform-origin: 0 50%; transform: scaleX(var(--m, 0)); background: linear-gradient(90deg, #1e3a6e, #6ea0ff 55%, #a8c6ff); box-shadow: 0 0 16px rgba(110,160,255,.6); transition: transform 1.4s cubic-bezier(.4,0,.2,1) .8s; }
.ag-phone { position: absolute; left: 74%; top: 6%; z-index: 6; visibility: hidden; width: 170px; height: 220px; margin-left: -85px; display: grid; justify-items: center; align-content: center; gap: 10px; border-radius: 34px;
  border: 1px solid rgba(168,198,255,.5); background: linear-gradient(180deg, #0b1a33, #030a1a); box-shadow: 0 40px 80px -30px rgba(110,160,255,.8), inset 0 1px 0 rgba(255,255,255,.08); opacity: 0; transition: opacity .8s ease, transform 1.2s cubic-bezier(.65,0,.25,1); }
.ag-phone { transform: translateY(-24px) scale(.94); } .agst[data-at="4"] .ag-phone { opacity: 1; visibility: visible; transform: none; transition-delay: .6s; }
.ag-notch { position: absolute; top: 12px; width: 50px; height: 5px; border-radius: 5px; background: rgba(168,198,255,.2); }
.ag-phone b { font-size: 16px; font-weight: 400; } .ag-phone small { font: 10.5px/1 var(--mono, ui-monospace, monospace); letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
.ag-ring { position: relative; width: 84px; height: 84px; display: grid; place-items: center; color: #fff; }
svg.ag-rs { position: absolute; inset: 0; width: 100%; height: 100%; fill: none; }
.ag-rs circle { stroke-width: 3; transform-origin: 60px 60px; } .ag-rs .r0 { stroke: rgba(168,198,255,.15); } .ag-rs .r1 { stroke: #a8c6ff; stroke-dasharray: 60 280; stroke-linecap: round; }
.ag-rs .r2 { stroke: #fff; stroke-dasharray: 100; stroke-dashoffset: 100; stroke-linecap: round; transform: rotate(-90deg); transition: stroke-dashoffset 1.4s cubic-bezier(.6,0,.2,1); }
.agst[data-first="1"] .ag-rs .r2 { stroke-dashoffset: 0; }
.ag-rcpt { position: absolute; left: 50%; top: 50%; z-index: 6; display: grid; gap: 10px; min-width: 320px; padding: 18px 20px; border-radius: 20px; border: 1px solid rgba(168,198,255,.55);
  background: linear-gradient(160deg, rgba(30,58,110,.96), rgba(6,16,36,.98)); box-shadow: 0 40px 90px -30px rgba(110,160,255,.8); opacity: 0; transform: translate(-50%, -30%) scale(.92); transition: opacity .8s ease, transform 1s cubic-bezier(.2,.7,.2,1); }
.agst[data-at="6"][data-res="cfo_approved"] .ag-rcpt { opacity: 1; transform: translate(-50%, -50%); transition-delay: 2.2s; }
.agr-h { display: inline-flex; align-items: center; gap: 8px; font-size: 16px; color: #fff; } .agr-h .i { color: #a8c6ff; }
/* The second approver over the stage: the QR code, its link, waiting; or the CFO alone. */
.agq { position: absolute; inset: 0; z-index: 10; display: grid; place-items: center; padding: 16px; }
.agq[hidden] { display: none; }
.agq-in { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 24px; align-items: center; max-width: 720px; padding: 22px; border-radius: 24px; border: 1px solid rgba(168,198,255,.4);
  background: rgba(4,12,30,.86); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); box-shadow: 0 40px 90px -30px rgba(110,160,255,.7); animation: agin .6s cubic-bezier(.2,.7,.2,1) both; }
.agq-alone { grid-template-columns: minmax(0, 1fr); text-align: center; }
.agq-code { width: clamp(150px, 22vw, 220px); padding: 12px; border-radius: 18px; background: #fff; } .agq-code svg { display: block; width: 100%; height: auto; }
.agq-w { display: grid; gap: 8px; min-width: 0; } .agq-h { margin: 0; font-size: 17px; font-weight: 400; }
.agq-link { font: 12.5px/1.4 var(--mono, ui-monospace, monospace); color: #a8c6ff; overflow-wrap: anywhere; }
.agq-wait { margin: 4px 0 0; display: inline-flex; align-items: center; gap: 8px; font-size: 14px; color: var(--text); }
.agq-dot { width: 9px; height: 9px; border-radius: 50%; background: #6ea0ff; box-shadow: 0 0 12px rgba(110,160,255,.9); }
.agq-new { justify-self: start; display: inline-flex; align-items: center; gap: 6px; font-size: 13px; min-height: 36px; }
.agq-honest { margin: 4px 0 0; font-size: 12.5px; line-height: 1.45; color: var(--faint); }
.agq-rule { margin: 0; display: inline-flex; align-items: center; justify-content: center; gap: 8px; font-size: 16px; color: #fff; } .agq-rule .i { color: #a8c6ff; }
/* The caption under the stage, the server's facts and its answer. */
.agcap { margin: 16px 0 0; display: grid; gap: 4px; animation: agin .5s cubic-bezier(.2,.7,.2,1) both; }
.agc-n { margin: 0; font: 500 11.5px/1 var(--mono, ui-monospace, monospace); letter-spacing: .16em; color: #6ea0ff; }
h2.agc-t { margin: 4px 0 0; font-size: clamp(26px, 3vw, 38px); font-weight: 300; letter-spacing: -.03em; line-height: 1.08; }
.agc-l { margin: 2px 0 6px; font-size: 16px; font-weight: 300; color: var(--muted); }
.agv { margin: 4px 0 2px; display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 500; }
.agd { width: 8px; height: 8px; border-radius: 50%; background: #6ea0ff; box-shadow: 0 0 10px rgba(110,160,255,.9); flex: none; }
.agv.bad { color: var(--bad); } .agv.bad .agd { background: var(--bad); box-shadow: none; }
.agf { margin: 0; display: grid; gap: 3px; font-size: 13px; }
.agf div { display: flex; gap: 10px; min-width: 0; } .agf dt { color: var(--faint); flex: none; width: 6.5em; font-weight: 300; } .agf dd { margin: 0; overflow-wrap: anywhere; min-width: 0; font-variant-numeric: tabular-nums; }
.agraw { margin: 4px 0 0; padding: 0; border: 0; background: none; } .agraw:not([open]) pre { display: none; } .agraw summary { cursor: pointer; font-size: 12.5px; color: #a8c6ff; } .agraw pre { margin: 6px 0 0; max-height: 220px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: 11.5px/1.45 var(--mono, ui-monospace, monospace); color: var(--muted); }
.agsaid .agnote { margin: 10px 0 0; font-size: 13.5px; font-weight: 300; color: var(--muted); }
.agbtns { display: grid; gap: 10px; margin-top: 14px; }
.ag2s .agact, .ag2 .agact { width: 100%; min-height: 60px; font-size: 17px; justify-content: center; } .agact[hidden], .agalt[hidden] { display: none !important; }
.ag2s .agalt { width: 100%; min-height: 50px; justify-content: center; border-radius: 999px; }
.agact .ring { width: 14px; height: 14px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; margin-right: 8px; animation: spin .8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes agin { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
/* The motion: the request travels, the light runs the strand, the marks breathe, the ring scans. */
@media (prefers-reduced-motion: no-preference) {
  .agst[data-at="1"][data-res="within"] .ag-pk, .agst[data-at="2"][data-res="replayed"] .ag-pk, .agst[data-at="6"][data-res="cfo_approved"] .ag-pk { animation: ag-travel 2.4s cubic-bezier(.5,0,.3,1) .3s both; }
  .agst[data-res=""]:is([data-at="1"], [data-at="2"], [data-at="3"]) .ag-pk { animation: ag-wait 1.6s ease-in-out infinite; }
  .agst[data-at="3"][data-res="needs_cfo"] .ag-pk { animation: ag-stop 2.4s cubic-bezier(.5,0,.3,1) both; }
  .ag-strand .k3 { animation: ag-flow 3s linear infinite; }
  .ag-mk { animation: ag-breathe 3.6s ease-in-out infinite; } .ag-shop .ag-mk { animation-delay: 1.8s; }
  .ag-rs .r1 { animation: ag-spin 1.8s linear infinite; }
  .agq-dot { animation: ag-pulse 1.4s ease-in-out infinite; }
}
@keyframes ag-travel { 0% { opacity: 0; left: 16%; top: 33%; } 12% { opacity: 1; } 50% { top: 26%; } 84% { opacity: 1; left: 84%; top: 33%; } 100% { opacity: 0; left: 86%; top: 33%; } }
@keyframes ag-stop { 0% { opacity: 0; left: 16%; top: 33%; } 12% { opacity: 1; } 55% { top: 26%; } 78% { left: 56%; top: 30%; } 85% { left: 53%; } 92% { left: 56%; } 100% { opacity: 1; left: 56%; top: 30%; } }
@keyframes ag-wait { 0%, 100% { opacity: .4; left: 16%; top: 33%; } 50% { opacity: 1; left: 18%; top: 31%; } }
@keyframes ag-flow { from { stroke-dashoffset: 1270; } to { stroke-dashoffset: 0; } }
@keyframes ag-breathe { 0%, 100% { box-shadow: 0 0 0 8px rgba(110,160,255,.06), 0 0 40px -8px rgba(110,160,255,.6); } 50% { box-shadow: 0 0 0 12px rgba(110,160,255,.12), 0 0 70px -2px rgba(110,160,255,.95); } }
@keyframes ag-spin { to { transform: rotate(360deg); } }
@keyframes ag-pulse { 0%, 100% { opacity: .4; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .agw, .ag-pass, .ag-mf, .ag-phone, .ag-rcpt, .ag-stamp, .ag-ask, ul.ag-checks li, .ag-gate, .ag-bar, .agr-f, .ag-rs .r2 { transition: none !important; } .agcap, .agq-in { animation: none; } .agact .ring { animation: none; }
  .agst[data-res]:not([data-res=""]):is([data-at="1"], [data-at="2"], [data-at="6"]) .ag-pk { opacity: 1; left: 84%; } .agst[data-at="3"][data-res="needs_cfo"] .ag-pk { opacity: 1; left: 56%; top: 30%; } }
/* The second approver's own screen. */
.ag2-card { margin: 8px 0 0; display: grid; gap: 10px; padding: 18px; border-radius: 20px; border: 1px solid rgba(168,198,255,.35); background: linear-gradient(160deg, rgba(30,58,110,.6), rgba(6,16,36,.7)); }
.ag2-amt { display: inline-flex; align-items: center; gap: 10px; color: #a8c6ff; } .ag2-amt b { font-size: 30px; font-weight: 300; color: var(--text); font-variant-numeric: tabular-nums; }
.ag2-card.ok { border-color: #a8c6ff; box-shadow: 0 0 40px -10px rgba(110,160,255,.8); }
.ag2 .fine { margin-top: 14px; }
.kya { margin: 22px 0 0; padding: 16px; border-radius: 18px; border: 1px solid var(--glass-line); background: var(--glass); box-shadow: var(--hi); }
.kya-h { margin: 0 0 8px; font-size: 18px; font-weight: 300; }
.chips { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.chips li { font-size: 12px; padding: 4px 10px; border-radius: 999px; border: 1px solid var(--glass-line); color: var(--muted); }
/* The end of both demos: one invitation. */
.invite { margin: 26px 0 8px; padding: 20px; border-radius: 20px; text-align: center; border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent); background: radial-gradient(120% 140% at 50% 0%, color-mix(in srgb, var(--accent) 14%, transparent), transparent 70%), var(--glass); box-shadow: var(--hi), 0 22px 50px -32px var(--glow); }
.inv-line { margin: 0 0 12px; font-size: 20px; font-weight: 300; letter-spacing: -.015em; }
.invite .pilotgo { display: inline-flex; align-items: center; gap: 8px; text-decoration: none; }
/* A phone: the stage shorter, the rail's words only for the current stage, the QR panel stacked. */
@media (max-width: 640px) {
  ol.agr { display: flex; gap: 4px; } ol.agr li { flex: 1 1 0; } ol.agr li.now { flex: 4 1 0; } ol.agr li .agr-l { display: none; } ol.agr li.now .agr-l { display: flex; }
  .agst { height: clamp(280px, 46vh, 380px); border-radius: 20px; }
  .ag-node { width: 92px; top: 28%; } .ag-mk { width: 54px; height: 54px; border-radius: 17px; } .ag-mk .i { width: 26px; height: 26px; } .ag-nl { font-size: 11.5px; }
  .ag-pass { min-width: 0; width: 82%; padding: 12px; } .agp-ls { gap: 10px; } .agp-l b { font-size: 15px; }
  ul.ag-checks { top: auto; bottom: 20%; right: 3%; } ul.ag-checks li { font-size: 12px; }
  .ag-pk { font-size: 12px; padding: 6px 11px; } .ag-gl { font-size: 10px; left: 8px; }
  .ag-meter { left: 5%; right: 5%; gap: 10px; font-size: 12px; } .ag-rcpt { min-width: 0; width: 86%; } .ag-phone { width: 120px; height: 160px; margin-left: -60px; left: 74%; }
  .agst[data-at="2"] .agw { transform: scale(1.12) translate(-14%, 2%); } .agst[data-at="4"] .agw { transform: scale(1.04); }
  .agq { place-items: start center; overflow: auto; padding: 8px; } .agq-in { grid-template-columns: minmax(0, 1fr); justify-items: center; text-align: center; gap: 8px; padding: 12px; } .agq-code { width: 120px; padding: 8px; } .agq-new { justify-self: center; } .agq-h { font-size: 14.5px; } .agq-honest { display: none; }
  .agst[data-at="6"] ul.ag-checks { display: none; }
}
`;

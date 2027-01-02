// The three pages of "Ask for the key" (./askKey.ts; what each state looks like: ./askKeyView.ts). Each is a page of Purser's own with one script
// and nothing else, so that it opens at once on a phone, and no other page may show it in a frame: the passkey is asked here and nowhere else.
//
//   /key          whoever asks. It uses the session this tab has from Purser (#/key leads here); without one it says to sign in
//   /key/a/<id>   whoever is asked, from the message they got or from Purser. It needs no sign-in: their passkey is the answer
//   /key/s/<id>   for everybody in the meeting: the two digits, and how it ended
//
// The page makes the sentence that is signed from the facts the server gives and from what the person typed and pressed (keySays, held equal to
// ./askKey.ts keyStatement by test/ask-key-page.test.ts), and derives the challenge itself under its own tag: a server that was taken over
// cannot hand it the hash of a payment.
import { ITS_ME_TAG } from "../../src/lib/challengeDomain.js";
import { KEY_CSS, KEY_VIEW_JS } from "./askKeyView.js";

const PATH = /^\/key(?:\/(a|s)\/([A-Za-z0-9_-]{16,300}))?\/?$/;
/** Which of the three, or null for another address. */
export function keyPageOf(pathname: string): { kind: "ask" | "answer" | "stage"; id: string } | null {
  const m = PATH.exec(pathname);
  return m ? { kind: m[1] === "a" ? "answer" : m[1] === "s" ? "stage" : "ask", id: m[2] ?? "" } : null;
}
export const keyPageCsp = (n: string): string => `default-src 'none'; script-src 'nonce-${n}'; style-src 'nonce-${n}'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'`;

/** What the page signs, word for word as the server makes it. */
export const KEY_SAYS_JS = `const keySays=(s,answer,code)=>JSON.stringify({purpose:'purser/its-me',says:'I am here. This approves and pays nothing.',company:s.company,check:s.check,asked_by:s.asked_by,asked_of:s.asked_of,asked_at:s.asked_at,ends_at:s.ends_at,answer,code});`;

/** For every page that shows a question, here and in the panel in Teams (cloud/node-host/azure/teamsCall.ts). It wants `IK` and a #ik. */
export const KEY_COMMON_JS = String.raw`
const root=document.getElementById('ik'),{W,el,go,link,h,p,steps}=IK,wait=(ms)=>new Promise((ok)=>setTimeout(ok,ms));
IK.setLang((()=>{try{const v=localStorage.getItem('purser.cloud.language');if(v)return v}catch(e){}return /^nl\b/i.test(navigator.language||'')?'nl':'en'})());
const ask=async(path,o)=>{const r=await fetch('/v1/its-me'+path,{...o,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',headers:{...(o&&o.body?{'content-type':'application/json'}:{}),...(o&&o.headers)}}),d=await r.json().catch(()=>null);return {status:r.status,d:d||{}}};
const said=()=>{const e=el('p','ik-said');e.setAttribute('role','status');e.setAttribute('aria-live','polite');e.say=(t,bad)=>{e.className='ik-said'+(bad?' bad':'');e.textContent=t;if(t)e.scrollIntoView({block:'nearest'})};return e};
${/* A question that is open is looked at every second and a half; its clock runs here in between, and never below what the server said. on(s): whether it is
     looked at after its end too, less often: "not me" can still come after no key did, and who was told of it is known a moment later. */""}
const follow=async(read,show,mine,on)=>{let end=0,box=null,was='',n=0;const t=setInterval(()=>{if(box&&box.tick)box.tick(end-performance.now())},1000);
  try{for(;;){let r=null;try{r=await read()}catch(e){}if(!mine())return;if(r&&r.status===200){const s=r.d;end=performance.now()+s.left_ms;const key=[s.state,!!s.warned,s.not_me].join();if(key!==was){was=key;n=0;box=show(s)}n++;if(s.state!=='open'){if(!on||!on(s,n))return;await wait(n<40?4000:30000);continue}}else if(r&&r.status!==429&&r.status<500){show(null,r.status);return}await wait(1500)}}finally{clearInterval(t)}};
`;
const WEB_JS = String.raw`
let S=null;try{const v=JSON.parse(sessionStorage.getItem('purser.cloud.session')||'null');S=v&&v.exp>Date.now()?v:null}catch(e){}
const mineGet=(path,o)=>ask(path,{...o,headers:{authorization:'Bearer '+(S?S.token:'')}}),HOME='/#/overview',OUT=(u)=>u,SHARE=(u)=>window.open(u,'_blank','noopener');
const signIn=()=>{IK.draw(root,'',[h(W('who_h')),p(W('who_p')),go(W('signin'),'/#/key')],{})};
`;
/** Whoever asks. Around it: mineGet(path, options), signIn(), HOME (where "back" goes, or null), OUT(a page of Purser's) and SHARE(the page for the meeting). */
export const KEY_ASK_JS = String.raw`
let turn=0;
function watch(s){const me=++turn;let amount=s.money?{amount:s.money.amount,currency:s.money.currency}:{},person=s.person_id;
  follow(()=>mineGet('/'+encodeURIComponent(s.id)),(x,status)=>{if(!x){if(status===401)signIn();else start();return null}
    if(x.not_me){start();return null}
    const press=(what)=>async()=>{try{await mineGet('/'+encodeURIComponent(s.id),{method:'POST',body:JSON.stringify({do:what})})}catch(e){}start()};
    const kids=x.state==='open'?[go(W('show'),()=>SHARE(x.stage),'not'),p(W('show_p')),link(W('take'),press('back'))]:x.state==='not_me'?[link(W('seen'),press('seen'))]:[x.state==='none'&&person?go(W('again'),(b)=>{b.disabled=true;put(person,x.person,amount,b)}):null,x.state==='none'?link(W('other'),start):null];
    return IK.state(root,x,{kids,back:HOME})},()=>me===turn,(x,n)=>x.state==='none'||(x.state==='not_me'&&!x.warned&&n<8))}
async function put(person,name,more,b,tell){const n=IK.first(name);let r=null;try{r=await mineGet('',{method:'POST',body:JSON.stringify({person,...more})})}catch(e){}
  if(r&&r.status===201){watch(r.d);return}if(r&&r.status===401){signIn();return}if(b)b.disabled=false;
  const t=W(r&&r.status===429?(r.d.code==='often_you'?'often_you':'often'):r&&r.status===409?'busy':'err',{n});if(tell)tell.say(t,true);else{const e=said();root.querySelector('.ik-in').append(e);e.say(t,true)}}
async function start(){const me=++turn;let r=null;try{r=await mineGet('')}catch(e){}if(me!==turn)return;if(!r||r.status!==200){if(r&&(r.status===401||r.status===404))return signIn();IK.draw(root,'',[h(W('who_h')),p(W('err')),go(W('again'),start)],{back:HOME});return}
  const D=r.d;if(D.asks){watch(D.asks);return}
  const sum=el('input');sum.id='ik-sum';sum.inputMode='decimal';sum.autocomplete='off';sum.maxLength=14;const note=said(),all=[];
  ${/* 48.000,00 and 48,000.00 and 48000: the last mark with one or two figures after it is the cents. */""}
  const typed=()=>{const v=sum.value.replace(/[^\d.,]/g,'');if(!v)return {};const m=/^(.*?)(?:[.,](\d{1,2}))?$/.exec(v),w=m[1].replace(/[.,]/g,'').replace(/^0+(?=\d)/,'');return w&&w.length<=9?{amount:w+(m[2]?'.'+m[2]:'')}:{}};
  const rows=D.people.map((x)=>{const b=el('button','ik-row',[el('span','',[W('ask',{n:x.name}),el('small','',W(x.role)+(x.same?' · '+W('same',{d:IK.day(x.since)}):''))]),IK.arrow()]);b.type='button';b.onclick=()=>{for(const y of all)y.disabled=true;note.say('');put(x.id,x.name,typed(),null,note).finally(()=>{for(const y of all)y.disabled=false})};all.push(b);return b});
  const label=el('label','',[W('money')+' ',el('small','',W('money_o'))]);label.htmlFor=sum.id;
  IK.draw(root,'',[h(W('who_h')),p(W('who_p')),D.asked?go(W('for_you',{n:IK.first(D.asked.by)})+' '+W('for_you_go'),OUT(D.asked.page)):null,rows.length?el('div','ik-list',rows):p(W('nobody'),'say'),note,rows.length&&D.amount?el('div','ik-f',[label,sum]):null],{back:HOME});
  ${/* Somebody may ask this person while the page is open: it says so by itself. */""}
  if(!D.asked)for(;;){await wait(4000);if(me!==turn)return;let n=null;try{n=await mineGet('')}catch(e){}if(me!==turn)return;if(n&&n.status===401)return signIn();if(n&&n.status===200&&(n.d.asked||n.d.asks)&&document.visibilityState==='visible'&&document.activeElement!==sum){start();return}}}
start();`;
export const KEY_STAGE_JS = String.raw`
follow(()=>ask('/stage/'+ID),(s)=>s?IK.state(root,s,{stage:true}):IK.draw(root,'',[h(W('gone')),p(W('gone_p'))],{}),()=>true,(s)=>s.state!=='over');`;
const ANSWER_JS = KEY_SAYS_JS + String.raw`
const TAG=${JSON.stringify(ITS_ME_TAG)},b64=(b)=>{let s='';for(const x of new Uint8Array(b))s+=String.fromCharCode(x);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')},sha=(b)=>crypto.subtle.digest('SHA-256',b);
const challenge=async(text)=>{const t=new TextEncoder().encode(TAG),d=new Uint8Array(await sha(new TextEncoder().encode(text))),u=new Uint8Array(t.length+d.length);u.set(t,0);u.set(d,t.length);return new Uint8Array(await sha(u))};
let busy=false,done=false;
const gone=()=>{done=true;IK.draw(root,'',[h(W('gone')),p(W('gone_p')),link(W('back'),'/')],{})};
function ended(s,mine){done=true;const n=IK.first(s.by);
  if(s.state==='here')return IK.draw(root,'well',[h(W(mine?'me':'over',{n}),'end'),p(W('me_p',{n}),'say')],{});
  if(s.state==='not_me'){const w=s.warned,all=w&&w.owners==='all',key=!w?'':w.asker?(all?'w_both':'w_asker'):w.owners==='all'||w.owners==='some'?'w_owners':'w_none';return IK.draw(root,'night stop',IK.two([h(W('me_no',{n}),'end'),p(W(s.why==='back'?'me_back':'me_no_p',{n}),'say')],[steps([W('me_2'),W('me_3')]),key?p(W(key,{n})):null,go(W('stop'),'/#/settings?at=estop','not')]),{})}
  if(!s.not_me)return IK.draw(root,'',[h(W('late'),'end'),p(W('late_p',{n}),'say')],{});
  ${/* No key came, and "that is not me" is still heard: for whoever opens the message later, which is how it goes when it was no colleague at all. */""}
  const note=said(),no=go(W('not'),()=>send(s,'not_me','',note,[no]));
  return IK.draw(root,'',[h(W('late_q',{n:s.by,t:IK.when(s.sign.asked_at)}),'q'),p(W('late_'+(s.why||'time'),{n}),'say'),no,note,p(W('late_me',{n}))],{})}
${/* The one thing that is signed here, for both answers. */""}
async function send(s,what,code,note,all,two){if(busy)return;const n=IK.first(s.by);busy=true;for(const b of all)b.disabled=true;note.say(W('key'));
  try{let k;try{k=await navigator.credentials.get({publicKey:{rpId:RP,challenge:await challenge(keySays(s.sign,what,code)),userVerification:'required',timeout:120000}})}catch(e){note.say(W('stopped'),true);return}
    const r=await ask('/answer/'+ID,{method:'POST',body:JSON.stringify({answer:what,code,credential_id:b64(k.rawId),assertion:{authenticatorData:b64(k.response.authenticatorData),clientDataJSON:b64(k.response.clientDataJSON),signature:b64(k.response.signature)}})});
    if(r.status===200){ended({...s,state:r.d.state,why:r.d.why,warned:r.d.warned},true);return}
    if(r.status===422&&r.d.left){note.say(W(r.d.left===1?'wrong1':'wrong',{k:r.d.left}),true);two.value='';two.focus();return}
    if(r.status===422||r.status===410||r.status===409){const x=await ask('/answer/'+ID);if(x.status===200)ended(x.d);else gone();return}
    note.say(W(r.status===401?'bad':'away',{n}),true)}
  catch(e){note.say(W('away',{n}),true)}finally{busy=false;for(const b of all)b.disabled=false}}
function question(s){const n=IK.first(s.by),two=el('input','two'),note=said(),label=el('label','',W('digits')),yes=go(W('yes'),()=>answer('here')),no=go(W('not'),()=>answer('not_me'),'not');
  two.id='ik-two';label.htmlFor=two.id;two.inputMode='numeric';two.pattern='[0-9]*';two.maxLength=2;two.autocomplete='off';two.oninput=()=>{two.value=two.value.replace(/\D/g,'');note.say('')};two.onkeydown=(e)=>{if(e.key==='Enter')answer('here')};
  const answer=(what)=>{const code=what==='here'?two.value:'';if(what==='here'&&!/^\d{2}$/.test(code)){note.say(W('two'),true);two.focus();return}send(s,what,code,note,[yes,no],two)};
  return IK.draw(root,'',[h(W('q',{n:s.by}),'q'),p(W('q_p')),el('div','ik-f',[label,two]),p(W('phoned'),'say'),yes,p(W('q_not')),note,el('hr'),p(W('not_p',{n}),'say'),no,p(W('nokey',{n}))],{})}
follow(()=>ask('/answer/'+ID),(s)=>{if(done)return null;if(!s){gone();return null}return s.state==='open'?question(s):busy?null:ended(s)},()=>!done);`;

/** The page. `rpId`: this cloud's relying party; `id`: of the address, letters, digits, - and _ alone. */
export function keyPage(n: string, o: { rpId: string; kind: "ask" | "answer" | "stage"; id: string; nl: boolean }): string {
  const js = `${KEY_VIEW_JS}const ID=${JSON.stringify(o.id)},RP=${JSON.stringify(o.rpId.replace(/[^a-z0-9.-]/gi, ""))};${KEY_COMMON_JS}${o.kind === "ask" ? WEB_JS + KEY_ASK_JS : o.kind === "stage" ? KEY_STAGE_JS : ANSWER_JS}`;
  return `<!doctype html><html lang="${o.nl ? "nl" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${o.nl ? "Vraag om de sleutel" : "Ask for the key"} · Purser</title><link rel="icon" href="/favicon.svg"><style nonce="${n}">${KEY_CSS}</style></head><body><div id="ik"></div><noscript><p>${o.nl ? "Deze pagina heeft JavaScript nodig om je passkey te vragen." : "This page needs JavaScript to ask your passkey."}</p></noscript><script nonce="${n}">${js}</script></body></html>`;
}

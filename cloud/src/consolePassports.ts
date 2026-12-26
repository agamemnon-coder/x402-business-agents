// Purser Cloud's agent passports page (#/passports, 12 Dec 2026; cloud/src/agentPassRoutes.ts, docs/security/agent-passport.md).
//
//   Asks       an agent's spend over its passport, waiting for the CFO. The page reads the request the agent signed,
//              works out its SHA-256 itself (RFC 8785 JCS, as src/lib/canonicalJson.ts) and refuses to sign when it is
//              not the ask's; the CFO's passkey signs SHA-256("purser/approve/v1" || that hash): exactly that request.
//   Passports  the company's passport register, each revocable by an owner or the CFO (13 Dec 2026: a table).
//   A2A        one passport's agent-to-agent activity (GET /v1/agents/passports/{id}/activity): its signed requests
//              reserved, each with the receipt the company signs (Ed25519 + ML-DSA-65, its key compared with the
//              company's published trust), its asks to the CFO, its counter; #/passports?p=<id> or ?agent=<id>.
//   Chains     each passport's sub-passports as a tree: limits per link, live, revoked or expired; an owner or the CFO
//              revokes one (./consoleDelegations.ts, 20 Dec 2026).
//   Decided    every decided ask, newest first.
//   Issue      the CFO gives an agent a passport: the limits, then the draft from Purser; the page shows the body in
//              words, works out the passport's hash and challenge, SHA-256("purser/agent-passport/v1" || hash), from
//              the body it shows (never the server's challenge) and has the passkey sign that.
//
// The phone ping of an ask links here (#/passports?ask=<id>). Words in English and Dutch (agpw). Every value is set as text.
// The script goes into the console at __UI__ (cloud/src/console.ts) and uses its el, btn, ic, note, api, title, view,
// b64u, fromB64u, assertionOf, CFG, NL and S.

import { DELEGATIONS_JS } from "./consoleDelegations.js";
import { UNKNOWN_CLASS, UNSEEN_CLASS } from "../../src/lib/unseen.js";

export const PASSPORTS_JS = DELEGATIONS_JS + String.raw`
${/* A payee as the request holds it: what no one would see is written out, and such a request (one from before the entrance
   refused them) has no Approve (src/lib/unseen.ts, the list of the approval screen too). */""}
const AGP_UNSEEN=/[${UNSEEN_CLASS}${UNKNOWN_CLASS}\p{Cc}\p{Zl}\p{Zp}]|(?! )\p{Zs}/gu;
const agpSeen=(s)=>String(s||'').replace(AGP_UNSEEN,(ch)=>'\u27E8U+'+ch.codePointAt(0).toString(16).toUpperCase().padStart(4,'0')+'\u27E9');
const agpReads=(s)=>agpSeen(s)===String(s||'')&&!/^ | $| {2}/.test(String(s||''))&&/[\p{L}\p{N}]/u.test(String(s||''));
const AGP_W={en:{unseen:'The payee is written with characters you cannot see, so it may read as another name. It cannot be approved; reject it and ask who runs the agent.',bare_h:'No agent spends on its own yet',bare:'The CFO gives an agent a passport: its limits, signed once with Face ID.',bare_cfo:'Give an agent a passport: its limits, signed once with your Face ID.',title:'Passports and requests',lede:'The CFO signs an agent\'s limits once with Face ID. Within them the agent pays; above them it asks you.',asks:'Waiting for your Face ID',approve:'Approve with Face ID',reject:'Reject',approved:'Approved: the agent may send this request once.',rejected:'Rejected.',mismatch:'The request shown does not hash to the ask: nothing was signed.',passports:'Passports',revoke:'Revoke',revoked:'revoked',active:'active',issue:'Give an agent a passport',agent_id:'Agent id (e.g. sourcing)',agent_name:'Agent name',agent_key:'The agent\'s public key (JSON)',per_payment:'Per payment',per_day:'Per day',per_month:'Per month',days:'Days valid (1 to 90)',draft:'Prepare',sign:'Sign with Face ID',issued:'Issued. The agent carries it from now on.',body_mismatch:'The passport shown does not hash to what Purser prepared: nothing was signed.',cfo_only:'Only the CFO gives passports and approves first; an owner may approve second. You can read and revoke.',to:'to',over:'over its passport',test:'Test money only.',passport:'Passport',second:'Approved once: a second, different person (an owner or another CFO) approves it too.',payees:'Payees:',sheet:'An agent asks for your Face ID',decided:'This ask is already',gone:'This ask is not here: it may belong to another company or was cleaned up.',categories:'Categories:',any:'any',asks_at:'Above it the agent asks:',company_key:'company key',reg_h:'Passport register',c_agent:'Agent',c_status:'Status',c_limits:'Per payment · day · month',c_spent:'Spent today · this month',c_until:'Valid until',c_issued:'Issued',c_id:'Passport',expired:'expired',a2a_btn:'A2A activity',a2a_h:'Agent-to-agent activity',a2a_lede:'Each signed request another agent checked, each ask to the CFO, and the receipt the company signs.',a2a_pick:'Passport',scheme:'Ed25519 + ML-DSA-65',agent_key:'Agent key',company_key2:'Company key',today:'Today',month:'This month',of:'of {cap}',kya:'KYA card (signed)',trust:'Published trust',endpoint:'A2A endpoint',req_h:'Signed requests reserved',req_none:'No signed request reserved under this passport yet.',c_when:'When',c_payee:'Payee',c_amount:'Amount',c_by:'Allowed by',c_terms:'Terms (SHA-256)',c_receipt:'Receipt',by_passport:'Within the passport',by_cfo:'The CFO and a second person',show_receipt:'Show receipt',receipt_h:'Receipt signed by the paying company',r_payout:'Spend',r_key:'Signed with company key',r_sig:'Signatures',r_trusted:'This key is in the company\'s published trust',r_untrusted:'This key is NOT in the company\'s published trust',r_note:'A receipt says the spend was reserved within the company\'s controls, not that a merchant was paid. Verify it with verifyReceipt against the published trust.',bytes:'{n} bytes',asks_h:'Asks to the CFO',asks_none:'No ask under this passport.',c_why:'Why',c_decided:'Decided',st_waiting:'Waiting',st_first_approved:'First approval',st_approved:'Approved',st_rejected:'Rejected',st_revoked:'Closed: passport revoked',for_main:'for {main}',memo:'Written by the agent, not checked by Purser:',refused_note:'A spend check Purser refused is answered to the receiving agent and not kept; the asks the CFO rejected are listed.',history_h:'Decided asks',a2a_fail:'The activity could not be read: {why}',none_a2a:'Issue a passport first: its agent-to-agent activity shows here.',cfo_issues:'The CFO issues one with Face ID, below on this page when signed in as the CFO.'},
nl:{unseen:'De ontvanger bevat tekens die je niet ziet en kan dus als een andere naam lezen. Goedkeuren kan niet; wijs het af en vraag het na bij wie de agent beheert.',bare_h:'Nog geen agent geeft zelf geld uit',bare:'De CFO geeft een agent een paspoort: zijn limieten, eenmalig getekend met Face ID.',bare_cfo:'Geef een agent een paspoort: zijn limieten, eenmalig getekend met jouw Face ID.',title:'Paspoorten en verzoeken',lede:'De CFO tekent de limieten van een agent eenmalig met Face ID. Daarbinnen betaalt de agent; daarboven vraagt hij het jou.',asks:'Wacht op jouw Face ID',approve:'Goedkeuren met Face ID',reject:'Afwijzen',approved:'Goedgekeurd: de agent mag dit verzoek één keer sturen.',rejected:'Afgewezen.',mismatch:'Het getoonde verzoek hasht niet naar de vraag: er is niets getekend.',passports:'Paspoorten',revoke:'Intrekken',revoked:'ingetrokken',active:'actief',issue:'Geef een agent een paspoort',agent_id:'Agent-id (bv. sourcing)',agent_name:'Naam van de agent',agent_key:'De publieke sleutel van de agent (JSON)',per_payment:'Per betaling',per_day:'Per dag',per_month:'Per maand',days:'Dagen geldig (1 tot 90)',draft:'Voorbereiden',sign:'Tekenen met Face ID',issued:'Uitgegeven. De agent draagt het vanaf nu.',body_mismatch:'Het getoonde paspoort hasht niet naar wat Purser voorbereidde: er is niets getekend.',cfo_only:'Alleen de CFO geeft paspoorten en keurt als eerste goed; een eigenaar mag als tweede goedkeuren. Jij kunt lezen en intrekken.',to:'aan',over:'boven zijn paspoort',test:'Alleen testgeld.',passport:'Paspoort',second:'Eén keer goedgekeurd: een tweede, ander persoon (een eigenaar of andere CFO) keurt het ook goed.',payees:'Begunstigden:',sheet:'Een agent vraagt om je Face ID',decided:'Deze vraag is al',gone:'Deze vraag is er niet: misschien van een ander bedrijf of opgeruimd.',categories:'Categorieën:',any:'alle',asks_at:'Daarboven vraagt de agent bij:',company_key:'bedrijfssleutel',reg_h:'Paspoortregister',c_agent:'Agent',c_status:'Status',c_limits:'Per betaling · dag · maand',c_spent:'Uitgegeven vandaag · deze maand',c_until:'Geldig tot',c_issued:'Uitgegeven',c_id:'Paspoort',expired:'verlopen',a2a_btn:'A2A-activiteit',a2a_h:'Activiteit tussen agents',a2a_lede:'Elk getekend verzoek dat een andere agent controleerde, elk verzoek aan de CFO, en het ontvangstbewijs dat het bedrijf tekent.',a2a_pick:'Paspoort',scheme:'Ed25519 + ML-DSA-65',agent_key:'Sleutel van de agent',company_key2:'Bedrijfssleutel',today:'Vandaag',month:'Deze maand',of:'van {cap}',kya:'KYA-kaart (getekend)',trust:'Gepubliceerd vertrouwen',endpoint:'A2A-eindpunt',req_h:'Getekende verzoeken gereserveerd',req_none:'Nog geen getekend verzoek gereserveerd onder dit paspoort.',c_when:'Wanneer',c_payee:'Begunstigde',c_amount:'Bedrag',c_by:'Toegestaan door',c_terms:'Voorwaarden (SHA-256)',c_receipt:'Ontvangstbewijs',by_passport:'Binnen het paspoort',by_cfo:'De CFO en een tweede persoon',show_receipt:'Toon ontvangstbewijs',receipt_h:'Ontvangstbewijs getekend door het betalende bedrijf',r_payout:'Uitgave',r_key:'Getekend met bedrijfssleutel',r_sig:'Handtekeningen',r_trusted:'Deze sleutel staat in het gepubliceerde vertrouwen van het bedrijf',r_untrusted:'Deze sleutel staat NIET in het gepubliceerde vertrouwen van het bedrijf',r_note:'Een ontvangstbewijs zegt dat de uitgave binnen de controles van het bedrijf is gereserveerd, niet dat een verkoper is betaald. Controleer het met verifyReceipt tegen het gepubliceerde vertrouwen.',bytes:'{n} bytes',asks_h:'Verzoeken aan de CFO',asks_none:'Geen verzoek onder dit paspoort.',c_why:'Waarom',c_decided:'Besloten',st_waiting:'Wacht',st_first_approved:'Eerste goedkeuring',st_approved:'Goedgekeurd',st_rejected:'Afgewezen',st_revoked:'Gesloten: paspoort ingetrokken',for_main:'voor {main}',memo:'Geschreven door de agent, niet gecontroleerd door Purser:',refused_note:'Een uitgavecontrole die Purser weigerde, wordt aan de ontvangende agent beantwoord en niet bewaard; de verzoeken die de CFO afwees, staan hier.',history_h:'Besliste verzoeken',a2a_fail:'De activiteit kon niet worden gelezen: {why}',none_a2a:'Geef eerst een paspoort uit: zijn activiteit tussen agents verschijnt hier.',cfo_issues:'De CFO geeft er een uit met Face ID, onderaan deze pagina wanneer ingelogd als CFO.'}};
const agpw=(k,v)=>{let s=(AGP_W[NL?'nl':'en']||AGP_W.en)[k]||AGP_W.en[k]||k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/* RFC 8785 for what a passport and a spend request hold (strings, integers, booleans, arrays, objects): keys sorted by
   UTF-16 code units, JSON.stringify's strings and numbers, no whitespace. Held to src/lib/canonicalJson.ts by a test. */""}
const agpJcs=(v)=>{if(v===null)return 'null';if(Array.isArray(v))return '['+v.map(agpJcs).join(',')+']';if(typeof v==='object'){return '{'+Object.keys(v).filter((k)=>v[k]!==undefined).sort().map((k)=>JSON.stringify(k)+':'+agpJcs(v[k])).join(',')+'}'}if(typeof v==='number'&&!Number.isFinite(v))throw new Error('not a finite number');return JSON.stringify(v)};
const agpSha=async(bytes)=>new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
const agpHex=(u)=>Array.from(u,(b)=>b.toString(16).padStart(2,'0')).join('');
const agpTagged=async(tag,hex)=>{const t=new TextEncoder().encode(tag),h=Uint8Array.from(hex.match(/../g).map((x)=>parseInt(x,16))),u=new Uint8Array(t.length+h.length);u.set(t,0);u.set(h,t.length);return agpSha(u)};
const agpMoney=(c,cur)=>(cur||'')+' '+(Math.floor(c/100)).toLocaleString(NL?'nl-NL':'en-GB')+(NL?',':'.')+String(c%100).padStart(2,'0');
${/* The two signatures of this page, each on its own: signing is in the portal's first script (./parts/split.ts), the page
   around it comes when it is opened. Each works the hash out here from what is shown, and stops when it is another (why). */""}
${/** The CFO's or owner's passkey over exactly this ask. */""}
async function agpSignAsk(a,why){
  const sha=agpHex(await agpSha(new TextEncoder().encode(agpJcs(a.request))));
  if(sha!==a.request_sha256)throw new Error(why);
  const cred=await navigator.credentials.get({publicKey:{challenge:await agpTagged('purser/approve/v1',sha),rpId:CFG.rpId,userVerification:'required',timeout:120000}});
  return api('/v1/agents/asks/'+encodeURIComponent(a.id)+'/approve',{method:'POST',body:{credential_id:b64u(cred.rawId),assertion:assertionOf(cred)}})}
${/** The CFO's passkey over exactly this passport. */""}
async function agpSignPassport(d,why){const b=d.body;
  const sha=agpHex(await agpSha(new TextEncoder().encode(agpJcs(b))));if(sha!==d.sha256)throw new Error(why);
  const cred=await navigator.credentials.get({publicKey:{challenge:await agpTagged('purser/agent-passport/v1',sha),rpId:CFG.rpId,allowCredentials:[{type:'public-key',id:fromB64u(b.cfo.credential_id)}],userVerification:'required',timeout:120000}});
  await api('/v1/agents/passports',{method:'POST',body:{body:b,assertion:assertionOf(cred)}})}
${/* Words of the request card: what the agent wrote is marked as the agent's, and the first of two approvals is said as the first. */""}
const AGK_W={en:{payee:'To',category:'Category',checkout_session_id:'Checkout',memo:'The agent wrote',at:'Asked at',passport_sha256:'Passport (SHA-256)',nonce:'Request number',schema:'Format',agent:'Agent',hash:'Terms (SHA-256)',first:'Your approval is in. A second person approves next: another CFO or an owner.'},
  nl:{payee:'Aan',category:'Categorie',checkout_session_id:'Afrekening',memo:'De agent schreef',at:'Gevraagd op',passport_sha256:'Paspoort (SHA-256)',nonce:'Verzoeknummer',schema:'Formaat',agent:'Agent',hash:'Voorwaarden (SHA-256)',first:'Jouw goedkeuring is binnen. Een tweede persoon keurt daarna goed: een andere CFO of een eigenaar.'}};
const agkw=(k)=>{const w=AGK_W[NL?'nl':'en'];return Object.prototype.hasOwnProperty.call(w,k)?w[k]:k};
${/* Every field of the request the passkey signs, whole: the ones that matter first, then any this page has no word for. The amount and its currency stand above them. */""}
const agpSigned=(r)=>{const first=['payee','memo','category','checkout_session_id','at'],last=['passport_sha256','nonce','schema'],rest=Object.keys(r).filter((k)=>!first.concat(last,'amount_cents','currency').includes(k));
  return first.concat(rest,last).filter((k)=>r[k]!==undefined&&r[k]!==null&&r[k]!=='').map((k)=>[agkw(k),k==='payee'?agpSeen(r[k]):typeof r[k]==='string'?r[k]:JSON.stringify(r[k]),last.includes(k)||k==='payee'?'mono':k==='memo'?'agp-memo':''])};
async function passportsView(q){const onPage=running();
  title(agpw('title'));
  const me=await api('/v1/me').catch(()=>null);const cfo=!!(me&&me.role==='cfo'),owner=!!(me&&me.role==='owner');
  ${/* 12 Dec 2026 (the console, cleaner): the page's own header, its three figures from the two routes,
     then the asks, the passports and, for the CFO, a new passport, each in one calm card. */""}
  const [AKS,PSS]=await Promise.all([api('/v1/agents/asks').catch(()=>({asks:[]})),api('/v1/agents/passports').catch(()=>({passports:[]}))]);
  const asks=(AKS&&AKS.asks)||[];const waiting=asks.filter((a)=>a.status==='waiting'||a.status==='first_approved');
  const ps=(PSS&&PSS.passports)||[];const live=ps.filter((p)=>!p.revoked_at&&!(p.mandate&&p.mandate.valid_until&&Date.parse(p.mandate.valid_until)<=Date.now()));
  ${/* 13 Dec 2026 (Max: "bring A2A into it"): each passport's agent-to-agent activity, from its own read route
     (GET /v1/agents/passports/{id}/activity, tenant-scoped); a passport whose activity does not answer shows none. */""}
  const ACT={};await Promise.all(ps.slice(0,30).map((p)=>api('/v1/agents/passports/'+encodeURIComponent(p.passport_id)+'/activity').then((a)=>{ACT[p.passport_id]=a},(e)=>{if(e instanceof Expired)throw e})));
  const asksList=el('div','agp-list'),psList=el('div','agp-list'),a2aBox=el('section','vx-card rise agp-a2a'),histBox=el('section','vx-card rise');
  const asksBox=el('section','vx-card rise',[el('h2','',agpw('asks')),asksList]),listBox=el('section','vx-card rise',[el('h2','',agpw('reg_h')),psList]),issueBox=el('section','vx-card rise'),chainsBox=el('section','vx-card rise agd');
  if(!onPage())return;view().replaceChildren(el('div','vx agp',[head(agpw('title'),agpw('lede')),
    asksBox,listBox,chainsBox,a2aBox,histBox,issueBox]));
  issueBox.hidden=true;
  ${/* 24 Dec 2026: a part with nothing in it is not on the page. With no passport and no ask at all, one drawing says so. */""}
  const focus=q&&q.get('ask'),bare=!ps.length&&!asks.length&&!focus;asksBox.hidden=!waiting.length&&!focus;listBox.hidden=!ps.length;a2aBox.hidden=!ps.length;chainsBox.hidden=true;histBox.hidden=true;
  if(bare){const give=btn(agpw('issue'),'primary','key-round');give.onclick=()=>{issueBox.hidden=false;issueBox.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});const f1=issueBox.querySelector('input');if(f1)f1.focus({preventScroll:true})};
    issueBox.before(still('passport',agpw('bare_h'),agpw(cfo?'bare_cfo':'bare'),cfo?[give]:[]))}
  ${/* Asks: the request as the agent signed it, its hash worked out here, then the passkey over the approval challenge.
     From the phone ping (#/passports?ask=<id>): that ask first, as one large sheet: the amount, the payee, Face ID. */""}
  waiting.sort((x,y)=>(y.id===focus?1:0)-(x.id===focus?1:0));
  if(focus&&!waiting.some((a)=>a.id===focus)){const d=asks.find((a)=>a.id===focus);asksList.append(note(d?agpw('decided')+' '+d.status.replace('_',' '):agpw('gone')))}
  for(const a of waiting){const msg=el('div','');msg.setAttribute('role','status');
    const ok=btn(agpw('approve'),'primary','scan-face'),no=btn(agpw('reject'),'','circle-minus');
    ok.disabled=!(a.status==='waiting'?cfo:(cfo||owner));ok.onclick=async()=>{ok.disabled=true;msg.replaceChildren();
      try{const done=await agpSignAsk(a,agpw('mismatch'));
        ${/* The first of two: a second person approves next, so the agent may not send it yet. */""}
        msg.replaceChildren(done&&done.status==='approved'?note(agpw('approved'),'ok'):note(agkw('first'),'info'))}catch(e){msg.replaceChildren(note(e.message||String(e),'bad'));ok.disabled=false}};
    no.onclick=async()=>{no.disabled=true;try{await api('/v1/agents/asks/'+encodeURIComponent(a.id)+'/reject',{method:'POST'});msg.replaceChildren(note(agpw('rejected'),'ok'))}catch(e){msg.replaceChildren(note(e.message,'bad'));no.disabled=false}};
    ${/* What the passkey signs is the request: every field is shown from it, never from the ask's own fields. Who really asks comes
       from the company's own register (GET /v1/agents/asks agent), else from the passport; the agent's own note is labelled. */""}
    const r=a.request||{},pass=ps.find((p)=>p.sha256===r.passport_sha256),act=pass&&ACT[pass.passport_id],named=!!(a.agent&&a.agent.name);
    const sheet=a.id===focus,sum=agpMoney(Number(r.amount_cents),String(r.currency||''));
    if(!agpReads(r.payee)){ok.disabled=true;ok.hidden=true;msg.append(note(agpw('unseen'),'bad'))}
    const card=el('div','agp-item'+(sheet?' focus':''),[sheet?el('p','fine',agpw('sheet')):null,sheet?el('h2','num',sum):el('div','l',[ic('scan-face'),el('b','',sum)]),
      named?el('p','agp-who',[ic('bot'),' ',el('b','',a.agent.name),a.agent.for?' '+agpw('for_main',{main:a.agent.for}):'']):null,el('p','fine',a.reason),
      dl([[agkw('agent'),named?null:act&&act.agent?act.agent.name:pass?pass.agent_id:null],...agpSigned(r),[agkw('hash'),a.request_sha256,'mono']]),
      a.status==='first_approved'?el('p','fine',agpw('second')):null,el('div','row2',[ok,no]),msg]);
    asksList.append(card);if(sheet)setTimeout(()=>{try{card.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})}catch(x){}},50)}
  if(!cfo&&!owner)asksBox.append(el('p','vx-fine',agpw('cfo_only')));
  ${/* The passport register, newest first: limits, what it spent today and this month (Purser's one counter), validity,
     who issued it, its id; each revocable by an owner or the CFO, each with its A2A activity below. */""}
  const stOf=(p)=>p.revoked_at?'revoked':p.mandate&&p.mandate.valid_until&&Date.parse(p.mandate.valid_until)<=Date.now()?'expired':'active';
  const pick=(q&&q.get('p'))||(q&&q.get('agent')&&(ps.find((p)=>p.agent_id===q.get('agent')&&stOf(p)==='active')||ps.find((p)=>p.agent_id===q.get('agent'))||{}).passport_id)||(ps[0]&&ps[0].passport_id);
  let sel=ps.find((p)=>p.passport_id===pick)||ps[0]||null;
  if(ps.length){const rows=ps.map((p)=>{const m=p.mandate||{},a=ACT[p.passport_id],st=stOf(p);
      const chip=el('span','pill '+(st==='active'?'ok':st==='revoked'?'warn':''),agpw(st==='active'?'active':st==='revoked'?'revoked':'expired'));
      const rv=btn(agpw('revoke'),'','octagon-x');rv.hidden=!!p.revoked_at||!(cfo||owner);rv.onclick=async()=>{rv.disabled=true;try{await api('/v1/agents/passports/'+encodeURIComponent(p.passport_id)+'/revoke',{method:'POST'});chip.className='pill warn';chip.textContent=agpw('revoked');rv.hidden=true}catch(e){rv.disabled=false;alert(e.message)}};
      const go=btn(agpw('a2a_btn'),'mini','arrow-right');go.onclick=()=>{sel=p;drawA2a();a2aBox.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})};
      return {id:'pass-'+p.passport_id,cells:[el('span','',[el('b','',a?a.agent.name:p.agent_id),el('span','sub mono',p.agent_id)]),chip,
        el('span','num',agpMoney(m.per_payment_cents,m.currency)+' · '+agpMoney(m.per_day_cents,'')+' · '+agpMoney(m.per_month_cents,'')),
        a?el('span','num',agpMoney(a.counter.today_cents,m.currency)+' · '+agpMoney(a.counter.month_cents,'')):el('span','sub','—'),
        el('span','num',String(m.valid_until||'').slice(0,10)),el('span','',[el('span','num',String(p.issued_at||'').slice(0,10)),a&&a.issued_by?el('span','sub',a.issued_by):null]),
        (()=>{const c0=el('code','idc',p.passport_id.slice(0,14)+'…');c0.title=p.passport_id;return c0})(),el('span','row2 agp-acts',[go,rv])],
        keys:[p.agent_id,['active','expired','revoked'].indexOf(st),m.per_payment_cents,a?a.counter.month_cents:-1,Date.parse(m.valid_until||'')||0,Date.parse(p.issued_at||'')||0,p.passport_id,null]}});
    psList.append(gtable([{h:agpw('c_agent')},{h:agpw('c_status')},{h:agpw('c_limits'),cls:'r'},{h:agpw('c_spent'),cls:'r'},{h:agpw('c_until')},{h:agpw('c_issued')},{h:agpw('c_id')},{h:'',sort:false,cls:'r'}],rows,'agp-reg'))}
  ${/* The selected passport's agent-to-agent activity: its keys, its counter, its signed requests with their receipts,
     its asks. A receipt is fetched when asked for (it is signed fresh, post-quantum) and its key compared with the
     company's published trust; the page says what the receipt does and does not prove. */""}
  let TRUST=null;
  const sigBytes=(b64)=>{const n=String(b64||'').replace(/=+$/,'').length;return Math.floor(n*3/4)};
  async function showReceipt(path,cell){
    cell.replaceChildren(el('span','sub',agpw('show_receipt')+'…'));
    try{const [r,tr]=await Promise.all([api(path),TRUST||(TRUST=api(path.replace(/^\/v1\/agents\/receipts\?company=([^&]+).*$/,'/v1/agents/trust?company=$1')).catch(()=>null))]);
      const keys=tr&&tr.company&&Array.isArray(tr.company.agent_keys)?tr.company.agent_keys:[];
      const ok=keys.some((k)=>k.ed25519===r.key.ed25519&&k.ml_dsa_65===r.key.ml_dsa_65);
      cell.replaceChildren(el('div','agp-rcpt',[el('b','',agpw('receipt_h')),
        el('dl','agp-dl',[el('dt','',agpw('r_payout')),el('dd','',el('code','idc',String(r.body.payout_id))),
          el('dt','',agpw('c_amount')),el('dd','num',agpMoney(Number(r.body.amount_cents),String(r.body.currency))),
          el('dt','',agpw('c_by')),el('dd','',agpw(r.body.approved_by==='cfo_passkey'?'by_cfo':'by_passport')),
          el('dt','',agpw('r_key')),el('dd','',[el('code','idc',String(r.key.key_id)),' · '+agpw('scheme')]),
          el('dt','',agpw('r_sig')),el('dd','',[el('span','agp-sig',['Ed25519 ',el('code','idc',String(r.signature.ed25519).slice(0,12)+'…'),' · '+agpw('bytes',{n:sigBytes(r.signature.ed25519)})]),el('span','agp-sig',['ML-DSA-65 ',el('code','idc',String(r.signature.ml_dsa_65).slice(0,12)+'…'),' · '+agpw('bytes',{n:sigBytes(r.signature.ml_dsa_65)})])])]),
        el('p','fine '+(ok?'':'bad'),[ic(ok?'shield-check':'octagon-x'),' '+agpw(ok?'r_trusted':'r_untrusted')]),el('p','fine',agpw('r_note'))]))}
    catch(e){if(e instanceof Expired)throw e;cell.replaceChildren(note(e.message||String(e),'bad'))}}
  const stChip=(s)=>el('span','pill '+(s==='approved'?'ok':s==='rejected'?'bad':'warn'),agpw('st_'+s));
  function drawA2a(){
    if(!sel){a2aBox.replaceChildren(el('h2','',agpw('a2a_h')),stateBox('info','arrow-left-right',agpw('none_a2a'),'',[]));return}
    const a=ACT[sel.passport_id];
    const pickSel=el('select','field');pickSel.setAttribute('aria-label',agpw('a2a_pick'));for(const p of ps){const o=el('option','',(ACT[p.passport_id]?ACT[p.passport_id].agent.name:p.agent_id)+' · '+p.passport_id.slice(0,11)+'…');o.value=p.passport_id;o.selected=p===sel;pickSel.append(o)}
    pickSel.onchange=()=>{sel=ps.find((p)=>p.passport_id===pickSel.value)||sel;drawA2a()};
    const top=el('div','agp-a2h',[el('div','',[el('h2','',agpw('a2a_h')),el('p','vx-fine',agpw('a2a_lede'))]),ps.length>1?fld(agpw('a2a_pick'),pickSel):null]);
    if(!a){a2aBox.replaceChildren(top,note(agpw('a2a_fail',{why:'—'}),'bad'));return}
    const m=a.mandate||{};
    const meter=(v,cap)=>{const b=el('span','rg-bar'+(v>=cap?' full':''));const f=el('span','');f.style.width=(cap>0?Math.min(100,v/cap*100):0).toFixed(1)+'%';b.append(f);b.setAttribute('aria-hidden','true');return b};
    const link=(href,label,icon)=>{const x=el('a','btn ghost2',[ic(icon),label]);x.href=href;if(/^\/v1\//.test(href)){x.target='_blank';x.rel='noopener'}return x};
    const facts=el('div','agp-facts',[
      el('div','agp-f',[el('span','vx-l',agpw('agent_key')),el('span','',[el('code','idc',a.agent.key_id),' · '+agpw('scheme')])]),
      el('div','agp-f',[el('span','vx-l',agpw('company_key2')),el('span','',[el('code','idc',a.company_key.key_id),' · '+agpw('scheme')])]),
      el('div','agp-f',[el('span','vx-l',agpw('today')),el('span','num',agpMoney(a.counter.today_cents,m.currency)+' '+agpw('of',{cap:agpMoney(m.per_day_cents,'')})),meter(a.counter.today_cents,m.per_day_cents)]),
      el('div','agp-f',[el('span','vx-l',agpw('month')),el('span','num',agpMoney(a.counter.month_cents,m.currency)+' '+agpw('of',{cap:agpMoney(m.per_month_cents,'')})),meter(a.counter.month_cents,m.per_month_cents)])]);
    const links=el('div','row2',[a.links.kya?link(a.links.kya,agpw('kya'),'file-check'):null,a.links.trust?link(a.links.trust,agpw('trust'),'shield-check'):null,el('span','agp-ep',[agpw('endpoint')+' ',el('code','idc','POST '+a.links.a2a)])].filter(Boolean));
    const reqs=a.spends.length?gtable([{h:agpw('c_when')},{h:agpw('c_payee')},{h:agpw('c_amount'),cls:'r'},{h:agpw('c_by')},{h:agpw('c_terms')},{h:agpw('c_receipt'),sort:false}],a.spends.map((x)=>{
        const cell=el('div','');const b=x.receipt?btn(agpw('show_receipt'),'mini','receipt'):null;if(b)b.onclick=()=>showReceipt(x.receipt,cell);cell.append(b||el('span','sub','—'));
        return {cells:[el('span','num',stamp(x.at)),el('code','idc',agpSeen(x.payee)||'—'),el('span','num',agpMoney(x.amount_cents,x.currency||'')),el('span','pill '+(x.approved_by==='cfo_passkey'?'warn':'ok'),agpw(x.approved_by==='cfo_passkey'?'by_cfo':'by_passport')),el('code','idc',String(x.request_sha256||'').slice(0,16)+'…'),cell],
          keys:[Date.parse(x.at)||0,String(x.payee||''),x.amount_cents,x.approved_by||'',x.request_sha256||'',null]}}),'agp-req'):el('p','agp-empty',agpw('req_none'));
    const asks2=a.asks.length?gtable([{h:agpw('c_when')},{h:agpw('c_payee')},{h:agpw('c_amount'),cls:'r'},{h:agpw('c_why')},{h:agpw('c_status')},{h:agpw('c_decided')}],a.asks.map((x)=>({
        cells:[el('span','num',stamp(x.asked_at)),el('code','idc',agpSeen(x.payee)),el('span','num',agpMoney(x.amount_cents,x.currency)),el('span','sub gt-wrapc',x.reason),stChip(x.status),el('span','num',x.decided_at?stamp(x.decided_at):'—')],
        keys:[Date.parse(x.asked_at)||0,x.payee,x.amount_cents,x.reason,x.status,Date.parse(x.decided_at||'')||0]}))):el('p','agp-empty',agpw('asks_none'));
    a2aBox.replaceChildren(top,facts,links,el('h3','',agpw('req_h')),reqs,el('h3','',agpw('asks_h')),asks2,el('p','vx-fine',agpw('refused_note')));
    for(const tr of psList.querySelectorAll('tbody tr'))tr.classList.toggle('agp-on',tr.id==='pass-'+sel.passport_id)}
  drawA2a();
  ${/* 20 Dec 2026: each passport's sub-passports as a tree, each live one revocable by an owner or the CFO (./consoleDelegations.ts). */""}
  if(ps.length)await agpChains(chainsBox,ps,cfo||owner);
  ${/* Every decided ask of the company, newest first: what the CFO and the second person decided, and when. */""}
  const done=asks.filter((a)=>a.status==='approved'||a.status==='rejected'||a.status==='revoked');
  histBox.replaceChildren(el('h2','',agpw('history_h')),done.length?gtable([{h:agpw('c_when')},{h:agpw('c_payee')},{h:agpw('c_amount'),cls:'r'},{h:agpw('c_status')},{h:agpw('c_decided')},{h:agpw('c_id')}],done.map((x)=>({
      cells:[el('span','num',stamp(x.asked_at)),el('code','idc',agpSeen(x.payee)),el('span','num',agpMoney(x.amount_cents,x.currency)),stChip(x.status),el('span','num',x.decided_at?stamp(x.decided_at):'—'),el('code','idc',x.id.slice(0,12)+'…')],
      keys:[Date.parse(x.asked_at)||0,x.payee,x.amount_cents,x.status,Date.parse(x.decided_at||'')||0,x.id]}))):'');histBox.hidden=!done.length;
  if(q&&(q.get('p')||q.get('agent'))&&!q.get('ask'))setTimeout(()=>{try{a2aBox.scrollIntoView({block:'start'})}catch(x){}},50);
  ${/* Issue: only the CFO. The challenge comes from the body shown, never from the server. */""}
  if(!cfo){riseIn();return}
  issueBox.hidden=bare;issueBox.append(el('h2','',agpw('issue')));
  const f=(ph,type)=>{const i=el('input','field');i.placeholder=agpw(ph);i.setAttribute('aria-label',agpw(ph));if(type)i.type=type;return i};
  const aid=f('agent_id'),aname=f('agent_name'),akey=el('textarea','field');akey.placeholder=agpw('agent_key');akey.setAttribute('aria-label',agpw('agent_key'));akey.rows=4;
  const pp=f('per_payment','number'),pd=f('per_day','number'),pm=f('per_month','number'),days=f('days','number');days.value='30';
  const prep=btn(agpw('draft'),'','file-text');const shown=el('div','');const msg=el('div','');msg.setAttribute('role','status');
  const cents=(i)=>Math.round(Number(i.value)*100);
  prep.onclick=async()=>{prep.disabled=true;msg.replaceChildren();shown.replaceChildren();
    try{const d=await api('/v1/agents/passports/draft',{method:'POST',body:{agent_id:aid.value.trim(),agent_name:aname.value.trim(),agent_key:JSON.parse(akey.value),currency:'EUR',per_payment_cents:cents(pp),per_day_cents:cents(pd),per_month_cents:cents(pm),valid_days:Number(days.value)}});
      const b=d.body,m=b.mandate;const sign=btn(agpw('sign'),'primary','scan-face');
      shown.append(el('div','agp-item',[el('div','l',[ic('bot'),el('b','',b.agent.name),' · ',el('code','idc',b.agent.key.key_id)]),
        el('p','',agpw('per_payment')+' '+agpMoney(m.per_payment_cents,m.currency)+' · '+agpw('per_day')+' '+agpMoney(m.per_day_cents,m.currency)+' · '+agpw('per_month')+' '+agpMoney(m.per_month_cents,m.currency)),
        el('p','fine',m.valid_from.slice(0,10)+' → '+m.valid_until.slice(0,10)+' · '+agpw('test')),
        ${/* Everything the CFO signs is shown: payees and categories, where the agent asks above it, the company's key. */""}
        el('p','fine',agpw('payees')+' '+(m.payees_sha256?String(m.payees_sha256.length):agpw('any'))+' · '+agpw('categories')+' '+(m.categories?m.categories.join(', '):agpw('any'))),
        el('p','fine',[agpw('asks_at')+' ',el('code','idc',b.over_mandate.url),' · '+agpw('company_key')+' ',el('code','idc',b.company.key.key_id),' · '+b.company.name]),el('div','row2',[sign])]));
      sign.onclick=async()=>{sign.disabled=true;
        try{await agpSignPassport(d,agpw('body_mismatch'));msg.replaceChildren(note(agpw('issued'),'ok'));shown.replaceChildren()}
        catch(e){msg.replaceChildren(note(e.message||String(e),'bad'));sign.disabled=false}}}
    catch(e){msg.replaceChildren(note(e.message||String(e),'bad'))}finally{prep.disabled=false}};
  issueBox.append(el('div','agp-list',[el('div','pfin',[aid,aname]),akey,el('div','pfin',[pp,pd,pm,days]),el('div','row2',[prep]),shown,msg]));
  riseIn();
}
`;

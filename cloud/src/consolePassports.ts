// Purser Cloud's agent passports page (#/passports, 12 Dec 2026; cloud/src/agentPassRoutes.ts, docs/security/agent-passport.md).
//
//   Asks       an agent's spend over its passport, waiting for the CFO. The page reads the request the agent signed,
//              works out its SHA-256 itself (RFC 8785 JCS, as src/lib/canonicalJson.ts) and refuses to sign when it is
//              not the ask's; the CFO's passkey signs SHA-256("purser/approve/v1" || that hash): exactly that request.
//   Passports  the company's passports, each revocable by an owner or the CFO.
//   Issue      the CFO gives an agent a passport: the limits, then the draft from Purser; the page shows the body in
//              words, works out the passport's hash and challenge, SHA-256("purser/agent-passport/v1" || hash), from
//              the body it shows (never the server's challenge) and has the passkey sign that.
//
// The phone ping of an ask links here (#/passports?ask=<id>). Words in English and Dutch (agpw). Every value is set as text.
// The script goes into the console at __UI__ (cloud/src/console.ts) and uses its el, btn, ic, note, api, title, view,
// b64u, fromB64u, assertionOf, CFG, NL and S.

export const PASSPORTS_JS = String.raw`
const AGP_W={en:{f_active:'In force',f_asks:'Asks waiting',f_revoked:'Revoked',title:'Agent passports',lede:'The CFO signs an agent\'s limits once with Face ID. Within them the agent pays; above them it asks you.',asks:'Waiting for your Face ID',none_asks:'Nothing waits for you.',approve:'Approve with Face ID',reject:'Reject',approved:'Approved: the agent may send this request once.',rejected:'Rejected.',mismatch:'The request shown does not hash to the ask: nothing was signed.',passports:'Passports',none:'No passports yet.',revoke:'Revoke',revoked:'revoked',active:'active',issue:'Give an agent a passport',agent_id:'Agent id (e.g. sourcing)',agent_name:'Agent name',agent_key:'The agent\'s public key (JSON)',per_payment:'Per payment',per_day:'Per day',per_month:'Per month',days:'Days valid (1 to 90)',draft:'Prepare',sign:'Sign with Face ID',issued:'Issued. The agent carries it from now on.',body_mismatch:'The passport shown does not hash to what Purser prepared: nothing was signed.',cfo_only:'Only the CFO gives passports and approves first; an owner may approve second. You can read and revoke.',to:'to',over:'over its passport',test:'Test money only.',passport:'Passport',second:'Approved once: a second, different person (an owner or another CFO) approves it too.',payees:'Payees:',sheet:'An agent asks for your Face ID',decided:'This ask is already',gone:'This ask is not here: it may belong to another company or was cleaned up.',categories:'Categories:',any:'any',asks_at:'Above it the agent asks:',company_key:'company key'},
nl:{f_active:'Geldig',f_asks:'Verzoeken wachten',f_revoked:'Ingetrokken',title:'Agentpaspoorten',lede:'De CFO tekent de limieten van een agent eenmalig met Face ID. Daarbinnen betaalt de agent; daarboven vraagt hij het jou.',asks:'Wacht op jouw Face ID',none_asks:'Er wacht niets op je.',approve:'Goedkeuren met Face ID',reject:'Afwijzen',approved:'Goedgekeurd: de agent mag dit verzoek één keer sturen.',rejected:'Afgewezen.',mismatch:'Het getoonde verzoek hasht niet naar de vraag: er is niets getekend.',passports:'Paspoorten',none:'Nog geen paspoorten.',revoke:'Intrekken',revoked:'ingetrokken',active:'actief',issue:'Geef een agent een paspoort',agent_id:'Agent-id (bv. sourcing)',agent_name:'Naam van de agent',agent_key:'De publieke sleutel van de agent (JSON)',per_payment:'Per betaling',per_day:'Per dag',per_month:'Per maand',days:'Dagen geldig (1 tot 90)',draft:'Voorbereiden',sign:'Tekenen met Face ID',issued:'Uitgegeven. De agent draagt het vanaf nu.',body_mismatch:'Het getoonde paspoort hasht niet naar wat Purser voorbereidde: er is niets getekend.',cfo_only:'Alleen de CFO geeft paspoorten en keurt als eerste goed; een eigenaar mag als tweede goedkeuren. Jij kunt lezen en intrekken.',to:'aan',over:'boven zijn paspoort',test:'Alleen testgeld.',passport:'Paspoort',second:'Eén keer goedgekeurd: een tweede, ander persoon (een eigenaar of andere CFO) keurt het ook goed.',payees:'Begunstigden:',sheet:'Een agent vraagt om je Face ID',decided:'Deze vraag is al',gone:'Deze vraag is er niet: misschien van een ander bedrijf of opgeruimd.',categories:'Categorieën:',any:'alle',asks_at:'Daarboven vraagt de agent bij:',company_key:'bedrijfssleutel'}};
const agpw=(k)=>(AGP_W[NL?'nl':'en']||AGP_W.en)[k]||AGP_W.en[k]||k;
// RFC 8785 for what a passport and a spend request hold (strings, integers, booleans, arrays, objects): keys sorted by
// UTF-16 code units, JSON.stringify's strings and numbers, no whitespace. Held to src/lib/canonicalJson.ts by a test.
const agpJcs=(v)=>{if(v===null)return 'null';if(Array.isArray(v))return '['+v.map(agpJcs).join(',')+']';if(typeof v==='object'){return '{'+Object.keys(v).filter((k)=>v[k]!==undefined).sort().map((k)=>JSON.stringify(k)+':'+agpJcs(v[k])).join(',')+'}'}if(typeof v==='number'&&!Number.isFinite(v))throw new Error('not a finite number');return JSON.stringify(v)};
const agpSha=async(bytes)=>new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
const agpHex=(u)=>Array.from(u,(b)=>b.toString(16).padStart(2,'0')).join('');
const agpTagged=async(tag,hex)=>{const t=new TextEncoder().encode(tag),h=Uint8Array.from(hex.match(/../g).map((x)=>parseInt(x,16))),u=new Uint8Array(t.length+h.length);u.set(t,0);u.set(h,t.length);return agpSha(u)};
const agpMoney=(c,cur)=>(cur||'')+' '+(Math.floor(c/100)).toLocaleString(NL?'nl-NL':'en-GB')+'.'+String(c%100).padStart(2,'0');
async function passportsView(q){
  title(agpw('title'));
  const me=await api('/v1/me').catch(()=>null);const cfo=!!(me&&me.role==='cfo'),owner=!!(me&&me.role==='owner');
  // 12 Dec 2026 (the console, cleaner: consoleClean.ts): the page's own header, its three figures from the two routes,
  // then the asks, the passports and, for the CFO, a new passport, each in one calm card.
  const [AKS,PSS]=await Promise.all([api('/v1/agents/asks').catch(()=>({asks:[]})),api('/v1/agents/passports').catch(()=>({passports:[]}))]);
  const asks=(AKS&&AKS.asks)||[];const waiting=asks.filter((a)=>a.status==='waiting'||a.status==='first_approved');
  const ps=(PSS&&PSS.passports)||[];const live=ps.filter((p)=>!p.revoked_at&&!(p.mandate&&p.mandate.valid_until&&Date.parse(p.mandate.valid_until)<=Date.now()));
  const asksList=el('div','agp-list'),psList=el('div','agp-list');
  const asksBox=el('section','vx-card rise',[el('h2','',agpw('asks')),asksList]),listBox=el('section','vx-card rise',[el('h2','',agpw('passports')),psList]),issueBox=el('section','vx-card rise');
  view().replaceChildren(el('div','vx agp',[head(agpw('title'),agpw('lede')),
    el('section','vx-card rise',[el('div','vx-figs',[vxFig(agpw('f_active'),live.length),vxFig(agpw('f_asks'),waiting.length),vxFig(agpw('f_revoked'),ps.filter((p)=>p.revoked_at).length)])]),
    asksBox,listBox,issueBox]));
  issueBox.hidden=true;
  // Asks: the request as the agent signed it, its hash worked out here, then the passkey over the approval challenge.
  // From the phone ping (#/passports?ask=<id>): that ask first, as one large sheet: the amount, the payee, Face ID.
  const focus=q&&q.get('ask');waiting.sort((x,y)=>(y.id===focus?1:0)-(x.id===focus?1:0));
  if(focus&&!waiting.some((a)=>a.id===focus)){const d=asks.find((a)=>a.id===focus);asksList.append(note(d?agpw('decided')+' '+d.status.replace('_',' '):agpw('gone')))}
  if(!waiting.length)asksList.append(el('p','agp-empty',agpw('none_asks')));
  for(const a of waiting){const msg=el('div','');msg.setAttribute('role','status');
    const ok=btn(agpw('approve'),'primary','scan-face'),no=btn(agpw('reject'),'','circle-minus');
    ok.disabled=!(a.status==='waiting'?cfo:(cfo||owner));ok.onclick=async()=>{ok.disabled=true;msg.replaceChildren();
      try{const sha=agpHex(await agpSha(new TextEncoder().encode(agpJcs(a.request))));
        if(sha!==a.request_sha256)throw new Error(agpw('mismatch'));
        const cred=await navigator.credentials.get({publicKey:{challenge:await agpTagged('purser/approve/v1',sha),rpId:CFG.rpId,userVerification:'required',timeout:120000}});
        await api('/v1/agents/asks/'+encodeURIComponent(a.id)+'/approve',{method:'POST',body:{credential_id:b64u(cred.rawId),assertion:assertionOf(cred)}});
        msg.replaceChildren(note(agpw('approved'),'ok'))}catch(e){msg.replaceChildren(note(e.message||String(e),'bad'));ok.disabled=false}};
    no.onclick=async()=>{no.disabled=true;try{await api('/v1/agents/asks/'+encodeURIComponent(a.id)+'/reject',{method:'POST'});msg.replaceChildren(note(agpw('rejected'),'ok'))}catch(e){msg.replaceChildren(note(e.message,'bad'));no.disabled=false}};
    // What the passkey signs is the request: payee, amount, currency and passport are shown from it, never from the ask's own fields.
    const r=a.request||{};
    const sheet=a.id===focus;
    const card=el('div','agp-item'+(sheet?' focus':''),[sheet?el('p','fine',agpw('sheet')):null,sheet?el('h2','num',agpMoney(Number(r.amount_cents),String(r.currency||''))):null,
      el('div','l',[ic('scan-face'),sheet?null:el('b','',agpMoney(Number(r.amount_cents),String(r.currency||''))),(sheet?'':' ')+agpw('to')+' ',el('code','idc',String(r.payee||''))]),el('p','fine',a.reason),
      el('p','fine',[agpw('passport')+' ',el('code','idc',String(r.passport_sha256||'').slice(0,16)+'…'),r.category?' · '+String(r.category):'',r.checkout_session_id?' · '+String(r.checkout_session_id):'']),
      a.status==='first_approved'?el('p','fine',agpw('second')):null,el('p','fine',[el('code','idc',a.request_sha256.slice(0,16)+'…')]),el('div','row2',[ok,no]),msg]);
    asksList.append(card);if(sheet)setTimeout(()=>{try{card.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})}catch(x){}},50)}
  if(!cfo&&!owner)asksBox.append(el('p','vx-fine',agpw('cfo_only')));
  // Passports, newest first, each revocable.
  if(!ps.length)psList.append(el('p','agp-empty',agpw('none')));
  for(const p of ps){const m=p.mandate||{};const st=el('span','pill '+(p.revoked_at?'bad':'ok'),p.revoked_at?agpw('revoked'):agpw('active'));
    const rv=btn(agpw('revoke'),'','octagon-x');rv.hidden=!!p.revoked_at;rv.onclick=async()=>{rv.disabled=true;try{await api('/v1/agents/passports/'+encodeURIComponent(p.passport_id)+'/revoke',{method:'POST'});st.className='pill bad';st.textContent=agpw('revoked');rv.hidden=true}catch(e){rv.disabled=false;alert(e.message)}};
    psList.append(el('div','agp-item',[el('div','l',[ic('bot'),el('b','',p.agent_id),' ',st]),el('p','fine',[agpw('per_payment')+' '+agpMoney(m.per_payment_cents,m.currency)+' · '+agpw('per_day')+' '+agpMoney(m.per_day_cents,m.currency)+' · '+agpw('per_month')+' '+agpMoney(m.per_month_cents,m.currency)]),el('p','fine',[el('code','idc',p.sha256.slice(0,16)+'…'),' · '+String(m.valid_until||'').slice(0,10)]),el('div','row2',[rv])]))}
  // Issue: only the CFO. The challenge comes from the body shown, never from the server.
  if(!cfo){riseIn();return}
  issueBox.hidden=false;issueBox.append(el('h2','',agpw('issue')));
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
        // Everything the CFO signs is shown: payees and categories, where the agent asks above it, the company's key.
        el('p','fine',agpw('payees')+' '+(m.payees_sha256?String(m.payees_sha256.length):agpw('any'))+' · '+agpw('categories')+' '+(m.categories?m.categories.join(', '):agpw('any'))),
        el('p','fine',[agpw('asks_at')+' ',el('code','idc',b.over_mandate.url),' · '+agpw('company_key')+' ',el('code','idc',b.company.key.key_id),' · '+b.company.name]),el('div','row2',[sign])]));
      sign.onclick=async()=>{sign.disabled=true;
        try{const sha=agpHex(await agpSha(new TextEncoder().encode(agpJcs(b))));if(sha!==d.sha256)throw new Error(agpw('body_mismatch'));
          const cred=await navigator.credentials.get({publicKey:{challenge:await agpTagged('purser/agent-passport/v1',sha),rpId:CFG.rpId,allowCredentials:[{type:'public-key',id:fromB64u(b.cfo.credential_id)}],userVerification:'required',timeout:120000}});
          await api('/v1/agents/passports',{method:'POST',body:{body:b,assertion:assertionOf(cred)}});msg.replaceChildren(note(agpw('issued'),'ok'));shown.replaceChildren()}
        catch(e){msg.replaceChildren(note(e.message||String(e),'bad'));sign.disabled=false}}}
    catch(e){msg.replaceChildren(note(e.message||String(e),'bad'))}finally{prep.disabled=false}};
  issueBox.append(el('div','agp-list',[el('div','pfin',[aid,aname]),akey,el('div','pfin',[pp,pd,pm,days]),el('div','row2',[prep]),shown,msg]));
  riseIn();
}
`;

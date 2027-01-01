// The console's page for Purser's own operator: the companies, the requests and the pilots. Plain browser JavaScript in one
// raw string, put into the page's one script by ./console.ts, which holds what it calls. The server checks who the operator is.

export const PLATFORM_PAGE_JS = String.raw`function platformView(q){
  ${/* From the notice of a new request (src/business/pilotRequest.ts PILOT_ASKS_URL): the page opens on them. */""}
  if(q&&q.get('tab')==='asks')PK_TAB='asks';
  title(t('cs.pf.title'));
  const tok=el('input','field');tok.type='password';tok.autocomplete='off';tok.id='pf-token';tok.placeholder=t('cs.pf.token');tok.setAttribute('aria-label',t('cs.pf.token'));
  const b=btn(t('cs.pf.show'),'primary','users');const out=el('div','');const status=el('div','');status.setAttribute('role','status');
  const sum=(m)=>{const e=Object.entries(m||{});return e.length?e.map(([c,v])=>ma(c,v)).join(' · '):''};
  const lab=(td,l)=>{td.dataset.l=l;return td};
  ${/* The token lives in this closure only: never in storage, gone when the page is left or the person signs out here. */""}
  let token='',keys=pkStore();
  ${/* 18 Dec 2026 (the owner: "I am getting tired of this admin key stuff"): Face ID first. The admin key is pasted once,
     to set up the admin's passkey; after that the passkey alone signs in (POST /v1/admin/signin, cloud/src/adminPasskeys.ts). */""}
  const face=btn(t('cs.pf.face'),'primary','scan-face');face.id='pf-face';let faceIn=false;
  ${/* 27 Dec 2026 (the owner could not get in, and called the page what it was): one card in the middle, Face ID on this
     device or on the phone, and the admin key's field folded away, for the first time only. A pilot key pasted there is
     shown the way to where it does work. */""}
  const phone=btn(t('cs.pf.phone'),'','smartphone');phone.id='pf-phone';
  ${/* A one-time code to the owner's own mailbox (./adminMail.ts): it opens an hour of looking and making pilot keys. */""}
  const mail=btn(t('cs.pf.mail'),'','mail');mail.id='pf-mail';let asked='';
  const code=el('input','field');code.id='pf-code';code.inputMode='numeric';code.autocomplete='one-time-code';code.maxLength=9;code.placeholder='0000 0000';code.setAttribute('aria-label',t('cs.pf.code'));
  const codeGo=btn(t('cs.pf.code_go'),'primary','');codeGo.id='pf-code-go';const codeBox=el('div','pfcode',[el('p','',t('cs.pf.code_s')),el('div','pfin',[code,codeGo])]);codeBox.hidden=true;
  const post=async(path,body)=>{const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.code==='admin_code'?t('cs.pf.code_bad'):(j.error||r.statusText));return j};
  mail.onclick=async()=>{mail.disabled=true;status.replaceChildren();try{asked=(await post('/v1/admin/signin/mail',{})).challenge_id;code.value='';codeBox.hidden=false;first.open=false;code.focus();setTimeout(()=>{mail.disabled=false},30000)}catch(e){mail.disabled=false;status.replaceChildren(note(e.message,'bad'))}};
  codeGo.onclick=async()=>{codeGo.disabled=true;status.replaceChildren();try{token=(await post('/v1/admin/signin/code',{challenge_id:asked,code:code.value})).session;up=null;faceIn=true;await b.onclick()}catch(e){status.replaceChildren(note(e.message,'bad'));code.select()}finally{codeGo.disabled=false}};
  code.onkeydown=(e)=>{if(e.key==='Enter')codeGo.click()};
  const first=el('details','pffirst',[el('summary','',t('cs.pf.first')),el('p','fine',t('cs.pf.face_or')),el('div','pfin',[tok,b]),el('p','fine',t('cs.pf.token_note'))]);first.id='pf-first';
  const door=el('div','card auth pfdoor',[el('span','pfmark',[ic('feather')]),el('h1','',t('cs.pf.door_h')),el('p','',t('cs.pf.door_s')),face,el('div','pfways',[phone,mail]),codeBox,status,first]);
  const gate=el('div','pfgate');
  document.body.classList.add('pf');
  const sky=el('canvas','pfsky');sky.setAttribute('aria-hidden','true');let turns=false;
  const show=(inside)=>{view().replaceChildren(...(inside?[el('div','head',[el('div','',[el('h1','',t('cs.pf.title')),el('p','lede',t('cs.pf.lede'))]),el('div','tools',[gate])]),out]:[sky,door,out]));if(!inside&&!turns){turns=true;pfGlobe()}};
  function signOut(){keys.gone=true;keys=pkStore();token='';tok.value='';up=null;code.value='';codeBox.hidden=true;out.replaceChildren();show(false);face.focus()}
  ${/* Each named admin's own passkey (cloud/src/adminPasskeys.ts): registered once, then a fresh step-up with it for this
     key, kept in this closure only, like the key. A 403 that asks for one starts its ceremony, once, then asks again. */""}
  let up=null;
  const adminCall=async(path,body)=>{const h={authorization:'Bearer '+token};if(body)h['content-type']='application/json';if(up&&up.exp>Date.now())h['x-purser-admin-step-up']=up.token;
    const r=await fetch(path,body?{method:'POST',headers:h,body:JSON.stringify(body)}:{headers:h});const j=await r.json().catch(()=>({}));return {r,j}};
  ${/* The first passkey is asked for in the page's own card (16 Dec 2026), not the browser's pop-up: yes makes it, no
     shows nothing. A device that cannot save one (a private window on Windows) is told why, and nothing is registered. */""}
  const askPasskey=()=>new Promise((res)=>{const mk=btn(t('cs.pf.pk_make'),'primary','scan-face');mk.id='pf-pk-make';const ph=btn(t('cs.passkey_use_phone'),'','');ph.id='pf-pk-phone';const no=el('button','linkish',t('cs.pf.pk_later'));no.type='button';
    const card=el('div','pfpk',[el('span','pfpk-pic',[ic('scan-face')]),el('div','pfpk-t',[el('h3','',t('cs.pf.pk_h')),el('p','',t('cs.pf.pk_s'))]),el('div','pfpk-a',[mk,ph,no])]);card.id='pf-pk';
    out.replaceChildren(card);mk.focus();mk.onclick=()=>{mk.disabled=ph.disabled=no.disabled=true;res('here')};
    ph.onclick=()=>{mk.disabled=ph.disabled=no.disabled=true;res('phone')};no.onclick=()=>{out.replaceChildren();res(false)}});
  async function adminPasskey(register){
    if(register){const where=await askPasskey();if(!where)throw new Error(t('cs.pf.passkey_needed'));const phone=where==='phone';
      const ch=(await adminCall('/v1/admin/passkey/challenge',{purpose:'register'})).j;if(!ch.challenge)throw new Error(ch.error||t('cs.pf.passkey_needed'));
      let made;try{made=await navigator.credentials.create({publicKey:{rp:{id:CFG.rpId,name:'Purser Cloud'},user:{id:crypto.getRandomValues(new Uint8Array(16)),name:'platform admin',displayName:'Purser platform admin'},challenge:crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{userVerification:'required',residentKey:'preferred'},attestation:'none',timeout:120000,...pkPhone(phone)}})}
      catch(e){out.replaceChildren();throw new Error(t('cs.pf.passkey_save_failed'))}
      const spki=new Uint8Array(made.response.getPublicKey());const pt=spki.slice(spki.length-65);if(pt[0]!==4)throw new Error(t('cs.not_p256'));
      const signed=await navigator.credentials.get({publicKey:{challenge:await signInCh(ch.challenge),rpId:CFG.rpId,allowCredentials:[{type:'public-key',id:made.rawId}],userVerification:'required',timeout:120000}});
      const reg=await adminCall('/v1/admin/passkey',{challenge_id:ch.challenge_id,credential_id:b64u(made.rawId),x:b64u(pt.slice(1,33)),y:b64u(pt.slice(33,65)),assertion:assertionOf(signed)});if(!reg.r.ok)throw new Error(reg.j.error||reg.r.statusText);
      out.replaceChildren();status.replaceChildren(note(t('cs.pf.passkey_done'),'ok'))}
    const ch=(await adminCall('/v1/admin/passkey/challenge',{purpose:'step-up'})).j;if(!ch.challenge)throw new Error(ch.error||t('cs.pf.passkey_needed'));
    const c=await navigator.credentials.get({publicKey:{challenge:await signInCh(ch.challenge),rpId:CFG.rpId,userVerification:'required',timeout:120000}});
    const s=await adminCall('/v1/admin/step-up',{challenge_id:ch.challenge_id,credential_id:b64u(c.rawId),assertion:assertionOf(c)});if(!s.r.ok)throw new Error(s.j.error||s.r.statusText);
    up={token:s.j.step_up,exp:Date.now()+s.j.expires_in*1000-5000}}
  const faceToken=async(byPhone)=>{const cr0=await fetch('/v1/admin/signin/challenge',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});const ch=await cr0.json().catch(()=>({}));if(!cr0.ok||!ch.challenge)throw new Error(ch.error||cr0.statusText);
      const cr=await navigator.credentials.get({publicKey:{challenge:await signInCh(ch.challenge),rpId:CFG.rpId,userVerification:'required',timeout:120000,...pkPhone(byPhone)}});
      const r=await fetch('/v1/admin/signin',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({challenge_id:ch.challenge_id,credential_id:b64u(cr.rawId),assertion:assertionOf(cr)})});const j=await r.json().catch(()=>({}));
      if(!r.ok)throw new Error(j.code==='admin_passkey_unknown'?t('cs.pf.face_unknown'):(j.error||r.statusText));
      token=j.session;up={token:j.step_up,exp:Date.now()+j.expires_in*1000-5000}};
  const faceSign=(byPhone)=>async()=>{face.disabled=phone.disabled=true;status.replaceChildren();
    try{await faceToken(byPhone);faceIn=true;await b.onclick()}
    catch(e){status.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.face_stop'):e.message,'bad'))}finally{face.disabled=phone.disabled=false}};
  face.onclick=faceSign(false);phone.onclick=faceSign(true);
  b.onclick=async()=>{b.disabled=true;status.replaceChildren();if(faceIn)faceIn=false;else{token=tok.value.trim();up=null;
      if(/^pck_/.test(token)){token=tok.value='';const go=el('a','btn',t('cs.pf.pilot_open'));go.href='#/sign-in';status.replaceChildren(note(t('cs.pf.err_starter'),'warn'),go);b.disabled=false;return}}
    try{let {r,j}=await adminCall('/v1/admin/companies');
      if(r.status===403&&(j.code==='admin_passkey_required'||j.code==='admin_step_up_required')){await adminPasskey(j.code==='admin_passkey_required');({r,j}=await adminCall('/v1/admin/companies'))}
      ${/* A key the cloud does not know (16 Dec 2026): say what is missing and the next step, not only the API's words. */""}
      if(r.status===401)throw new Error(/^pak_/.test(token)?t('cs.pf.err_unknown'):t('cs.pf.err_shape'));
      if(!r.ok)throw new Error(j.error||r.statusText);
      tok.value='';const so=el('button','linkish',t('cs.pf.sign_out'));so.type='button';so.onclick=signOut;
      show(true);gate.replaceChildren(el('span','pfchip',[ic('shield-check'),el('span','',t('cs.pf.admin')),el('span','dot','·'),so]));
      ${/* The list, drawn again after a company is made (16 Dec 2026: it still said "No companies yet"); made is what the
         new-company card says then (the invite link), kept as it was.
         18 Dec 2026: a pilot's window (30 days, 100 own invoices) and, once it ends or nears it, the owner extends it
         (POST /v1/admin/tenants/{id}/pilot/window, 30 more days and 100 more invoices) with a reason: opsPilot (./consolePilotOps.ts).
         One platform action, with this admin's passkey step-up when the API asks for it; its answer, or its words as an error. */""}
      const opsCall=async(path,body)=>{let {r,j}=await adminCall(path,body);
        if(r.status===403&&(j.code==='admin_passkey_required'||j.code==='admin_step_up_required')){await adminPasskey(j.code==='admin_passkey_required');({r,j}=await adminCall(path,body))}
        ${/* In with a code by e-mail, and this needs the passkey: asked for here, once, and the page goes on with it. */""}
        if(r.status===403&&j.code==='admin_face_needed'){await faceToken(false);({r,j}=await adminCall(path,body))}
        if(!r.ok)throw Object.assign(new Error(j.code==='admin_face_needed'?t('cs.pf.face_needed'):(j.error||r.statusText)),{code:j.code});return j};
      const draw=async(j,made)=>{
      const tt=j.totals,all=j.companies,cs=all.filter((c)=>!c.closed),gone=all.filter((c)=>c.closed);const act=cs.filter(c=>c.airwallex&&c.airwallex.status==='active').length,none=cs.filter(c=>!c.airwallex).length,chk=cs.length-act-none;
      const fees=sum(tt.fees);
      const split=el('div','card tile wide',[el('div','l',[ic('shield-check'),t('cs.pf.split')]),segbar([{l:t('cs.pf.s.active'),v:act,t:String(act)},{l:t('cs.pf.s.checking'),v:chk,t:String(chk)},{l:t('cs.pf.s.none'),v:none,t:String(none)}],t('cs.pf.split'))]);
      const tiles=el('div','tiles pf'+(cs.length?'':' none'),[tile(t('cs.pf.companies'),'users',String(cs.length),null),split,tile(t('cs.pf.payouts'),'arrow-up-right',sum(tt.payouts)||t('none'),null),tile(t('cs.pf.fees'),'wallet',fees||t('cs.pf.no_fees'),null,fees?null:'quiet')]);
      ${/* Each company's bar is its payouts in the cloud's main currency, against the largest: one hue, the amount beside it. */""}
      const mainCur=Object.entries(tt.payouts||{}).sort((x,y)=>toCents(y[1])-toCents(x[1]))[0];const maxP=mainCur?Math.max(...cs.map(c=>toCents((c.payouts.totals||{})[mainCur[0]]))):0;
      const tbl=el('table','table pft',[el('thead','',[el('tr','',[el('th','',t('cs.pf.company')),el('th','',t('cs.pf.account')),el('th','',t('cs.pf.payouts')),el('th','r',t('cs.pf.fees')),el('th','',t('cs.pf.last_push'))])])]);const tb=el('tbody','');
      for(const c of [...cs,...gone]){const aw=c.airwallex;const pc=mainCur?toCents((c.payouts.totals||{})[mainCur[0]]):0;
        tb.append(el('tr',c.closed?'gone':'',[el('td','pco',[av(c.name),el('span','',[el('b','',c.name),el('span','sub',[el('code','idc',c.slug),c.closed?' · '+t('cs.pf.closed'):'']),c.pilot?opsPilot(c,opsCall):null,agreementCell(c,opsCall)])]),
          el('td','',aw?[el('span','pill '+(aw.status==='active'?'ok':['refused','closed'].includes(aw.status)?'bad':'warn'),tk('cs.awx.status.'+aw.status,aw.status)),aw.account_id?el('span','sub',[el('code','idc',aw.account_id)]):null]:el('span','pill',t('cs.awx.none'))),
          lab(el('td','pay',[el('span','pv',[el('b','num',sum(c.payouts.totals)||'–'),el('span','sub',[t('cs.pf.paid',{n:c.payouts.count}),c.waiting?' · '+t('cs.pf.waiting',{n:c.waiting}):''])]),mainCur?meter(pc,maxP):null]),t('cs.pf.payouts')),
          lab(el('td','r',sum(c.fees)||t('cs.pf.no_fees')),t('cs.pf.fees')),lab(el('td','',c.last_push?stamp(c.last_push):t('cs.pf.never')),t('cs.pf.last_push'))]));
        ${/* Its start link while nobody started it, and a pilot's limits (./consolePilotOps.ts). */""}
        const more=opsRow(c,opsCall);if(more)tb.append(more)}
      if(!cs.length)tb.prepend(el('tr','',[el('td','',t('cs.pf.none')),el('td',''),el('td',''),el('td',''),el('td','')]));
      tbl.append(tb);${/* Closed companies step aside until asked for: a clean page to start on. */""}
      const old=gone.length?el('button','linkish pf-gone',t('cs.pf.gone',{n:gone.length})):null;if(old){old.type='button';const hide=(h)=>{tbl.classList.toggle('open-only',h);old.setAttribute('aria-expanded',String(!h))};hide(true);old.onclick=()=>hide(!tbl.classList.contains('open-only'))}
      ${/* A new company and its first owner (POST /v1/admin/tenants), with this admin's passkey step-up like every platform
         action: the starter key is shown once, here only, for the owner's first passkey (#/start); never stored. */""}
      const nf=(id,ph)=>{const i=el('input','field');i.id=id;i.placeholder=t(ph);i.setAttribute('aria-label',t(ph));i.autocomplete='off';return i};
      const nSlug=nf('pf-new-slug','cs.pf.new.slug'),nName=nf('pf-new-name','cs.pf.new.name'),nOwner=nf('pf-new-owner','cs.pf.new.owner');
      const nPilot=el('input','');nPilot.type='checkbox';nPilot.id='pf-new-pilot';nPilot.checked=true;
      ${/* The company's language: its pages', and the invite's, which opens in it (the owner can still switch there). */""}
      const nLang=el('select','field');nLang.id='pf-new-language';for(const [v,l] of [['nl','Nederlands'],['en','English']]){const o=el('option','',l);o.value=v;if(v===L.lang)o.selected=true;nLang.append(o)}
      const nBtn=btn(t('cs.pf.new.make'),'primary','users');const nOut=el('div','');nOut.setAttribute('role','status');
      ${/* A pilot is made only with its business identity check (./consoleKyb.ts): asked here, judged by the API. */""}
      const kyb=kybForm(nName,()=>nOut.replaceChildren());nPilot.onchange=()=>{kyb.box.hidden=!nPilot.checked};
      nBtn.onclick=async()=>{const k=nPilot.checked?kyb.read():null;if(k&&k.error){nOut.replaceChildren(note(k.error,'bad'));return}nBtn.disabled=true;nOut.replaceChildren();
        const body={slug:nSlug.value.trim().toLowerCase(),name:nName.value.trim(),owner:{display_name:nOwner.value.trim()},language:nLang.value,sandbox:true,pilot:nPilot.checked,...(k?{kyb:k.body}:{})};
        try{const j=await opsCall('/v1/admin/tenants',body).catch((e)=>{kyb.refused(e.code);throw e});
          const key=el('code','idc',j.api_key);const cp=btn(t('cs.pf.new.copy'),'','copy');cp.onclick=()=>{navigator.clipboard&&navigator.clipboard.writeText(j.api_key)};
          ${/* The invite link (16 Dec 2026): one click for the owner. The address and the key ride in the fragment, which a
             browser never sends; made here from this answer and kept nowhere. */""}
          const link=CFG.origin+'/#/start?c='+encodeURIComponent(j.tenant.slug)+'&k='+encodeURIComponent(j.api_key)+'&l='+body.language;
          const lk=el('code','idc',link);lk.id='pf-invite-link';const lcp=btn(t('cs.pf.new.copy_link'),'primary r','copy');lcp.id='pf-invite-copy';lcp.onclick=()=>{navigator.clipboard&&navigator.clipboard.writeText(link)};
          const said=[note(t('cs.pf.new.done',{slug:j.tenant.slug}),'ok'),el('p','',t('cs.pf.new.link_h')),el('div','row2',[lk,lcp]),el('p','fine',t('cs.pf.new.link_next')),j.mail?(j.mail.routed?note([ic('mail'),' ',t('cs.pf.new.mail_ok'),' ',el('b','mono',j.mail.address)],'ok'):note(t('cs.pf.new.mail_no',{why:j.mail.why}),'warn')):null,el('details','',[el('summary','',t('cs.pf.new.key_h')),el('div','row2',[key,cp]),el('p','fine',t('cs.pf.new.next'))])];
          const again=await adminCall('/v1/admin/companies');if(again.r.ok)draw(again.j,said);else nOut.replaceChildren(...said)}
        catch(e){nOut.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message,'bad'))}finally{nBtn.disabled=false}};
      ${/* 27 Dec 2026: why /v1/health says that security is not ok (GET /v1/admin/security-log): each alarm of the last day and
         each finding that stands, with its company. The log's own words, never the event's address or person. */""}
      const alarms=el('div','card pfnew',[el('div','l',[ic('shield-check'),t('cs.pf.al.h')])]);alarms.id='pf-alarms';
      (async()=>{const from=new Date(Date.now()-864e5).toISOString(),log=async(k)=>opsCall('/v1/admin/security-log?limit=100&kind='+k+'&since='+encodeURIComponent(from)),who=(id)=>(cs.find((c)=>c.id===id)||{}).name||id||t('cs.pf.al.all'),said=(x)=>String(x||'').replace(/_/g,' ');
        const raised=await log('alarm.raised'),seen=[...(await log('integrity.alarm')).items,...(await log('tamper.alarm')).items].filter((x)=>!x.standing&&x.detail.no_channel_yet!=='yes'&&!String(x.detail.alarm||'').startsWith('no:')),stand=raised.standing.filter((x)=>x.last_seen_at>from);
        const rows=[...stand.map((x)=>[said(x.what),who(x.tenant_id),x.first_at,x.seen]),...seen.filter((x)=>!stand.some((y)=>y.what===x.detail.what&&y.tenant_id===x.tenant_id)).map((x)=>[said(x.detail.what||x.kind),who(x.tenant_id),x.at,1]),...raised.items.filter((x)=>!['integrity','tamper'].includes(x.detail.rule)).map((x)=>[said(x.detail.rule),who(null),x.at,1])];
        ${/* The same alarm of the same company again is one line with its count, so a noisy one never pushes another off the page. */""}
        const once=new Map();for(const [w,c,at,k] of rows){const o=once.get(w+'\u0001'+c);if(o){o[3]+=k;if(at<o[2])o[2]=at}else once.set(w+'\u0001'+c,[w,c,at,k])}
        alarms.classList.toggle('calm',!rows.length);alarms.append(rows.length?el('ul','plain',[...once.values()].slice(0,40).map(([w,c,at,k])=>el('li','',[el('b','',w),el('span','sub',c+' \u00B7 '+t('cs.pf.al.since',{when:stamp(at)})+(k>1?' \u00B7 '+k+'\u00D7':''))]))):note(t('cs.pf.al.none'),'ok'))
      })().catch((e)=>{if(!(e instanceof Expired))alarms.append(note(e.message,'warn'))});
      const make=el('details','card pfnew pf-make',[el('summary','l',[ic('users'),t('cs.pf.new.title'),ic('chevron-down')]),el('div','pfin',[nSlug,nName,nOwner]),fld(t('cs.pf.new.language'),nLang),el('label','fine',[nPilot,' ',t('cs.pf.new.pilot')]),kyb.box,el('div','row2',[nBtn]),nOut]);
      make.id='pf-make';if(made){make.open=true;nOut.replaceChildren(...made)}
      ${/* The testers' notes (18 Dec 2026, the tester portal): the operator reads them here, by company name. */""}
      ${/* An answer to a note that waited for one takes it off the list of what to do: read again then. */""}
      let ends=null,fb=null;try{const f=await adminCall('/v1/admin/feedback');if(f.r.ok){fb=el('section','section',[notesCard(f.j.items,opsCall,(id)=>(ends||[]).some((x)=>x.requests.some((r)=>r.id===id&&!r.handled_at))?redraw():null)]);fb.n=f.j.items.length}else fb=el('section','section',[note(f.j.error||t('cs.load_failed',{error:'HTTP '+f.r.status}),'bad')])}catch(e){}
      ${/* 23 Dec 2026 (./consolePilotKeys.ts): the pilot keys and how far each got come first; the companies and the notes are a tab away. */""}
      let far=[],bud=null,kpi=null;try{const g=await opsCall('/v1/admin/progress');far=g.companies;bud=g.claude;kpi=g.kpis}catch(e){}
      ${/* 24 Dec 2026 (./consoleClosing.ts): the pilots at their end, above it all while there are any: somebody may be waiting for an answer. */""}
      try{const e=await adminCall('/v1/admin/pilot/ends');if(e.r.ok)ends=e.j.items}catch(e){}
      ${/* 28 Dec 2026 (./consolePilotAsks.ts): who asked for a pilot, read from the website's desk; not there: said in its own tab. */""}
      let asks=null;try{const a=await adminCall('/v1/admin/pilot-requests');asks=a.r.ok?a.j:{error:a.j.error||'HTTP '+a.r.status}}catch(e){asks={error:e.message}}
      const redraw=async()=>{const again=await adminCall('/v1/admin/companies');if(!again.r.ok)throw new Error(again.r.status===401?inLang(['Your login ended. Log in again above.','Je login is afgelopen. Log hierboven opnieuw in.']):again.j.error||'HTTP '+again.r.status);await draw(again.j,null)};
      const notes=el('div','',fb?[fb]:[]);
      const wts=opsWaits(j,opsCall,redraw);
      out.replaceChildren(...(wts?[wts]:[]),alarms,...pkTabs([{k:'asks',n:asks&&asks.requests?asks.requests.filter((r)=>r.status==='new'&&!r.unconfirmed).length:0,box:el('div','',asksCard(asks,opsCall,cs.map((c)=>c.slug),keys,redraw))},{k:'keys',box:el('div','',[...[pilotEndsCard(opsCall,ends,redraw)].filter(Boolean),pkTiles(far),...[pkKpis(kpi,far),pkBudget(bud)].filter(Boolean),pilotKeysCard(opsCall,cs.map((c)=>c.slug),redraw,keys),progressCard(opsCall,far,redraw,keys,kpi)])},
        {k:'companies',n:cs.length,box:el('div','',[tiles,el('section','section',[el('div','card list pfl',[el('div','scroll',tbl)]),old]),el('section','section',[make]),el('section','section pf-more',[leakContactsBox(opsCall),copiesBox(opsCall),subprocessorsBox(opsCall)])])},...(fb?[{k:'notes',n:fb.n,box:notes}]:[])]))};
      draw(j,null)}
    catch(e){token='';up=null;status.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message,'bad'))}finally{b.disabled=false}};
  tok.onkeydown=(e)=>{if(e.key==='Enter')b.click()};
  show(false);
}
`;

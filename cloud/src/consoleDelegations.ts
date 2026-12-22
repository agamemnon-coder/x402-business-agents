// Delegation chains on Purser Cloud's agent passports page (#/passports, 20 Dec 2026; src/agentpass/delegation.ts,
// cloud/src/agentPassRoutes.ts, docs/security/agent-passport.md).
//
//   Chains   each passport's sub-passports as a tree (GET /v1/agents/delegations, tenant-scoped): the sub-agent, the
//            limits of each link (per payment, day and month: never wider than the link above it), its window and
//            action scopes, and its status: live, revoked (it or a passport above it), or expired.
//   Revoke   an owner or the CFO, signed in, revokes a live sub-passport (POST /v1/agents/delegations/{sha256}/revoke,
//            which refuses a key and every other role, 403): it and every link below it are refused from then on. The
//            button is shown to an owner or the CFO only; the route decides.
//
// Nothing here approves or pays. Every value from the API is set as text (the console's el, never markup). The script is
// appended to the passports page's (./consolePassports.ts) and so runs inside the console's one script, under its CSP
// nonce (cloud/src/console.ts); it uses the console's el, btn, ic, note, api, stateBox and Expired, and the passports
// page's agpMoney. Layout from the passports page's own classes; the tree's indent is set through the CSSOM (no style
// attribute in markup).

export const DELEGATIONS_JS = String.raw`
const AGD_W={en:{h:'Delegation chains',lede:'Sub-passports an agent cut from its passport for a sub-agent: never wider than the link above it. Revoking one refuses it and every link below it.',
  none:'No sub-passports yet.',none_sub:'An agent registers the sub-passport it cut for a sub-agent with Purser; it shows here under its passport.',
  live:'live',active:'active',revoked:'revoked',expired:'expired',revoke:'Revoke',confirm:'Revoke this sub-passport and every link below it? This cannot be undone.',
  done:'Revoked: it and every link below it are refused from now on.',fail:'The sub-passports could not be read.',link:'link {n}',
  limits:'per payment {p} · day {d} · month {m}',until:'until {t}',scopes:'Scopes:',no_scopes:'none',registered:'registered {t}',
  cfo_only:'An owner or the CFO revokes a sub-passport.',other:'passport {sha}',tree:'Sub-passports of {agent}'},
nl:{h:'Delegatieketens',lede:'Subpaspoorten die een agent uit zijn paspoort sneed voor een subagent: nooit ruimer dan de schakel erboven. Eén intrekken weigert die en elke schakel eronder.',
  none:'Nog geen subpaspoorten.',none_sub:'Een agent registreert het subpaspoort dat hij voor een subagent sneed bij Purser; het staat dan hier onder zijn paspoort.',
  live:'geldig',active:'geldig',revoked:'ingetrokken',expired:'verlopen',revoke:'Intrekken',confirm:'Dit subpaspoort en elke schakel eronder intrekken? Dit kan niet ongedaan worden.',
  done:'Ingetrokken: het en elke schakel eronder worden vanaf nu geweigerd.',fail:'De subpaspoorten konden niet gelezen worden.',link:'schakel {n}',
  limits:'per betaling {p} · dag {d} · maand {m}',until:'tot {t}',scopes:'Rechten:',no_scopes:'geen',registered:'geregistreerd {t}',
  cfo_only:'Een eigenaar of de CFO trekt een subpaspoort in.',other:'paspoort {sha}',tree:'Subpaspoorten van {agent}'}};
const agdw=(k,v)=>{let s=(AGD_W[NL?'nl':'en']||AGD_W.en)[k]||AGD_W.en[k]||k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
// The status of a chain's link as the route gives it (live, revoked, expired), or a passport's (active, revoked, expired).
const agdChip=(st)=>el('span','pill '+(st==='live'||st==='active'?'ok':st==='revoked'?'warn':''),agdw(st==='live'||st==='active'||st==='revoked'||st==='expired'?st:'expired'));
const agdLimits=(m)=>agdw('limits',{p:agpMoney(Number(m.per_payment_cents)||0,String(m.currency||'')),d:agpMoney(Number(m.per_day_cents)||0,''),m:agpMoney(Number(m.per_month_cents)||0,'')});
const agdList=(role)=>{const ul=el('ul','');ul.setAttribute('role',role);ul.style.listStyle='none';ul.style.margin='0';ul.style.padding='0';ul.style.display='grid';ul.style.gap='8px';return ul};
async function agpChains(box,ps,can){
  box.replaceChildren(el('h2','',agdw('h')),el('p','vx-fine',agdw('lede')));
  let D;
  try{D=await api('/v1/agents/delegations')}catch(e){if(e instanceof Expired)throw e;box.append(note(agdw('fail'),'bad'));return}
  const ds=(D&&Array.isArray(D.delegations)?D.delegations:[]).filter((d)=>d&&typeof d.sha256==='string'&&typeof d.root_sha256==='string');
  if(!ds.length){box.append(stateBox('info','key-round',agdw('none'),agdw('none_sub'),[]));return}
  if(!can)box.append(el('p','vx-fine',agdw('cfo_only')));
  const node=(d,level)=>{
    const m=d.mandate||{},msg=el('div','');msg.setAttribute('role','status');
    const rv=btn(agdw('revoke'),'mini','octagon-x');rv.hidden=!can||d.status!=='live';
    rv.onclick=async()=>{if(!confirm(agdw('confirm')))return;rv.disabled=true;
      try{await api('/v1/agents/delegations/'+encodeURIComponent(d.sha256)+'/revoke',{method:'POST'});await agpChains(box,ps,can);box.append(note(agdw('done'),'ok'))}
      catch(e){if(e instanceof Expired)throw e;rv.disabled=false;msg.replaceChildren(note(e.message||String(e),'bad'))}};
    const sha=el('code','idc',String(d.sha256).slice(0,16)+'…');sha.title=String(d.sha256);
    const item=el('div','agp-item',[
      el('div','l',[ic('key-round'),el('b','',String(d.agent_name||d.agent_id||'')),el('span','sub mono',String(d.agent_id||'')),agdChip(d.status),el('span','sub',agdw('link',{n:Number(d.depth)||0}))]),
      el('p','fine num',agdLimits(m)+' · '+agdw('until',{t:String(m.valid_until||'').slice(0,10)})),
      el('p','fine',[agdw('scopes')+' '+(Array.isArray(d.scopes)&&d.scopes.length?d.scopes.map(String).join(', '):agdw('no_scopes'))+' · ',sha,' · '+agdw('registered',{t:String(d.registered_at||'').slice(0,10)})]),
      el('div','row2',[rv]),msg]);
    const li=el('li','',[item]);li.setAttribute('role','treeitem');li.setAttribute('aria-level',String(level));
    const kids=ds.filter((x)=>x.parent_sha256===d.sha256&&Number(x.depth)===Number(d.depth)+1);
    if(kids.length&&level<3){const ul=agdList('group');ul.style.paddingInlineStart='20px';ul.style.marginTop='8px';ul.style.borderInlineStart='1px solid var(--cl-line)';for(const k of kids)ul.append(node(k,level+1));li.append(ul)}
    return li};
  for(const r of [...new Set(ds.map((d)=>d.root_sha256))]){
    const p=ps.find((x)=>x.sha256===r),m=(p&&p.mandate)||{};
    const st=p?(p.revoked_at?'revoked':m.valid_until&&Date.parse(m.valid_until)<=Date.now()?'expired':'active'):null;
    const name=p?String(p.agent_id):agdw('other',{sha:String(r).slice(0,12)+'…'});
    const tree=agdList('tree');tree.setAttribute('aria-label',agdw('tree',{agent:name}));
    for(const d of ds.filter((x)=>x.root_sha256===r&&Number(x.depth)===1))tree.append(node(d,1));
    box.append(el('div','agp-list',[el('div','l',[ic('shield-check'),el('b','',name),st?agdChip(st):null,p?el('span','sub num',agdLimits(m)):null]),tree]))}
}
`;

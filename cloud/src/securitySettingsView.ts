// The company's Security settings in the console (#/security-settings; X-PLAN-098, X-PLAN-099): one page for the CFO
// policy's keys that decide who may pay what and how an approval is made (src/policy/securitySettings.ts; GET and POST
// /v1/engine/policy/security). It shows what the engine answers and adds no rule of its own:
//   - each group (limits per agent, card and payee; four eyes; cooling-off; the post-quantum leg; the call-back; the
//     second person) with its settings as they stand, each under the rule's own label;
//   - "Save" sends only what changed in that group. The engine decides what tightens (written at once) and what loosens
//     (it needs a fresh passkey check: the console's api() asks for Face ID once on 403 step_up_required, then the CFO's
//     passkey over the exact change on the approval screen, /approve/{id}; a second person above the threshold).
// Nothing here approves anything. Elements only through el(), text as text; one column on a phone. Words in
// src/ui/i18n.ts (cs.ss.*).

export const SECURITY_SETTINGS_JS = String.raw`
// --- Security settings (#/security-settings; ./securitySettingsView.ts) -------------------------------------------------
const SS_GROUPS=['agent_limits','card_limits','payee_limits','four_eyes','cooling_off','pq_leg','callback','second_person'];
// One setting's control: a choice as a select, an amount as a decimal field (empty: not set, where the rule allows it).
function ssControl(s){
  const id='ss-'+s.key.replace(/[^a-z0-9]/gi,'-');
  let input;
  if(s.kind==='choice'){input=el('select','');for(const c of s.choices||[]){const o=el('option','',c);o.value=c;if(c===s.value)o.selected=true;input.append(o)}}
  else{input=el('input','');input.type='text';input.inputMode='decimal';input.autocomplete='off';input.value=s.value;input.placeholder=s.kind==='optional_money'?t('cs.ss.not_set'):'0.00'}
  input.id=id;input.dataset.key=s.key;input.dataset.was=s.value;
  const lab=el('label','',[s.label,s.unit&&s.kind!=='choice'?' ('+s.unit+')':'']);lab.htmlFor=id;
  return el('div','ss-row',[lab,input])}
function ssResult(r){
  const out=[];
  if(r.applied&&r.applied.length)out.push(note(t('cs.ss.applied',{list:r.applied.map((c)=>c.label+': '+(c.from||t('cs.ss.not_set'))+' → '+(c.to||t('cs.ss.not_set'))).join('; ')}),'ok'));
  if(r.proposal){const a=el('a','btn primary',t('cs.ss.open_approval'));a.href='/approve/'+encodeURIComponent(r.proposal.id);
    out.push(el('div','',[note(t('cs.ss.proposed',{id:r.proposal.id,list:(r.proposed||[]).map((c)=>c.label+': '+(c.from||t('cs.ss.not_set'))+' → '+(c.to||t('cs.ss.not_set'))).join('; ')}),'warn'),el('div','row2',[a])]))}
  return out}
async function securitySettingsView(){const onPage=running();
  title(t('cs.ss.title'));const m=await me();
  if(!CFG.engine||m.kind!=='session'){if(!onPage())return;view().replaceChildren(head(t('cs.ss.title')),note(t('cs.ss.session_only'),'bad'));return}
  const area=await api('/v1/engine/policy/security');
  const rules=el('ul','plain ss-rules',[el('li','',t('cs.ss.rule_tight')),el('li','',t('cs.ss.rule_loose')),
    el('li','',area.second_person_eur?t('cs.ss.rule_second',{amount:area.second_person_eur}):t('cs.ss.rule_second_off'))]);
  const cards=area.groups.filter((g)=>SS_GROUPS.includes(g.id)&&g.settings.length).map((g)=>{
    const rows=g.settings.map(ssControl);const msg=el('div','');msg.setAttribute('role','status');msg.setAttribute('aria-live','polite');
    const save=btn(t('cs.ss.save'),'primary','check');
    save.onclick=async()=>{
      const changes=rows.map((r)=>r.querySelector('[data-key]')).filter((i)=>i.value!==i.dataset.was).map((i)=>({key:i.dataset.key,to:i.value.trim()}));
      if(!changes.length){msg.replaceChildren(note(t('cs.ss.nothing'),'info'));return}
      save.disabled=true;msg.replaceChildren();
      try{
        // A limit agents pay alone goes up: the worst case first (./worstCaseView.ts). The same question and signature follow.
        const ask=worstQuery(changes);
        if(ask){const [now,then]=await Promise.all([api('/v1/engine/policy/worst-case'),api('/v1/engine/policy/worst-case?'+ask)]),was=now.worst,next=then.worst;
          if(worstMore(was,next)&&!(await worstAsk(msg,was,next,!!NL,now.practice)))return}
        const r=await api('/v1/engine/policy/security',{method:'POST',body:{changes}});msg.replaceChildren(...ssResult(r));
        for(const c of r.applied||[]){const i=rows.map((x)=>x.querySelector('[data-key]')).find((x)=>x.dataset.key===c.key);if(i)i.dataset.was=c.to}}
      catch(e){if(e instanceof Expired)throw e;msg.replaceChildren(note(e.message||String(e),'bad'))}
      finally{save.disabled=false}};
    const c=el('div','card panel ss-group',[el('h2','',t('cs.ss.g.'+g.id)),el('p','sub',t('cs.ss.h.'+g.id)),el('p','muted ss-off',t('cs.ss.off.'+g.id)),...rows,el('div','row2',[save]),msg]);c.id='ss-'+g.id;return c});
  if(!onPage())return;view().replaceChildren(head(t('cs.ss.title'),t('cs.ss.lede')),el('div','card panel',[rules]),el('div','ss',cards));
}
function securitySettingsCard(m){
  if(!CFG.engine||!m||m.kind!=='session')return null;
  const a=el('a','btn primary',[ic('shield-check'),t('cs.ss.card_open')]);a.href='#/security-settings';a.id='ss-open';
  return settingsCard([settingsRow(t('cs.ss.card_h'),t('cs.ss.card_lede'),a)],{id:'security-settings'})}
`;

export const SECURITY_SETTINGS_CSS = `
.ss{display:grid;gap:16px;grid-template-columns:minmax(0,1fr)}
@media (min-width:960px){.ss{grid-template-columns:repeat(2,minmax(0,1fr))}}
.ss-group .ss-row{display:flex;flex-direction:column;gap:4px;margin:10px 0}
.ss-group .ss-row label{font-size:14px;line-height:1.35}
.ss-group .ss-row input,.ss-group .ss-row select{min-height:44px;font:inherit;padding:8px 10px;max-width:100%}
.ss-rules li{margin:4px 0}
`;

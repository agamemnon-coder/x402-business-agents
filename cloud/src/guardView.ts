// Sentinel Guard on the command centre (#/security; GET /v1/security/guard, ./guard.ts): its live incidents, the
// actions it took, and the proposals waiting for an owner. Read only, except two things, both behind the passkey:
//   - undo an action (or dismiss a proposal): POST /v1/security/guard/{id}/undo, which the console's api() sends with a
//     fresh passkey assertion (the route asks for one; ./stepUp.ts ASSERTION_ROUTES);
//   - confirm a proposed emergency stop: the console's existing stop card (stopCard, ./console.ts), which files the stop
//     and has the CFO sign it with the passkey. The guard never pulls the stop.
// Built through el() only, text as text, the console's tokens; one column on a phone.

export const GUARD_WORDS = {
  en: {
    g_h: "Sentinel Guard", g_sub: "Watches this company every five minutes. It only tightens: it never approves, pays or loosens anything, and undoing what it did takes your passkey.",
    g_model: "Triage: {model}", g_triage_off: "Triage off: detectors alone", g_log_ok: "Its log chains", g_log_bad: "Its log does not chain",
    g_canary_ok: "Daily canary seen {when}", g_canary_bad: "Daily canary missed", g_canary_none: "No canary yet",
    g_prop_h: "Waiting for you", g_prop_none: "Nothing waits for you.", g_prop_stop: "Proposed: stop all payments", g_confirm: "Look and decide", g_dismiss: "Dismiss (passkey)",
    g_inc_h: "Live incidents", g_inc_none: "No incident in the last seven days.", g_inc_ai: "Written by Claude (AI) from what a detector found",
    g_act_h: "What the guard did", g_act_none: "Nothing in the last seven days.", g_undo: "Undo (passkey)", g_undone: "Undone by {who} {when}", g_active: "Stands", g_done: "Done",
    a_hold_payment: "Held a payment", a_pause_agent: "Paused an agent", a_freeze_payee: "Froze a payee", a_require_step_up: "Asked for a step-up before approvals", a_alert_owners: "Alerted the owners", a_open_incident: "Opened an incident", a_alarm_pause: "Paused every payment for at most an hour (critical alarm)",
    g_from_detector: "detector", g_from_triage: "triage, backed by a detector", g_failed: "Could not do it: {why}",
  },
  nl: {
    g_h: "Sentinel Guard", g_sub: "Bewaakt dit bedrijf elke vijf minuten. Het verscherpt alleen: het keurt niets goed, betaalt niets en versoepelt niets; ongedaan maken vraagt je passkey.",
    g_model: "Triage: {model}", g_triage_off: "Triage uit: alleen detectoren", g_log_ok: "Het logboek klopt", g_log_bad: "Het logboek klopt niet",
    g_canary_ok: "Dagelijkse kanarie gezien {when}", g_canary_bad: "Dagelijkse kanarie gemist", g_canary_none: "Nog geen kanarie",
    g_prop_h: "Wacht op jou", g_prop_none: "Er wacht niets op je.", g_prop_stop: "Voorgesteld: alle betalingen stoppen", g_confirm: "Bekijk en beslis", g_dismiss: "Afwijzen (passkey)",
    g_inc_h: "Lopende incidenten", g_inc_none: "Geen incident in de laatste zeven dagen.", g_inc_ai: "Geschreven door Claude (AI) op basis van wat een detector vond",
    g_act_h: "Wat de guard deed", g_act_none: "Niets in de laatste zeven dagen.", g_undo: "Ongedaan maken (passkey)", g_undone: "Ongedaan door {who} {when}", g_active: "Staat", g_done: "Gedaan",
    a_hold_payment: "Betaling vastgehouden", a_pause_agent: "Agent gepauzeerd", a_freeze_payee: "Begunstigde bevroren", a_require_step_up: "Extra controle voor goedkeuringen gevraagd", a_alert_owners: "Eigenaren gewaarschuwd", a_open_incident: "Incident geopend", a_alarm_pause: "Alle betalingen hoogstens een uur gepauzeerd (kritiek alarm)",
    g_from_detector: "detector", g_from_triage: "triage, gesteund door een detector", g_failed: "Kon het niet doen: {why}",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const GUARD_VIEW_JS = String.raw`
// --- Sentinel Guard on #/security (./guardView.ts) -----------------------------------------------------------------------
const GD_W=` + json(GUARD_WORDS) + String.raw`;
function gdw(k,v){const W=GD_W[NL?'nl':'en'];let s=W[k]??GD_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s}
// g: GET /v1/security/guard. h: {stamp(iso), btn(text,cls,icon), undo(id), stop()}: undo and stop ask for the passkey.
function guardViewOf(g,el,h){
  const pill=(cls,text)=>el('span','pill sc-pill '+cls,text);
  const msg=el('div','');msg.setAttribute('role','status');
  const withPasskey=(b,run)=>{b.onclick=async()=>{b.disabled=true;try{await run();}catch(e){if(!h.quiet(e))msg.replaceChildren(el('p','note-bad',(e&&e.message)||String(e)))}finally{b.disabled=false}}};
  const cv=g.canary;const canary=cv.drift.length?pill('sev-high',gdw('g_canary_bad')):cv.last_at?pill('sev-none',gdw('g_canary_ok',{when:h.stamp(cv.last_at)})):pill('sev-info',gdw('g_canary_none'));
  const meta=el('div','sc-chips',[pill('sev-info',g.triage==='on'?gdw('g_model',{model:g.model}):gdw('g_triage_off')),canary,pill(g.log_intact?'sev-none':'sev-critical',gdw(g.log_intact?'g_log_ok':'g_log_bad'))]);
  const props=g.proposals.length?el('ul','sc-alarms',g.proposals.map((p)=>{
    const ok=h.btn(gdw('g_confirm'),'danger solid','octagon-x'),no=h.btn(gdw('g_dismiss'),'','x');
    withPasskey(ok,async()=>{const card=await h.stop();if(card)li.replaceWith(card)});withPasskey(no,async()=>{await h.undo(p.id);li.remove()});
    const li=el('li','',[el('b','',gdw('g_prop_stop')),el('span','ad',p.why),el('div','row2',[ok,no])]);li.dataset.id=p.id;return li})):el('p','note-ok',gdw('g_prop_none'));
  const incs=g.incidents.length?el('ul','sc-alarms',g.incidents.map((i)=>{const ai=i.source==='triage';const li=el('li','',[el('span','',[pill('sev-'+i.severity,i.severity),' ',i.title]),el('span','ad',i.explanation),el('span','ad',h.stamp(i.at)+' · '+i.kind+(ai?' · '+gdw('g_inc_ai'):''))]);li.setAttribute('data-ai-generated',ai?'true':'false');return li})):el('p','note-ok',gdw('g_inc_none'));
  const acts=g.actions.filter((a)=>a.action!=='open_incident');
  const actList=acts.length?el('ul','sc-alarms',acts.map((a)=>{
    const state=a.status==='active'?pill('sev-high',gdw('g_active')):a.status==='undone'?pill('sev-none',gdw('g_undone',{who:a.undone_by||'',when:a.undone_at?h.stamp(a.undone_at):''})):pill('sev-info',gdw('g_done'));
    const kids=[el('span','',[el('b','',gdw('a_'+a.action)),' ',a.action==='alert_owners'||a.action==='require_step_up'?'':a.target,' ',state]),el('span','ad',a.why),el('span','ad',h.stamp(a.at)+' · '+gdw(a.origin==='triage'?'g_from_triage':'g_from_detector'))];
    if(a.status==='active'){const u=h.btn(gdw('g_undo'),'','scan-face');withPasskey(u,async()=>{await h.undo(a.id);u.remove();state.replaceWith(pill('sev-none',gdw('g_undone',{who:'',when:''})))});kids.push(el('div','row2',[u]))}
    const li=el('li','',kids);li.dataset.id=a.id;return li})):el('p','note-ok',gdw('g_act_none'));
  const card=el('div','card panel',[el('h2','',gdw('g_h')),el('p','sub',gdw('g_sub')),meta,el('h2','sub-h',gdw('g_prop_h')),props,el('h2','sub-h',gdw('g_inc_h')),incs,el('h2','sub-h',gdw('g_act_h')),actList,msg]);
  card.id='sc-guard';return card;
}
`;

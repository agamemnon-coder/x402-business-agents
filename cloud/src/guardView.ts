// Sentinel Guard on the command centre (#/security; GET /v1/security/guard, ./guard.ts): the emergency stop it proposes,
// then one card for each finding (24 Dec) in the owner's four lines (./guardWords.ts) with what stands because of it, then
// what is over. Read only, except two things, both behind the passkey:
//   - undo an action (or dismiss a proposal): POST /v1/security/guard/{id}/undo, which the console's api() sends with a
//     fresh passkey assertion (the route asks for one; ./stepUp.ts ASSERTION_ROUTES);
//   - confirm a proposed emergency stop: the console's existing stop card (stopCard, ./console.ts), which files the stop
//     and has the CFO sign it with the passkey. The guard never pulls the stop.
// Built through el() only, text as text, the console's tokens; one column on a phone.

export const GUARD_WORDS = {
  en: {
    g_h: "Purser's guard", g_sub: "It looks at your company every five minutes. It can only stop something or tell you. It never approves and never pays.",
    g_model: "Second reading by {model}", g_triage_off: "Works on fixed rules only", g_log_ok: "Its record is unbroken", g_log_bad: "Its record was changed",
    g_canary_ok: "Passed its daily test {when}", g_canary_bad: "Missed its daily test", g_canary_none: "No daily test yet",
    g_prop_h: "Stop all payments?", g_confirm: "Look and decide", g_dismiss: "No, do not stop (passkey)",
    g_case_h: "What stands out", g_case_none: "Nothing stood out in the last seven days.",
    l_0: "What happened", l_1: "How sure", l_2: "Stopped now", l_3: "Do this",
    s_critical: "Critical", s_high: "Serious", s_medium: "Look at this", s_low: "For your information",
    u_hold_payment: "Let payment {t} go on (passkey)", u_freeze_payee: "Let {t} be paid again (passkey)", u_pause_agent: "Let the agent {t} work again (passkey)", u_require_step_up: "Drop the extra Face ID check (passkey)", u_alarm_pause: "Start payments again (passkey)",
    g_undone: "Let go.", g_told: "Told {n} people or channels.", g_told1: "Told 1 person or channel.", g_told0: "This message reached nobody yet. Purser tries again. Set an alert under Settings.", g_told0_all: "The messages about these reached nobody yet. Purser tries again. Set an alert under Settings.", g_ai: "What the AI model wrote about it: {x}",
    g_past_h: "Earlier in the last seven days", a_hold_payment: "Held payment {t}", a_pause_agent: "Paused the agent {t}", a_freeze_payee: "Stopped payments to {t}", a_require_step_up: "Asked for an extra Face ID check", a_alarm_pause: "Stopped every payment for at most an hour",
    g_ended: "ended by itself", g_by: "let go by {who} {when}",
  },
  nl: {
    g_h: "De bewaker van Purser", g_sub: "Kijkt elke vijf minuten naar je bedrijf. Kan alleen iets stilzetten of je waarschuwen. Keurt nooit iets goed en betaalt nooit.",
    g_model: "Tweede lezing door {model}", g_triage_off: "Werkt alleen op vaste regels", g_log_ok: "Het logboek is heel", g_log_bad: "Het logboek is veranderd",
    g_canary_ok: "Dagelijkse test gehaald {when}", g_canary_bad: "Dagelijkse test gemist", g_canary_none: "Nog geen dagelijkse test",
    g_prop_h: "Alle betalingen stoppen?", g_confirm: "Bekijk en beslis", g_dismiss: "Nee, niet stoppen (passkey)",
    g_case_h: "Wat opvalt", g_case_none: "In de laatste zeven dagen viel niets op.",
    l_0: "Wat er gebeurde", l_1: "Hoe zeker", l_2: "Nu stilgezet", l_3: "Doe dit",
    s_critical: "Kritiek", s_high: "Ernstig", s_medium: "Kijk hiernaar", s_low: "Ter informatie",
    u_hold_payment: "Laat betaling {t} doorgaan (passkey)", u_freeze_payee: "Laat {t} weer betaald worden (passkey)", u_pause_agent: "Laat de agent {t} weer werken (passkey)", u_require_step_up: "Haal de extra Face ID-controle weg (passkey)", u_alarm_pause: "Start betalingen weer (passkey)",
    g_undone: "Vrijgegeven.", g_told: "Verteld aan {n} personen of kanalen.", g_told1: "Verteld aan 1 persoon of kanaal.", g_told0: "Dit bericht heeft nog niemand bereikt. Purser probeert het opnieuw. Stel een melding in bij Instellingen.", g_told0_all: "De berichten hierover hebben nog niemand bereikt. Purser probeert het opnieuw. Stel een melding in bij Instellingen.", g_ai: "Wat het AI-model erover schreef: {x}",
    g_past_h: "Eerder in de laatste zeven dagen", a_hold_payment: "Betaling {t} vastgehouden", a_pause_agent: "De agent {t} gepauzeerd", a_freeze_payee: "Betalingen aan {t} stilgezet", a_require_step_up: "Een extra Face ID-controle gevraagd", a_alarm_pause: "Alle betalingen hoogstens een uur stilgezet",
    g_ended: "vanzelf afgelopen", g_by: "vrijgegeven door {who} {when}",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const GUARD_VIEW_JS = String.raw`
${/* --- Sentinel Guard on #/security (./guardView.ts) ----------------------------------------------------------------------- */""}
const GD_W=` + json(GUARD_WORDS) + String.raw`;
function gdw(k,v){const W=GD_W[NL?'nl':'en'];let s=W[k]??GD_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s}
${/* g: GET /v1/security/guard. h: {stamp(iso), btn(text,cls,icon), undo(id), stop()}: undo and stop ask for the passkey. */""}
function guardViewOf(g,el,h){
  const pill=(cls,text)=>el('span','pill sc-pill '+cls,text),lang=NL?'nl':'en';
  ${/* What an answer says stands next to the button it is about. */""}
  const status=()=>{const s=el('div','gd-msg');s.setAttribute('role','status');return s};
  const withPasskey=(b,msg,run)=>{b.onclick=async()=>{b.disabled=true;try{await run();}catch(e){if(!h.quiet(e))msg.replaceChildren(el('p','note-bad',(e&&e.message)||String(e)))}finally{b.disabled=false}}};
  const cv=g.canary;const canary=cv.drift.length?pill('sev-high',gdw('g_canary_bad')):cv.last_at?pill('sev-none',gdw('g_canary_ok',{when:h.stamp(cv.last_at)})):pill('sev-info',gdw('g_canary_none'));
  const meta=el('div','sc-chips gd-meta',[canary,pill(g.log_intact?'sev-none':'sev-critical',gdw(g.log_intact?'g_log_ok':'g_log_bad')),pill('sev-info',g.triage==='on'?gdw('g_model',{model:g.model}):gdw('g_triage_off'))]);
  const four=(lines)=>el('dl','gd-four',lines.flatMap((x,i)=>[el('dt','',gdw('l_'+i)),el('dd','',x)]));
  const none=g.cases.length>1&&g.cases.every((c)=>c.told===0);
  ${/* Written by a model, and marked so for a machine too (EU AI Act, Article 50). */""}
  const aiSaid=(x)=>{const p=el('p','',gdw('g_ai',{x}));p.setAttribute('data-ai-generated','true');return p};
  const caseOf=(c)=>{const msg=status();
    const undo=c.stops.map((s)=>{const u=h.btn(gdw('u_'+s.action,{t:s.target}),'','scan-face');withPasskey(u,msg,async()=>{await h.undo(s.id);u.replaceWith(el('p','note-ok',gdw('g_undone')))});u.dataset.id=s.id;return u});
    return el('li','gd-case',[el('div','gd-top',[pill('sev-'+c.severity,gdw('s_'+c.severity)),el('b','',c.title[lang]),el('span','gd-when',h.stamp(c.at))]),four(c.lines[lang]),
      c.triage?aiSaid(c.triage):null,c.told===0?none?null:el('p','note-bad',gdw('g_told0')):c.told?el('p','',c.told===1?gdw('g_told1'):gdw('g_told',{n:c.told})):null,undo.length?el('div','row2',undo):null,undo.length?msg:null])};
  const props=g.proposals.map((p)=>{const msg=status();
    const ok=h.btn(gdw('g_confirm'),'danger solid','octagon-x'),no=h.btn(gdw('g_dismiss'),'','x');
    withPasskey(ok,msg,async()=>{const card=await h.stop();if(card)li.replaceWith(card)});withPasskey(no,msg,async()=>{await h.undo(p.id);li.remove()});
    const c=g.cases.find((x)=>x.finding===p.finding);
    const li=el('li','gd-case',[c?el('p','',c.lines[lang][0]+' '+c.lines[lang][1]):null,el('div','row2',[ok,no]),msg]);li.dataset.id=p.id;return li});
  const past=g.actions.filter((a)=>a.status!=='active'&&a.action!=='open_incident'&&a.action!=='alert_owners');
  const card=el('div','card panel',[el('h2','',gdw('g_h')),el('p','',gdw('g_sub')),meta,
    props.length?el('h2','sub-h',gdw('g_prop_h')):null,props.length?el('ul','gd-cases',props):null,
    el('h2','sub-h',gdw('g_case_h')),none?el('p','note-bad',gdw('g_told0_all')):null,g.cases.length?el('ul','gd-cases',g.cases.map(caseOf)):el('p','note-ok',gdw('g_case_none')),
    past.length?el('details','gd-past',[el('summary','',gdw('g_past_h')),el('ul','',past.map((a)=>el('li','',gdw('a_'+a.action,{t:a.target})+', '+h.stamp(a.at)+': '+(a.status==='undone'?gdw('g_by',{who:a.undone_by||'',when:a.undone_at?h.stamp(a.undone_at):''}):gdw('g_ended'))+'.')))]):null]);
  card.id='sc-guard';return card;
}
`;

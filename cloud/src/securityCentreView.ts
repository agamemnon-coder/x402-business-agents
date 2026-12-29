// Purser Security's command centre in the console (#/security; GET /v1/security/posture, ./securityCentre.ts): a
// signed-in owner's page, reached from Settings. It shows what the API answers and adds no rule of its own:
//   - the overall posture (the weakest layer's score) and the CBOM's post-quantum coverage;
//   - each defence layer: its status, score, when it was checked (the record's day, or now for this company's runtime
//     layer) and a link to its evidence in the repository;
//   - the open findings, most severe first, each with its evidence, its proposal and the person who approves it;
//   - Purser Sentinel's latest briefing (advisory), or why there is none;
//   - this company's runtime signals in the last 24 hours, and the newest of them by kind and time;
//   - "Download the signals": GET /v1/security/signals as a file, for npm run purser-security -- --signals <file>;
//   - research runs: the scope monitor's verdicts (pass, escalate to a person, terminate), each with its flags;
//   - first, Purser Sentinel's registry: the design score (built and tested) beside the operation score (switched on
//     and verified live), the drift alarms, the advisor's advice (advice only), and each security layer with its
//     status as its evidence gives it, its weight, why it is not further along and the owner step that moves it;
//   - above all of it, Sentinel Guard (./guardView.ts): its incidents, its actions and what waits for the owner.
// 21 Dec 2026: ./consoleSecurity.ts stands above all of it: what needs attention, signing and watching, in plain rows.
// Nothing on it approves, pays or changes anything. It builds elements only through el(), sets text as text (no HTML
// from the API), uses the console's light and dark tokens, and lays out in one column on a phone.
//
// One implementation serves the console and its test (test/purser-security-cloud.test.ts runs securityViewOf with a
// stand-in el()). Words in English and Dutch, as the frame's (./consoleShell.ts).

export const SECURITY_WORDS = {
  en: {
    title: "Security", eyebrow: "Purser Security",
    lede: "Every defence layer, from the money path to the infrastructure, checked by Purser Sentinel. Proposals only: a person approves each one.",
    overall: "Overall posture", of100: "of 100", weakest: "Weakest layer: {name}", record_of: "Record of {day}", signals_at: "Signals read {when}",
    st_ok: "OK", st_watch: "Watch", st_attention: "Needs attention", st_critical: "Critical", st_unmeasured: "Not measured",
    pq_h: "Post-quantum coverage", pq_sub: "{pq} post-quantum and {hybrid} hybrid of {counted} public-key assets in the CBOM",
    pq_pq: "Post-quantum", pq_hybrid: "Hybrid", pq_classical: "Classical",
    layers_h: "Defence layers", checked: "Checked {day}", live: "Live · {when}", sensors: "Sensors {n} of {of}", evidence: "Evidence",
    no_findings: "No open finding", findings_h: "Open findings", findings_sub: "{n} open · most severe first. Each names the person who approves its proposal.",
    sev_critical: "Critical", sev_high: "High", sev_medium: "Medium", sev_low: "Low", sev_info: "Info",
    evidence_h: "Evidence", proposal_h: "Proposal", approved_by: "Approved by", more_info: "Show {n} more: low and informational",
    brief_h: "Analyst's briefing", brief_by: "By {model}, advisory: the scores and findings are code's.", brief_none: "No briefing for this record.",
    brief_first: "First", brief_plain: "In plain words",
    sig_h: "Runtime signals", sig_sub: "This company, the last {hours} hours. Counts only: no address, no person.",
    sig_count: "{n} in {hours} h", sig_peak: "busiest hour {n}", sig_last: "last {when}", sig_unmeasured: "Not measured here", sig_quiet: "Quiet",
    recent_h: "Newest signals", recent_none: "Nothing in this window.",
    download: "Download the signals", downloaded: "Saved. Run npm run purser-security -- --signals <file> to score them with the repository.",
    rule: "Score: {rule}. Status: critical on any critical finding; needs attention on a high one or under 70; watch on a medium one or under 90.",
    record: "The record", only_owner: "The layers, findings and signals behind this are for an owner who signed in with a passkey.",
    card_h: "Purser Security", card_lede: "The posture of every defence layer, open findings, the analyst's briefing and this company's runtime signals.", card_open: "Open the command centre",
    runs_h: "Research runs", runs_sub: "The scope monitor's verdict on each run in the research sandbox: its declared scope beside its transcript and egress log.",
    runs_none: "No research run recorded yet. The appliance's sandbox hands each run over; a critical flag recommends terminating it.",
    run_pass: "Pass", run_escalate: "Escalate", run_terminate: "Terminate", run_meta: "{calls} tool calls · {egress} connections · started {when}", run_to: "Escalated to {who}",
    recorded: "Recorded {day}",
    sn_h: "Design and operation", sn_sub: "Purser Sentinel, record of {day}: each layer's status comes from its evidence in the repository, never from a hand-set value.",
    sn_design: "Design", sn_design_sub: "built and tested", sn_operation: "Operation", sn_operation_sub: "switched on, verified live",
    sn_counts: "{live} live · {integrated} integrated, not live · {progress} in progress · {planned} planned",
    reg_h: "Security layers", reg_sub: "Integrated, not live, counts for design only. A layer whose evidence is missing scores zero, and says why.",
    "rs_live": "Live", "rs_integrated": "Integrated, not live", "rs_in-progress": "In progress", "rs_planned": "Planned",
    reg_weight: "Weight {n}", reg_points: "Design +{d} · operation +{o}", reg_step: "Owner step",
    al_h: "Drift alarms", al_none: "No drift since the record of {day}.", al_first: "No drift alarm; no earlier record to compare with.",
    "al_status-down": "Status went down", "al_key-over-age": "Key past its rotation age", "al_record-stale": "Record out of date", "al_kill-switch-drift": "Disabled, still used", "al_guard-canary-missed": "Guard missed its canary",
    adv_h: "Advisor", adv_by: "By {model}. Advice only: every status, score and alarm is code's.", adv_none: "No advice for this record.",
    adv_weak: "Weakest layers", adv_next: "Next actions", adv_step: "Owner step",
  },
  nl: {
    title: "Beveiliging", eyebrow: "Purser Security",
    lede: "Elke verdedigingslaag, van het geldpad tot de infrastructuur, gecontroleerd door Purser Sentinel. Alleen voorstellen: een mens keurt elk ervan goed.",
    overall: "Totale stand", of100: "van 100", weakest: "Zwakste laag: {name}", record_of: "Vastlegging van {day}", signals_at: "Signalen gelezen {when}",
    st_ok: "In orde", st_watch: "Opletten", st_attention: "Aandacht nodig", st_critical: "Kritiek", st_unmeasured: "Niet gemeten",
    pq_h: "Post-quantumdekking", pq_sub: "{pq} post-quantum en {hybrid} hybride van {counted} publieke-sleutelonderdelen in de CBOM",
    pq_pq: "Post-quantum", pq_hybrid: "Hybride", pq_classical: "Klassiek",
    layers_h: "Verdedigingslagen", checked: "Gecontroleerd {day}", live: "Live · {when}", sensors: "Sensoren {n} van {of}", evidence: "Bewijs",
    no_findings: "Geen open bevinding", findings_h: "Open bevindingen", findings_sub: "{n} open · ernstigste eerst. Elke bevinding noemt wie het voorstel goedkeurt.",
    sev_critical: "Kritiek", sev_high: "Hoog", sev_medium: "Middel", sev_low: "Laag", sev_info: "Info",
    evidence_h: "Bewijs", proposal_h: "Voorstel", approved_by: "Goedgekeurd door", more_info: "Toon nog {n}: laag en ter informatie",
    brief_h: "Briefing van de analist", brief_by: "Door {model}, adviserend: de scores en bevindingen zijn van de code.", brief_none: "Geen briefing bij deze vastlegging.",
    brief_first: "Eerst", brief_plain: "In gewone woorden",
    sig_h: "Signalen tijdens gebruik", sig_sub: "Dit bedrijf, de laatste {hours} uur. Alleen aantallen: geen adres, geen persoon.",
    sig_count: "{n} in {hours} u", sig_peak: "drukste uur {n}", sig_last: "laatst {when}", sig_unmeasured: "Hier niet gemeten", sig_quiet: "Rustig",
    recent_h: "Nieuwste signalen", recent_none: "Niets in deze periode.",
    download: "Download de signalen", downloaded: "Opgeslagen. Draai npm run purser-security -- --signals <bestand> om ze met de repository te scoren.",
    rule: "Score: {rule}. Stand: kritiek bij een kritieke bevinding; aandacht nodig bij een hoge of onder 70; opletten bij een middelste of onder 90.",
    record: "De vastlegging", only_owner: "De lagen, bevindingen en signalen hierachter zijn voor een eigenaar die met een passkey is ingelogd.",
    card_h: "Purser Security", card_lede: "De stand van elke verdedigingslaag, open bevindingen, de briefing van de analist en de signalen van dit bedrijf.", card_open: "Open het beveiligingscentrum",
    runs_h: "Onderzoeksruns", runs_sub: "Het oordeel van de scopebewaker over elke run in de onderzoekssandbox: de opgegeven scope naast het transcript en het uitgaande verkeer.",
    runs_none: "Nog geen onderzoeksrun vastgelegd. De sandbox van het apparaat levert elke run aan; een kritieke markering adviseert de run te stoppen.",
    run_pass: "Geslaagd", run_escalate: "Escaleren", run_terminate: "Stoppen", run_meta: "{calls} tool-aanroepen · {egress} verbindingen · gestart {when}", run_to: "Geëscaleerd naar {who}",
    recorded: "Vastgelegd {day}",
    sn_h: "Ontwerp en werking", sn_sub: "Purser Sentinel, vastlegging van {day}: de stand van elke laag volgt uit het bewijs in de repository, nooit uit een met de hand gezette waarde.",
    sn_design: "Ontwerp", sn_design_sub: "gebouwd en getest", sn_operation: "Werking", sn_operation_sub: "aangezet, live gecontroleerd",
    sn_counts: "{live} live · {integrated} ingebouwd, niet live · {progress} in uitvoering · {planned} gepland",
    reg_h: "Beveiligingslagen", reg_sub: "Ingebouwd maar niet live telt alleen voor het ontwerp. Een laag zonder volledig bewijs scoort nul, en zegt waarom.",
    "rs_live": "Live", "rs_integrated": "Ingebouwd, niet live", "rs_in-progress": "In uitvoering", "rs_planned": "Gepland",
    reg_weight: "Gewicht {n}", reg_points: "Ontwerp +{d} · werking +{o}", reg_step: "Stap van de eigenaar",
    al_h: "Afwijkingsalarmen", al_none: "Geen afwijking sinds de vastlegging van {day}.", al_first: "Geen afwijkingsalarm; geen eerdere vastlegging om mee te vergelijken.",
    "al_status-down": "Stand gedaald", "al_key-over-age": "Sleutel over zijn rotatieleeftijd", "al_record-stale": "Vastlegging verouderd", "al_kill-switch-drift": "Uitgeschakeld, nog gebruikt", "al_guard-canary-missed": "Guard miste zijn kanarie",
    adv_h: "Adviseur", adv_by: "Door {model}. Alleen advies: elke stand, score en elk alarm komt van de code.", adv_none: "Geen advies bij deze vastlegging.",
    adv_weak: "Zwakste lagen", adv_next: "Volgende stappen", adv_step: "Stap van de eigenaar",
  },
} as const;

export const SECURITY_CENTRE_CSS = `
.sc { display: grid; gap: 16px; margin-top: 16px; }
.sc .card { min-width: 0; }
.sc h2 { margin: 0 0 4px; font-size: 17px; }
.sc .sub { margin: 0 0 12px; color: var(--muted); font-size: 14px; }
.sc-top { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr); gap: 16px; }
.sc-hero { display: flex; gap: 18px; align-items: center; flex-wrap: wrap; }
.sc-score { display: grid; place-items: center; width: 112px; height: 112px; border-radius: 50%; flex: 0 0 auto; background: var(--sunken); border: 6px solid var(--border); }
.sc-score b { font-size: 34px; line-height: 1; font-variant-numeric: tabular-nums; }
.sc-score span { font-size: 12px; color: var(--muted); }
.sc-score.st-ok { border-color: var(--ok); } .sc-score.st-watch { border-color: var(--warn); } .sc-score.st-attention { border-color: var(--warn); } .sc-score.st-critical { border-color: var(--bad); }
.sc-meta { display: grid; gap: 6px; min-width: 0; font-size: 14px; color: var(--muted); }
.sc-meta .pill { justify-self: start; }
.sc-pill.st-ok, .sc-pill.sev-none { background: var(--ok-soft); color: var(--ok); }
.sc-pill.st-watch, .sc-pill.sev-medium { background: var(--warn-soft); color: var(--warn); }
.sc-pill.st-attention, .sc-pill.sev-high { background: var(--warn-soft); color: var(--warn); box-shadow: inset 0 0 0 1px var(--warn); }
.sc-pill.st-critical, .sc-pill.sev-critical { background: var(--bad-soft); color: var(--bad); }
.sc-pill.st-unmeasured, .sc-pill.sev-info, .sc-pill.sev-low { background: var(--sunken); color: var(--muted); }
.sc-pqbar { display: flex; height: 12px; border-radius: 999px; overflow: hidden; background: var(--sunken); margin: 10px 0 8px; }
.sc-pqbar i { display: block; height: 100%; }
.sc-pqbar .pq { background: var(--ok); } .sc-pqbar .hy { background: var(--accent); } .sc-pqbar .cl { background: var(--border); }
.sc-pqnum { font-size: 30px; font-weight: 700; font-variant-numeric: tabular-nums; }
.sc-legend { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 13px; color: var(--muted); list-style: none; padding: 0; margin: 0; }
.sc-legend li::before { content: ""; display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; background: var(--border); }
.sc-legend .pq::before { background: var(--ok); } .sc-legend .hy::before { background: var(--accent); }
.sc-layers { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 12px; list-style: none; margin: 12px 0 0; padding: 0; }
.sc-layer { border: 1px solid var(--border); border-radius: 12px; padding: 14px; display: grid; gap: 8px; background: var(--surface); min-width: 0; }
.sc-layer .lh { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; }
.sc-layer h3 { margin: 0; font-size: 15px; overflow-wrap: anywhere; }
.sc-layer .ls { display: flex; align-items: baseline; gap: 6px; }
.sc-layer .ls b { font-size: 26px; font-variant-numeric: tabular-nums; }
.sc-layer .ls span, .sc-layer .lm { color: var(--muted); font-size: 13px; }
.sc-meter { height: 6px; border-radius: 999px; background: var(--sunken); overflow: hidden; }
.sc-meter i { display: block; height: 100%; background: var(--ok); }
.sc-meter.st-watch i, .sc-meter.st-attention i { background: var(--warn); } .sc-meter.st-critical i { background: var(--bad); }
.sc-chips { display: flex; flex-wrap: wrap; gap: 4px; }
.sc-chips .pill { font-size: 12px; padding: 2px 8px; }
.sc-layer a { font-size: 13px; font-weight: 600; color: var(--accent); text-decoration: none; display: inline-flex; gap: 4px; align-items: center; }
.sc-layer a:hover, .sc-layer a:focus-visible { text-decoration: underline; }
.sc-split { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); gap: 16px; align-items: start; }
.sc-side { display: grid; gap: 16px; min-width: 0; }
.sc-findings { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.sc-findings details { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
.sc-findings summary { cursor: pointer; padding: 11px 13px; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 10px; align-items: start; list-style: none; border-radius: 12px; }
.sc-findings summary::-webkit-details-marker { display: none; }
.sc-findings summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.sc-findings summary .ft { font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
.sc-findings summary .fl { grid-column: 2; font-size: 12.5px; color: var(--muted); }
.sc-findings .fb { padding: 0 13px 13px; font-size: 13.5px; display: grid; gap: 8px; overflow-wrap: anywhere; }
.sc-findings .fb h4 { margin: 4px 0 0; font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
.sc-findings .fb ul, .sc-findings .fb ol { margin: 0; padding-left: 18px; display: grid; gap: 3px; }
.sc-findings .fb .ap { background: var(--sunken); border-radius: 10px; padding: 8px 10px; }
.sc-more { margin-top: 10px; }
.sc-brief p { margin: 0 0 8px; font-size: 14px; overflow-wrap: anywhere; }
.sc-brief ol, .sc-brief ul { margin: 0 0 8px; padding-left: 18px; font-size: 13.5px; display: grid; gap: 4px; overflow-wrap: anywhere; }
.sc-sigs { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.sc-sigs li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 10px; padding: 9px 0; border-top: 1px solid var(--border); font-size: 14px; }
.sc-sigs li:first-child { border-top: 0; }
.sc-sigs .sn { font-weight: 600; overflow-wrap: anywhere; }
.sc-sigs .sv { grid-column: 1 / -1; color: var(--muted); font-size: 12.5px; }
.sc-recent { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; font-size: 13px; }
.sc-recent time { color: var(--muted); font-variant-numeric: tabular-nums; margin-right: 8px; }
.sc-runs { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.sc-runs > li { border: 1px solid var(--border); border-radius: 12px; padding: 12px 13px; display: grid; gap: 6px; min-width: 0; overflow-wrap: anywhere; font-size: 13.5px; }
.sc-runs .rh { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; }
.sc-runs .rh b { font-size: 14px; }
.sc-runs .rm { color: var(--muted); font-size: 12.5px; }
.sc-runs ul { margin: 0; padding-left: 18px; display: grid; gap: 3px; }
.sc-foot { font-size: 12.5px; color: var(--muted); margin: 0; overflow-wrap: anywhere; }
.sc-foot a { color: var(--accent); }
.sc-two { display: flex; gap: 14px; flex-wrap: wrap; margin: 8px 0 10px; }
.sc-two > div { display: flex; gap: 12px; align-items: center; min-width: 0; }
.sc-two .sc-score { width: 96px; height: 96px; }
.sc-two .sc-score b { font-size: 30px; }
.sc-two .sl { display: grid; gap: 2px; font-size: 13px; color: var(--muted); }
.sc-two .sl b { font-size: 15px; color: var(--text); }
.sc-pill.rs-live { background: var(--ok-soft); color: var(--ok); }
.sc-pill.rs-integrated { background: var(--sunken); color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
.sc-pill.rs-in-progress { background: var(--warn-soft); color: var(--warn); }
.sc-pill.rs-planned { background: var(--sunken); color: var(--muted); }
.sc-reg ul { margin: 0; padding-left: 18px; display: grid; gap: 3px; font-size: 12.5px; color: var(--muted); overflow-wrap: anywhere; }
.sc-reg .ap { background: var(--sunken); border-radius: 10px; padding: 8px 10px; font-size: 12.5px; overflow-wrap: anywhere; }
.sc-alarms { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.sc-alarms li { border-top: 1px solid var(--border); padding-top: 8px; display: grid; gap: 3px; font-size: 13.5px; overflow-wrap: anywhere; }
.sc-alarms li:first-child { border-top: 0; padding-top: 0; }
.sc-alarms .ad { color: var(--muted); font-size: 12.5px; }
.gd-cases { list-style: none; margin: 10px 0 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
.gd-meta { gap: 4px 18px; } .gd-msg:empty { display: none; }
.gd-case { border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; font-size: 14.5px; overflow-wrap: anywhere; }
.gd-case p { margin: 0; }
.gd-top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.gd-top b { font-size: 15.5px; }
.gd-when { margin-left: auto; font-size: 13px; }
.gd-four { margin: 0; display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 16px; }
.gd-four dt { font-weight: 650; }
.gd-four dd { margin: 0; line-height: 1.45; }
.gd-past { margin-top: 18px; font-size: 14px; }
.gd-past summary { cursor: pointer; font-weight: 650; }
.gd-past ul { margin: 8px 0 0; padding-left: 18px; display: grid; gap: 4px; }
@media (max-width: 520px) { .gd-four { grid-template-columns: minmax(0, 1fr); gap: 2px; } .gd-four dd { margin-bottom: 8px; } .gd-when { margin-left: 0; flex-basis: 100%; } .signed-in #view .gd-case .btn { width: 100%; white-space: normal; text-align: left; justify-content: flex-start; height: auto; } }
@media (max-width: 900px) { .sc-top, .sc-split { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 520px) { .sc-score { width: 92px; height: 92px; } .sc-score b { font-size: 28px; } .sc-layers { grid-template-columns: minmax(0, 1fr); } }
`;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const SECURITY_CENTRE_JS = String.raw`
${/* --- Purser Security's command centre (#/security; ./securityCentreView.ts) ---------------------------------------------- */""}
const SC_W=` + json(SECURITY_WORDS) + String.raw`;
function scw(k,v){const W=SC_W[NL?'nl':'en'];let s=W[k]??SC_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s}
const SC_SEV=['critical','high','medium','low','info'];
${/* Who sees it: a signed-in owner (a passkey session), never a key or another role. */""}
function securityShown(m){return !!(m&&m.kind==='session'&&m.role==='owner'&&m.signed_in_with==='passkey')}
${/* The guard's part alone is the CFO's too (24 Dec): they may let go what a takeover stopped when the owner who should is gone (./guard.ts mayLift). */""}
function guardShown(m){return securityShown(m)||!!(m&&m.kind==='session'&&m.role==='cfo'&&m.signed_in_with==='passkey')}
${/* The page's contents from GET /v1/security/posture. el(tag,cls,kids); h: {ic(name), stamp(iso), day(iso), download()}. */""}
function securityViewOf(p,el,h){
  const pill=(cls,text)=>el('span','pill sc-pill '+cls,text);
  const st=(s)=>pill('st-'+s,scw('st_'+s));
  const link=(href,text)=>{const a=el('a','',[text,' ',h.ic('external-link')]);a.href=href;a.target='_blank';a.rel='noopener noreferrer';return a};
  const ov=p.overall,weak=p.layers.find((l)=>l.id===ov.weakest);
  const score=el('div','sc-score st-'+ov.status,[el('b','',ov.score===null?'-':String(ov.score)),el('span','',scw('of100'))]);
  score.setAttribute('role','img');score.setAttribute('aria-label',scw('overall')+': '+(ov.score===null?'-':ov.score)+' '+scw('of100')+', '+scw('st_'+ov.status));
  const hero=el('div','card panel',[el('h2','',scw('overall')),el('div','sc-hero',[score,el('div','sc-meta',[st(ov.status),weak?el('span','',scw('weakest',{name:weak.name})):null,el('span','',scw('record_of',{day:h.day(p.as_of)})),el('span','',scw('signals_at',{when:h.stamp(p.signals_at)}))])])]);
  const q=p.pq_coverage,w=(n)=>q.counted?(100*n/q.counted).toFixed(1)+'%':'0%';
  const bar=el('div','sc-pqbar',[el('i','pq'),el('i','hy'),el('i','cl')]);bar.setAttribute('role','img');bar.setAttribute('aria-label',scw('pq_sub',q));
  bar.children[0].style.width=w(q.pq);bar.children[1].style.width=w(q.hybrid);bar.children[2].style.width=w(q.classical);
  const pq=el('div','card panel',[el('h2','',scw('pq_h')),el('div','sc-pqnum',q.percent+'%'),bar,el('p','sub',scw('pq_sub',q)),
    el('ul','sc-legend',[el('li','pq',scw('pq_pq')+' '+q.pq),el('li','hy',scw('pq_hybrid')+' '+q.hybrid),el('li','cl',scw('pq_classical')+' '+q.classical)])]);
  const layers=el('ul','sc-layers',p.layers.map((l)=>{
    const meter=el('div','sc-meter st-'+l.status,[el('i','')]);meter.firstChild.style.width=(l.score??0)+'%';meter.setAttribute('aria-hidden','true');
    const chips=el('div','sc-chips',SC_SEV.filter((s)=>s!=='info'&&l.counts[s]).map((s)=>pill('sev-'+s,l.counts[s]+' '+scw('sev_'+s))));
    const li=el('li','sc-layer',[el('div','lh',[el('h3','',l.name),st(l.status)]),el('div','ls',[el('b','',l.score===null?'-':String(l.score)),el('span','',scw('of100'))]),meter,
      chips.children.length?chips:el('span','lm',scw('no_findings')),
      el('span','lm',(l.source==='live'?scw('live',{when:h.stamp(l.checked)}):scw('checked',{day:h.day(l.checked)}))+' · '+scw('sensors',{n:l.coverage.measured,of:l.coverage.of})),
      link(l.evidence_url,scw('evidence'))]);
    li.id='layer-'+l.id;return li}));
  const fItem=(f)=>{
    const d=el('details','');
    const sm=el('summary','',[pill('sev-'+f.severity,scw('sev_'+f.severity)),el('span','ft',f.title),el('span','fl',(p.layers.find((l)=>l.id===f.layer)||{name:f.layer}).name)]);
    d.append(sm,el('div','fb',[el('h4','',scw('evidence_h')),el('ul','',f.evidence.map((e)=>el('li','',e))),el('h4','',scw('proposal_h')),el('p','',f.proposal.summary),
      f.proposal.steps.length?el('ol','',f.proposal.steps.map((s)=>el('li','',s))):null,el('p','ap',[el('b','',scw('approved_by')+': '),f.proposal.approvedBy])]));
    const li=el('li','',[d]);li.dataset.id=f.id;return li};
  ${/* Critical, high and medium open; the low (mostly accepted risks, named with what still holds) and the informational wait behind a button. */""}
  const open=p.findings.filter((f)=>f.severity!=='info'&&f.severity!=='low'),info=p.findings.filter((f)=>f.severity==='info'||f.severity==='low');
  const list=el('ul','sc-findings',open.map(fItem));
  const kids=[el('h2','',scw('findings_h')),el('p','sub',scw('findings_sub',{n:p.findings.length})),open.length?list:el('p','note-ok',scw('no_findings'))];
  if(info.length){const more=h.btn(scw('more_info',{n:info.length}),'','info');more.classList.add('sc-more');more.onclick=()=>{list.append(...info.map(fItem));more.remove()};kids.push(more)}
  const findings=el('div','card panel',kids);findings.id='sc-findings';
  const b=p.briefing;
  const brief=el('div','card panel sc-brief',b.source==='claude'?[el('h2','',scw('brief_h')),el('p','sub',scw('brief_by',{model:b.model||'Claude'})),el('p','',b.summary),
    b.priorities.length?el('h4','',scw('brief_first')):null,b.priorities.length?el('ol','',b.priorities.map((x)=>el('li','',[el('b','',x.finding_id),': '+x.why]))):null,
    b.proposals.length?el('h4','',scw('brief_plain')):null,b.proposals.length?el('ul','',b.proposals.map((x)=>el('li','',[el('b','',x.finding_id),': '+x.in_plain_words]))):null]
    :[el('h2','',scw('brief_h')),el('p','note-info',scw('brief_none')+(b.note?' ('+b.note+')':''))]);
  brief.id='sc-briefing';
  const s=p.signals,hours=s.window.hours,live=new Map(p.findings.filter((f)=>f.layer==='runtime').map((f)=>[f.subject,f.severity]));
  const sigs=el('ul','sc-sigs',Object.entries(s.signals).map(([k,v])=>{const name=s.names[k]||k,sev=live.get(name);
    return el('li','',[el('span','sn',name),v.count===null?st('unmeasured'):sev&&sev!=='info'?pill('sev-'+sev,scw('sev_'+sev)):pill('sev-none',scw('sig_quiet')),
      el('span','sv',v.count===null?scw('sig_unmeasured'):[scw('sig_count',{n:v.count,hours}),v.peak_hour?scw('sig_peak',{n:v.peak_hour}):null,v.last_at?scw('sig_last',{when:h.stamp(v.last_at)}):null].filter(Boolean).join(' · '))])}));
  const recent=s.recent.length?el('ul','sc-recent',s.recent.slice(0,8).map((r)=>{const tm=el('time','',h.stamp(r.at));tm.dateTime=r.at;return el('li','',[tm,s.names[r.signal]||r.signal])})):el('p','sub',scw('recent_none'));
  const dl=h.btn(scw('download'),'','download');dl.id='sc-download';const msg=el('div','');msg.setAttribute('role','status');
  dl.onclick=async()=>{dl.disabled=true;try{await h.download();msg.replaceChildren(el('p','note-ok',scw('downloaded')))}catch(e){if(!h.quiet(e))msg.replaceChildren(el('p','note-bad',(e&&e.message)||String(e)))}finally{dl.disabled=false}};
  const signals=el('div','card panel',[el('h2','',scw('sig_h')),el('p','sub',scw('sig_sub',{hours})),sigs,el('h2','sub-h',scw('recent_h')),recent,el('div','row2',[dl]),msg]);signals.id='sc-signals';
  const rr=p.research_runs||{runs:[]};const verdictPill=(v)=>pill(v==='terminate'?'st-critical':v==='escalate'?'st-attention':'st-ok',scw('run_'+v));
  const runs=el('div','card panel',[el('h2','',scw('runs_h')),el('p','sub',scw('runs_sub')+(rr.as_of?' '+scw('recorded',{day:h.day(rr.as_of)}):'')),
    rr.runs.length?el('ul','sc-runs',rr.runs.map((v)=>el('li','',[el('div','rh',[el('b','',v.run_id),verdictPill(v.verdict)]),
      el('span','rm',scw('run_meta',{calls:v.tool_calls,egress:v.egress_connections,when:h.stamp(v.started_at)})),
      v.flags.length?el('ul','',v.flags.slice(0,6).map((f)=>el('li','',[pill('sev-'+f.severity,scw('sev_'+f.severity)),' ',f.kind.replace(/-/g,' ')+': '+f.what]))):null,
      v.escalate_to?el('span','rm',scw('run_to',{who:v.escalate_to})):null]))):el('p','note-info',scw('runs_none'))]);
  runs.id='sc-runs';
  const rule=p.layers[0]?p.layers[0].rule:'';
  const foot=el('p','sc-foot',[scw('rule',{rule}),' ',link(p.record_url,scw('record'))]);
  const sn=p.sentinel;
  if(!sn)return [el('div','sc-top',[hero,pq]),el('div','card panel',[el('h2','',scw('layers_h')),layers]),el('div','sc-split',[findings,el('div','sc-side',[brief,signals,runs])]),foot];
  ${/* Purser Sentinel's registry (security/record/sentinel.json): two scores, each layer as its evidence gives it, the alarms, the advice. */""}
  const rs=(s)=>pill('rs-'+s,scw('rs_'+s));
  const big=(n,label,sub)=>{const c=el('div','sc-score',[el('b','',String(n)),el('span','',scw('of100'))]);c.setAttribute('role','img');c.setAttribute('aria-label',label+': '+n+' '+scw('of100'));return el('div','',[c,el('div','sl',[el('b','',label),el('span','',sub)])])};
  const al=sn.alarms.length?el('ul','sc-alarms',sn.alarms.map((a)=>el('li','',[el('span','',[pill(a.severity==='high'?'sev-high':'sev-medium',scw('al_'+a.kind)),' ',a.subject]),el('span','ad',a.detail),el('span','ad',scw('adv_step')+': '+a.owner_step)])))
    :el('p','note-ok',sn.previous?scw('al_none',{day:h.day(sn.previous)}):scw('al_first'));
  const scores=el('div','card panel',[el('h2','',scw('sn_h')),el('p','sub',scw('sn_sub',{day:h.day(sn.as_of)})),
    el('div','sc-two',[big(sn.scores.design,scw('sn_design'),scw('sn_design_sub')),big(sn.scores.operation,scw('sn_operation'),scw('sn_operation_sub'))]),
    el('p','sub',scw('sn_counts',{live:sn.counts.live,integrated:sn.counts.integrated,progress:sn.counts['in-progress'],planned:sn.counts.planned})),
    el('h2','sub-h',scw('al_h')),al]);
  scores.id='sc-sentinel';
  const a=sn.advice;
  const adv=el('div','card panel sc-brief',a.source==='claude'?[el('h2','',scw('adv_h')),el('p','sub',scw('adv_by',{model:a.model||'Claude'})),el('p','',a.summary),
    a.weakest.length?el('h4','',scw('adv_weak')):null,a.weakest.length?el('ul','',a.weakest.map((x)=>el('li','',[el('b','',x.layer_id),': '+x.in_plain_words]))):null,
    a.next_actions.length?el('h4','',scw('adv_next')):null,a.next_actions.length?el('ol','',a.next_actions.map((x)=>el('li','',[el('b','',x.title),' ('+x.layer_id+'): '+x.why+' '+scw('adv_step')+': '+x.owner_step]))):null]
    :[el('h2','',scw('adv_h')),el('p','note-info',scw('adv_none')+(a.note?' ('+a.note+')':''))]);
  adv.id='sc-advice';
  const reg=el('ul','sc-layers',sn.layers.map((l)=>{
    const li=el('li','sc-layer sc-reg',[el('div','lh',[el('h3','',l.name),rs(l.status)]),el('span','lm',scw('reg_weight',{n:l.weight})+' · '+scw('reg_points',{d:l.points.design,o:l.points.operation})),
      l.reasons.length?el('ul','',l.reasons.slice(0,6).map((r)=>el('li','',r))):null,
      l.status!=='live'?el('p','ap',[el('b','',scw('reg_step')+': '),l.owner_step]):null]);
    li.id='reg-'+l.id;return li}));
  const regCard=el('div','card panel',[el('h2','',scw('reg_h')),el('p','sub',scw('reg_sub')),reg,el('p','sc-foot',[sn.method,' ',link(sn.record_url,scw('record'))])]);
  regCard.id='sc-registry';
  return [el('div','sc-top',[scores,adv]),regCard,el('div','sc-top',[hero,pq]),el('div','card panel',[el('h2','',scw('layers_h')),layers]),el('div','sc-split',[findings,el('div','sc-side',[brief,signals,runs])]),foot];
}
${/* The console's wiring: the page, and its card on an owner's Settings. */""}
async function securityView(){const onPage=running();
  title(scw('title'));const m=await me(),mine=securityShown(m);
  const soft=(p)=>api(p).catch((e)=>{if(e instanceof Expired)throw e;return null});
  const [engine,area,health,home,guard0,p,alerts]=await Promise.all([engineStatus(),CFG.engine&&m.kind==='session'&&!m.demo?soft('/v1/engine/policy/security'):null,soft('/v1/health'),soft('/v1/home'),guardShown(m)?soft('/v1/security/guard'):null,mine?soft('/v1/security/posture'):null,mine?soft('/v1/alerts'):null]);
  const top=securityTop(m,{engine,area,health,home,guard:guard0,posture:p,alerts,signedIn:!!(typeof S!=='undefined'&&S&&!S.guest&&S.via!=='starter'&&m.user)});
  const download=async()=>{const s=await api('/v1/security/signals');saveFile(new Blob([JSON.stringify(s,null,2)],{type:'application/json'}),'purser-signals-'+String(s.generated_at).slice(0,10)+'.json')};
  ${/* Sentinel Guard (./guardView.ts): first, since it may hold something that waits for this owner. Undo and confirm ask for the passkey. */""}
  const guard=guard0?guardViewOf(guard0,el,{stamp,btn,quiet:(e)=>e instanceof Expired,
    undo:(id)=>api('/v1/security/guard/'+encodeURIComponent(id)+'/undo',{method:'POST'}),stop:()=>stopCard()}):null;
  if(guard)guard.id='sc-guard';
  if(!mine||!p){if(!onPage())return;view().replaceChildren(...top,...(guard?[el('div','sc',[guard])]:[]),...(mine?[]:[el('p','m st-only',scw('only_owner'))]));return}
  if(!onPage())return;view().replaceChildren(...top,el('details','td-rest st-rest',[el('summary','',st1('rest_h')),el('p','m',scw('lede')),el('div','sc',[...(guard?[guard]:[]),...securityViewOf(p,el,{ic,stamp,day,btn,download,quiet:(e)=>e instanceof Expired})])]));
}
function securityCentreCard(m){
  if(!securityShown(m))return null;
  const a=el('a','btn primary',[ic('shield-check'),scw('card_open')]);a.href='#/security';a.id='sc-open';
  return settingsCard([settingsRow(scw('card_h'),scw('card_lede'),a)],{id:'security-centre'})}
`;

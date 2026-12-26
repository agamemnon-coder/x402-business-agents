// A policy change, seen before it is signed (24 Dec 2026): on Settings, Security a rule is filed first, then the change
// stands on the page, from and to, with what Purser warns about and the SHA-256 that is signed, and only a second press
// asks for the passkey. Whoever does not approve reads the same change and that the CFO decides. The engine's own reading
// of the signed terms (./batchCard.ts noSign, warningsOf; ./keyStep.ts factsIn), never the form's values. No inline
// styles, nothing from innerHTML.

export const CHANGE_STEP_JS = String.raw`
${/* --- A policy change before its signature (cloud/src/changeStep.ts) ----------------------------------------------------- */ ""}
const CGS_W={en:{h:'This is what changes',sign:'Approve with Face ID',none:'Nothing changed: these are the rules in force.',unread:'The rules in force could not be read, so they cannot be changed here now. Load this page again.',second:'Your signature is in. A second person signs next.'},
  nl:{h:'Dit verandert er',sign:'Goedkeuren met Face ID',none:'Er is niets gewijzigd: deze regels gelden al.',unread:'De geldende regels konden niet worden gelezen. Je kunt ze hier nu niet wijzigen. Laad deze pagina opnieuw.',second:'Je handtekening is binnen. Daarna tekent een tweede persoon.'}};
const cgs=(k)=>CGS_W[NL?'nl':'en'][k];
${/* out: where it is drawn; p: the filed change; may: this person approves; saved(): it is in force now. One that is less strict may wait a day first (src/policy/loosenWait.ts): then the engine says when it starts. */ ""}
function changeStep(out,p,may,saved){
  const no=noSign(p),said=el('div',''),b=may&&!no?btn(cgs('sign'),'primary','scan-face'):null;said.setAttribute('role','status');
  if(b){b.id='change-sign';b.onclick=async()=>{b.disabled=true;said.replaceChildren();
    try{const a=await awxSign(p);engineStale();
      if(a.status==='approved'){const w=a.cooldown_until;out.replaceChildren(note(w?a.message:t('cs.sec.rule_saved'),w?'info':'ok'));if(!w)saved();return}
      if(a.status==='cosigned'){b.remove();said.replaceChildren(note(cgs('second'),'info'));return}
      said.replaceChildren(note(a.message,'bad'))}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.eng.cancelled'):e.message,'bad'))}
    b.disabled=false}}
  out.replaceChildren(el('div','card panel',[el('h3','',cgs('h')),...warningsOf(p).map((w)=>note(w,'warn')),dl(factsIn(p).facts||[]),dl([[t('cs.eng.terms_hash'),p.terms_sha256,'mono']]),
    no?note(no,'bad'):b?el('div','acts',[b]):note(t('cs.sec.rule_waits_cfo'),'info'),said]))}
`;

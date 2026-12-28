// What the console says when the answer to an approval is lost, or when a second tap is answered "already"
// (docs/security/approval-resilience.md, case 2 and open item B). The engine spends an approval once, so a lost answer
// never pays twice; but the page must not say that nothing happened, and must not show the browser's raw "Failed to
// fetch" or paint "P-… is already EXECUTED" as a red refusal. Instead: the answer did not arrive; the proposal is read
// again a few times (1 s, 2 s, 4 s apart, then it stops); and the page says where the payment stands (still waiting,
// approved, being paid, paid, stopped at the bank, expired, rejected). Approving again is safe, and the page says so.
//
// One implementation serves the console and its test, as ./offboardingView.ts: APPROVAL_ANSWER_JS is plain script the
// console carries as it is, and test/approval-lost-answer.test.ts runs the same text against the real cloud and engine.
// It reaches the network only through the actions it is handed, and returns words; the console draws them.

export const APPROVAL_ANSWER_JS = String.raw`
${/* --- An approval whose answer was lost, or answered "already" ------------------------------------------------------- */""}
${/* No answer at all: fetch() threw (TypeError: "Failed to fetch", "Load failed", "NetworkError …"), or a gateway answered */""}
${/* 5xx in the engine's place. Either way the engine may have stored the approval. The platform freeze also answers 503, */""}
${/* but as itself (code platform_frozen, ./platformFreeze.ts): the router refused before the engine saw anything. */""}
function answerLost(e){return !!e&&e.code!=='platform_frozen'&&(e.name==='TypeError'||(typeof e.status==='number'&&e.status>=500))}
${/* The proposal's status, in the words the page has for it. */""}
const APPROVAL_STATES={PENDING_APPROVAL:'waiting',APPROVED:'approved',EXECUTING:'executing',EXECUTED:'paid',FAILED:'failed',EXPIRED:'expired',REJECTED:'rejected'};
function approvalState(p){return p&&typeof p.status==='string'?(APPROVAL_STATES[p.status]||'closed'):'unknown'}
const APPROVAL_FINAL=['paid','failed','expired','rejected','closed'];
const LOST_TRIES=4;
${/* The proposal read again, at most tries times (1 s, 2 s, 4 s … apart), until it reaches a final state. read(): the */""}
${/* proposal as the engine has it; wait(ms): a pause; quiet(e): an error the page handles itself (thrown on). */""}
async function whereNow(read,wait,tries,quiet){
  let state='unknown',proposal=null;
  for(let i=0;i<tries;i++){
    if(i)await wait(1000*Math.pow(2,i-1));
    try{proposal=await read();state=approvalState(proposal)}catch(e){if(quiet(e))throw e}
    if(APPROVAL_FINAL.includes(state))break}
  return {state,proposal}}
${/* Sends the approval. Answers { answer } as the engine gave it, or, when the answer was lost or said "already", */""}
${/* { why, state, proposal } after reading the proposal again. checking(why) is told before the reading starts. */""}
async function sendApproval(a){
  let r;
  try{r=await a.send()}
  catch(e){if(a.quiet(e)||!answerLost(e))throw e;a.checking('lost');return Object.assign({why:'lost'},await whereNow(a.read,a.wait,LOST_TRIES,a.quiet))}
  ${/* An answer cut off on the way says nothing of what was done: lost too, never shown as a refusal. */""}
  if(!r||typeof r.status!=='string'){a.checking('lost');return Object.assign({why:'lost'},await whereNow(a.read,a.wait,LOST_TRIES,a.quiet))}
  if(r.status==='already'){a.checking('already');return Object.assign({why:'already',message:r.message||''},await whereNow(a.read,a.wait,1,a.quiet))}
  return {answer:r}}
${/* The words for it: { text, tone, settled } (settled: the proposal no longer waits, so the card is drawn again). */""}
function whereWords(x,t){
  ${/* A failed proposal whose payout may be, or is, at the bank (ProposalView.again): never that the bank did not pay it. */""}
  const s=x.state,ag=x.proposal&&x.proposal.again&&x.proposal.again.state;
  const head=x.why==='lost'?t('cs.eng.lost_head'):t('cs.eng.already_head');
  ${/* "already" while it still waits: a first approval of two (four eyes); the engine's own words say what it waits for. */""}
  if(x.why==='already'&&(s==='waiting'||s==='unknown'))return {text:head+(x.message?' '+x.message:''),tone:'info',settled:false};
  const line=ag==='refused_there'?t('cs.eng.where_refused_there'):s==='waiting'?t('cs.eng.where_waiting'):s==='approved'?t('cs.eng.where_approved'):s==='executing'?ag==='at_bank'?t('cs.eng.where_at_bank'):t('cs.eng.where_executing')
    :s==='paid'?t('cs.eng.where_paid'):s==='failed'?ag==='at_bank'?t('cs.eng.where_at_bank'):ag==='mismatch'?t('cs.eng.where_check'):ag==='unknown'?t('cs.eng.where_looking'):t('cs.eng.where_failed'):s==='expired'?t('cs.eng.where_expired'):s==='rejected'?t('cs.eng.where_rejected')
    :s==='closed'&&x.proposal&&x.proposal.status==='NEEDS_REAPPROVAL'?t('cs.eng.where_again'):s==='closed'?t('cs.eng.where_closed',{status:x.proposal&&x.proposal.status||''}):t('cs.eng.where_unknown');
  return {text:head+' '+line,tone:ag==='refused_there'?'warn':s==='paid'?'ok':s==='failed'?'warn':'info',settled:s!=='waiting'&&s!=='unknown'}}
`;

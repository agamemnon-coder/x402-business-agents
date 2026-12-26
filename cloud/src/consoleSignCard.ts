// What stands round the button on a card that asks for a signature (22 Dec 2026; the payment card in ./console.ts). In
// sight: who is paid and how much, the terms, what happens after signing, the button, and one line on the bank and the
// test money. Everything that only explains is in one fold under it, "About this signature": the lines had grown to more
// than the terms. A warning, a refusal, a waiting time or a thing the signer has to do is never put in here: the card
// draws those above the button, and a key that has to be confirmed in the browser's payment window says so in sight.

/**
 * Read again right before the passkey prompt, on the payment card and on the approval screen (./approveView.ts). What is
 * signed can be cancelled, signed by somebody else or, for a practice payment, go out at another time (practice_now)
 * while the page stands open. timingChanged answers the proposal as it is now when one of those changed, so the page draws
 * it, says it (changedWords) and asks for a new press; null when nothing did. A read that fails opens no prompt. The
 * words are about this press alone ("This press signed nothing"), never that nothing is signed: an earlier press, a first
 * key or a first person's signature may be stored already, also when its answer never arrived.
 */
export const TIMING_JS = String.raw`const movedOn=(p,q)=>q.status!=='PENDING_APPROVAL'||q.terms_sha256!==p.terms_sha256;
const timingChanged=async(p,read)=>{let q;try{q=await read();if(!q)throw new Error('no proposal')}catch(e){if(e instanceof Expired)throw e;throw new Error(t('cs.eng.not_checked'))}
  return movedOn(p,q)||!!q.practice_now!==!!p.practice_now?q:null};
${/* From "at once" to waiting: how long, unless no channel is set: then the page has its own line on what the payment waits for. */""}
const changedWords=(p,q,eng)=>{const w=(eng&&eng.cancel_window)||{};return movedOn(p,q)?t('cs.eng.changed_open'):p.practice_now&&w.minutes>0&&eng.alert_channels!==0?t('cs.eng.timing_waits',{n:String(w.minutes)}):t('cs.eng.timing_changed')};`;

export const SIGN_CARD_JS = String.raw`
${/* --- About this signature (cloud/src/consoleSignCard.ts) ---------------------------------------------------------------- */""}
` + TIMING_JS + String.raw`
${/* o: p (the proposal), key (this person's approval key, or null), owner (approves as owner, no CFO), link (the approval screen), spc (how the browser asks). */""}
function signFold(o){const p=o.p,line=(x)=>x?el('p','',x):null;
  const d=el('details','about-sign',[el('summary','',t('cs.eng.about_h')),el('p','',t('cs.eng.signs')),
    el('h3','',t('cs.eng.why_h')),el('ul','',[el('li','',t('cs.eng.why_1')),el('li','',t('cs.eng.why_2')),el('li','',t('cs.eng.why_3'))]),
    o.key||o.owner?el('h3','',t('cs.eng.about_who')):null,line(o.owner&&t('cs.eng.owner_approves')),line(o.key&&t('cs.eng.holder',{name:o.key.label})),
    line(o.key&&o.key.kind==='classical'&&t('cs.pq.made_classical')),o.spc||null,o.link?el('div','acts',[o.link]):null,
    el('h3','',t('cs.eng.terms_fold')),dl([[t('cs.eng.terms_hash'),p.terms_sha256,'mono'],[t('cs.eng.proposal_id'),p.id,'mono']])].filter(Boolean));
  d.id='about-sign';return d}
`;

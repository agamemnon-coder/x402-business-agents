// "Every approval, in a log nobody can quietly change" (#/approval-log, behind Approvals; docs/security/approval-log.md): the
// page for GET /v1/engine/approval-log. The person reads which payments were signed with their own key, newest first, with whom
// they pay and how much, and what to do about one they did not sign. In red, whoever's they are: an approval recorded as
// signed whose signature is not right, a signature the log does not hold, and a log that does not add up. The device
// keeps the last head it saw and checks itself that the new one extends it (logCard, ./keyLogView.ts).
//
// Beside it stands the key log's card (./keyLogView.ts): which keys can approve, and what they approved, on one page. It has
// a file of its own, loaded when it is opened (docs/portal-parts.md); Settings only links to it.
//
// Plain script the console carries as it is; test/console-approval-log.test.ts runs approvalLogViewOf with stand-ins. It
// builds elements only through el() and sets text as text.

export const APPROVAL_LOG_VIEW_JS = String.raw`
${/* --- The approval log ---------------------------------------------------------------- */""}
const AL_SHOWN=8;
function approvalLogViewOf(m,log,check,t,el,f){
  if(!keyLogShown(m,log))return null;
  const kids=[];
  const red=(k,v)=>kids.push(el('p','note-bad',t('cs.al.'+k,v)));
  if(log.state!=='ok'){red('broken',{why:logWhy(log.state,t)});return kids}
  if(check&&!check.ok)red(check.kind==='rollback'?'cut':'fork');
  const what=(e)=>e.payment?(e.payment.payee?e.payment.payee+', ':'')+f.amount(e.payment.currency,e.payment.amount):e.subject||'';
  const all=(log.entries||[]).slice().reverse(),bad=all.filter((e)=>e.signature==='unsigned'),mine=all.filter((e)=>e.mine&&e.signature==='verified').slice(0,AL_SHOWN);
  if(bad.length)red('unsigned',{names:bad.map(what).join('; ')});
  if((log.not_logged||[]).length)red('not_logged',{names:log.not_logged.join(', ')});
  kids.push(el('h2','',t('cs.al.mine_h')),mine.length?el('ul','',mine.map((e)=>el('li','',t('cs.al.d.'+e.entry.decision)+': '+what(e)+' · '+f.stamp(e.entry.at)))):el('p','',t('cs.al.mine_none')));
  if(mine.length)kids.push(el('p','',t('cs.al.ask')));
  kids.push(el('p','',t('cs.al.size',{size:log.head?log.head.size:0})));
  return kids;
}
${/* With the approval log off (its key is not set) the page says so, and not that every payment is in it. */""}
async function logsView(){const onPage=running();
  title(t('cs.al.title'));
  const [approvals,keys]=await Promise.all([logCard('/v1/engine/approval-log','approval-log',approvalLogViewOf),logCard('/v1/engine/keylog','keylog',keyLogViewOf)]);
  if(!onPage())return;view().replaceChildren(head(t('cs.al.title'),approvals?t('cs.al.lede'):null),approvals||el('p','',t('cs.al.off')),...(keys?[keys]:[]));riseIn();
}
`;

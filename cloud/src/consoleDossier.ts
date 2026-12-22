// "Why was this paid or held" (22 Dec 2026, governance): on the payment page, a firm's accountant or auditor reads in at
// most five plain lines what the AI read, what the checks found, which rule applied, who signed and what came of it,
// from the payment's own authorisation dossier (GET /v1/engine/proposals/{id}/dossier, src/dossier/dossier.ts); the full
// file behind one link (the same dossier as a PDF). Read only: the same people who may read the dossier now (a read
// key, a viewer and up); a 403 or a 404 draws nothing. Nothing here approves, files or pays.
//
// dossierLines(d, t, ma) is pure (test/governance-why.test.ts runs it on a dossier the engine made): every value is the
// dossier's own, never a figure of this page's; a supplier's words (vendor, invoice number, findings) are text, never markup.
export const DOSSIER_JS = String.raw`
function dossierLines(d,t,ma,dy){
  // Dates for people ("16 Nov 2026"), in the dossier's own words too.
  const human=(x)=>String(x||'').replace(/\b(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?/g,(m,d0,tm)=>{const v=typeof dy==='function'?dy(d0):d0;return v?(tm?v+', '+tm:v):m});
  const out=[],p=d.payment||{},inv=((d.checks||{}).invoices||[])[0]||null,ap=(d.approvals||[]).filter((a)=>a&&a.decision);
  const money=(cur,v)=>{try{return ma(cur,v)}catch(e){return cur+' '+v}};
  // What the AI read: the invoice the payment came from, as the reader read it.
  const by=inv&&inv.read_by?String(inv.read_by):'';const who=by==='parser'?t('cs.dos.by_parser'):by?t('cs.dos.by_model',{model:by}):'';
  out.push([t(by==='parser'?'cs.dos.read_code':'cs.dos.read'),inv?t('cs.dos.read_inv',{no:String(inv.invoice_no||inv.id||''),vendor:String(inv.vendor||p.payee||''),amount:money(inv.currency||p.currency,inv.total||p.amount)})+(who?' '+who:'')+(inv.mail_auth==='pass'?' '+t('cs.dos.mail_ok'):''):t('cs.dos.read_none',{payee:String(p.payee||''),amount:money(p.currency,p.amount)})]);
  // What the checks found: those that ask for a person or stop it, in their own words; else that every one passed.
  const fs=inv?(inv.findings||[]).filter((f)=>f&&f.level&&f.level!=='ok'&&f.level!=='pass'&&f.level!=='info'):[];
  const said=(x)=>{x=human(String(x||'').trim().slice(0,140));return x?x[0].toUpperCase()+x.slice(1)+(/[.!?]$/.test(x)?'':'.'):x};
  out.push([t('cs.dos.checks'),fs.length?fs.slice(0,2).map((f)=>said(f.detail||f.code)).join(' ')+(fs.length>2?' '+t('cs.dos.more',{n:String(fs.length-2)}):''):t('cs.dos.checks_ok')]);
  // Which rule applied: Purser's code's own rule when it paid alone; else the limit to pay alone in force when it was signed.
  const code=ap.find((a)=>a.approver==="Purser's code");
  const pol=(d.policy&&(d.policy.at_approval||d.policy.at_proposal))||null;const alone=pol&&pol.values?String(pol.values['ap.alone_eur']||''):'';
  out.push([t('cs.dos.rule'),code&&code.note?String(code.note).slice(0,200):alone&&Number(alone)>0?t('cs.dos.rule_over',{limit:money('EUR',alone)})+(pol?' '+t('cs.dos.policy',{v:String(pol.version)}):''):t('cs.dos.rule_all')+(pol?' '+t('cs.dos.policy',{v:String(pol.version)}):'')]);
  // Who signed: the person and the passkey, and whether the signature stands now as the execution guard checks it.
  const persons=ap.filter((a)=>a.approver!=="Purser's code");
  const signed=persons.map((a)=>{const pk=(a.passkeys||[])[0];return t(a.decision==='REJECTED'?'cs.dos.rejected_by':'cs.dos.signed_by',{who:String(a.approver||''),key:pk&&pk.label?String(pk.label):t('cs.dos.passkey'),at:human(String(a.at||''))})});
  out.push([t('cs.dos.who'),signed.length?signed.join(' · ')+(persons.some((a)=>a.decision!=='REJECTED')?' '+t(d.signature&&d.signature.verifies?'cs.dos.sig_ok':'cs.dos.sig_not'):''):code?t('cs.dos.by_code'):t('cs.dos.nobody')]);
  // What came of it: paid by the rail, or held, and by what (the last step of the guard that stopped it).
  const tr=((d.rail||{}).transfers||[])[0]||null,steps=((d.checks||{}).guard||[]),last=steps.length?steps[steps.length-1]:null;
  const st=String(p.status||'');
  out.push([t('cs.dos.outcome'),st==='EXECUTED'?t('cs.dos.paid',{status:String(tr&&tr.status||''),amount:money(p.currency,p.amount)}):st==='PENDING_APPROVAL'?t('cs.dos.waiting'):st==='REJECTED'?t('cs.dos.not_paid'):t('cs.dos.held',{why:human(last?String(last.detail||last.event).slice(0,160):st)})]);
  return out.slice(0,5);
}
// The card: drawn only once the dossier answers; nothing at all for someone who may not read it, or before a payment exists.
function dossierCard(id){
  const card=el('div','card panel why-dossier');card.hidden=true;
  api('/v1/engine/proposals/'+encodeURIComponent(id)+'/dossier',{bg:true}).then((r)=>{
    const d=r&&r.dossier;if(!d)return;
    const full=btn(t('cs.dos.full'),'','download');
    full.onclick=async()=>{full.disabled=true;try{await download('/v1/engine/proposals/'+encodeURIComponent(id)+'/dossier?format=pdf','purser-dossier-'+String(id).replace(/[^\w-]+/g,'_')+'.pdf')}catch(e){if(!(e instanceof Expired))full.after(note(e.message,'bad'))}finally{full.disabled=false}};
    card.replaceChildren(el('h2','',t('cs.dos.h')),dl(dossierLines(d,t,ma,day)),el('div','row2',[full]),el('p','fine',t('cs.dos.fine')));card.hidden=false}).catch(()=>{/* not this person's to read, or no payment yet: nothing is drawn */});
  return card;
}
`;

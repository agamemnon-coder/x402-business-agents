// What stands above a button that signs. A batch: the total per currency, the number of payments and every line with its
// payee, amount and account, never "and 5 more", each line with its own warnings. The engine reads them from the terms that
// are hashed (src/approve/client.ts batchCard, src/engine/host.ts); the approval page reads its own copy of those terms
// (./approveView.ts avBatch). And noSign: a payment a page cannot show gets no button, only a sentence that says so.
// Plain script, carried by the console and the approval page with ./keyStep.ts; it draws with the page's own el() and note().
import { TERMS_BINDINGS } from "../../src/lib/termsBinding.js";

/** The kinds that move no money when signed: every other kind, one this page has never heard of too, needs an amount and a payee in view. */
export const MOVES_NOTHING: readonly string[] = Object.entries(TERMS_BINDINGS).filter(([, b]) => b.money === null).map(([k]) => k);

/** The kinds that wait after a signature (src/policy/cooldown.ts COOLDOWN_KINDS, the same list: test/batch-card.test.ts). A new
 * supplier or a rule does not: no page says of one that it still has to be confirmed. */
export const WAITS_KINDS: readonly string[] = ["invoice_payment", "supplier_payment", "bank_file_payment", "mcp_firewall_call", "payment_batch"];

export const BATCH_CARD_JS = String.raw`
const BC_W={en:{total:'Total',n:'In this batch',one:'1 payment',more:'{n} payments',invoice:'Invoice',fee:'Purser\'s fee',lines:'Every payment in this batch',take:'Take this out of the batch',
    unseen:'This page cannot show the amount and who is paid, so there is no button to sign. Nothing is paid.',unread:'This page cannot show every payment in this batch, so there is no button to sign. Nothing is paid.',
    out:'An earlier payment for this invoice is already on its way. Do not pay it again.',unknown:'An earlier payment for this invoice has no answer yet. Look at the bank before you sign.',pay_unknown:'An earlier payment for this invoice has no answer yet. Look at the bank before you pay.',
    b_out:'An earlier payment for an invoice in this batch is already on its way. Do not sign this batch.',b_unknown:'An earlier payment for an invoice in this batch has no answer yet. Look at the bank before you sign.'},
  nl:{total:'Totaal',n:'In deze batch',one:'1 betaling',more:'{n} betalingen',invoice:'Factuur',fee:'Vergoeding van Purser',lines:'Alle betalingen in deze batch',take:'Haal deze uit de batch',
    unseen:'Deze pagina kan niet laten zien hoeveel er wordt betaald en aan wie. Daarom is er geen knop om te tekenen. Er wordt niets betaald.',unread:'Deze pagina kan niet elke betaling in deze batch laten zien. Daarom is er geen knop om te tekenen. Er wordt niets betaald.',
    out:'Een eerdere betaling voor deze factuur is al onderweg. Betaal hem niet nog eens.',unknown:'Een eerdere betaling voor deze factuur heeft nog geen antwoord. Kijk bij de bank voor je tekent.',pay_unknown:'Een eerdere betaling voor deze factuur heeft nog geen antwoord. Kijk bij de bank voor je betaalt.',
    b_out:'Een eerdere betaling voor een factuur in deze batch is al onderweg. Teken deze batch niet.',b_unknown:'Een eerdere betaling voor een factuur in deze batch heeft nog geen antwoord. Kijk bij de bank voor je tekent.'}};
const bcw=(lang)=>BC_W[(lang||(NL?'nl':'en'))==='nl'?'nl':'en'];
const MOVES_NOTHING=__MOVES_NOTHING__,WAITS_KINDS=__WAITS_KINDS__;
${/** A value a person can read: a string with something in it. Null, a number or nothing at all is not one. Pure. */ ""}
const readable=(v)=>typeof v==='string'&&!!v.trim();
${/** Whether a batch's card shows all that is signed: a total, and a payee, an amount and an account on each of its lines. Pure. */ ""}
const batchWhole=(c)=>!!c&&!c.problem&&Array.isArray(c.lines)&&c.lines.length>0&&c.count===c.lines.length&&Array.isArray(c.totals)&&c.totals.length>0&&c.totals.every(readable)&&c.lines.every((l)=>!!l&&readable(l.payee)&&readable(l.amount)&&readable(l.account));
${/** Why there is no button to sign this proposal, as a sentence; null when what it pays is in view. Pure. */ ""}
function noSign(p,lang){const f=factsIn(p,lang),fs=Array.isArray(f.facts)?f.facts:[],w=bcw(lang),shows=(i)=>Array.isArray(fs[i])&&readable(fs[i][1]);
  if(p.kind==='payment_batch')return batchWhole(f.batch_card)?null:f.batch_card&&f.batch_card.problem||w.unread;
  if(MOVES_NOTHING.includes(p.kind))return null;
  return shows(0)&&/\d/.test(fs[0][1])&&shows(1)?null:w.unseen}
${/** The warnings that stand above the terms: for a batch only those of the whole of it, its lines carry their own. Pure. */ ""}
function warningsOf(p,lang){const f=factsIn(p,lang),ws=f.warnings||[],c=f.batch_card;if(!c)return ws;
  return ws.slice(0,ws.length-c.lines.reduce((n,l)=>n+l.warnings.length,0)).filter((x)=>x!==c.problem)}
${/** What an earlier request of the same invoice is (./billState.ts): known to be out, not known, or '' when there is none. From the invoice's own list, by the rule of ./billState.ts earlierOf; no list is not known. Pure. */ ""}
const earlierIn=(u,pid)=>!Array.isArray(u)?'unknown':u.some((q)=>q.why==='out'&&q.proposal_id!==pid)?'out':u.some((q)=>q.why!=='unread'||q.proposal_id!==pid)?'unknown':'';
${/** The same as the engine's routes answer it with a proposal: of the whole of it, or of one line of a batch. Pure. */ ""}
const earlierOn=(p,id)=>{const xs=(p&&p.earlier||[]).filter((x)=>!id||x.proposal_id===id).map((x)=>x.state);return xs.includes('out')?'out':xs.length?'unknown':''};
${/** That, in words beside the button: out takes the button away, not known stands above it. */ ""}
const earlierNote=(p,at,lang)=>at?note(bcw(lang)[(p&&p.batch_card?'b_':'')+at],at==='out'?'bad':'warn'):null;
${/** The way to take one payment out of a batch that waits (./consoleBatchOut.ts), a screen of the portal that loads when it is opened. */ ""}
const takeOut=(batch,line,lang,who)=>{const a=el('a','btn bt-take',bcw(lang).take);a.href='/#/batch/'+encodeURIComponent(batch)+'/'+encodeURIComponent(line);a.setAttribute('aria-label',bcw(lang).take+(who?': '+who:''));return a};
${/** Every line of a batch, all of them: who, how much, which invoice and account, and what Purser warns about for that one. more: what else is signed for it, in words (the approval page). take: this person may take one out. */ ""}
function batchLines(c,lang,p,take){const w=bcw(lang),ol=el('ol','bt-lines',c.lines.map((l)=>el('li','bt-line',[el('div','bt-h',[el('b','bt-who',l.payee||'?'),el('b','bt-amt',l.amount||'?')]),
    el('p','bt-m',[l.invoice_no?w.invoice+' '+l.invoice_no+' · ':'',el('span','bt-acct',l.account||'?')]),l.fee?el('p','bt-m','+ '+w.fee+' '+l.fee):null,...(l.more||[]).map((x)=>el('p','bt-m',x)),...l.warnings.map((x)=>note(x,'warn')),earlierNote(null,earlierOn(p,l.id||'?'),lang),take&&(p.removals||[]).some((x)=>x.line===l.id)?takeOut(p.id,l.id,lang,l.payee):null])));
  ol.setAttribute('aria-label',w.lines);return ol}
${/** The batch's card: the totals, the number of payments, then every line. Null for anything that is not a batch. */ ""}
function batchView(p,lang,take){const c=factsIn(p,lang).batch_card,w=bcw(lang);if(!c)return null;
  return el('div','bt',[el('div','bt-top',[el('div','',[el('p','bt-k',w.total),...c.totals.map((x)=>el('p','bt-total',x))]),el('div','bt-n',[el('p','bt-k',w.n),el('p','bt-count',c.count===1?w.one:w.more.replace('{n}',c.count))])]),batchLines(c,lang,p,take)])}
`.replace("__MOVES_NOTHING__", () => JSON.stringify(MOVES_NOTHING)).replace("__WAITS_KINDS__", () => JSON.stringify(WAITS_KINDS));

/** Its look, on the console's and the approval page's own colours. */
export const BATCH_CARD_CSS = `
.bt { margin: 12px 0 0; } .bt p { margin: 0; }
.bt-top { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 24px; padding-bottom: 12px; }
.bt-k { color: var(--muted, var(--sub)); font-size: 14px; }
.bt-total { font-size: 24px; line-height: 1.25; font-weight: 600; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.bt-count { font-size: 16px; line-height: 1.9; font-weight: 600; }
.bt-lines { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--border, var(--line)); }
.bt-line { padding: 10px 0; border-bottom: 1px solid var(--border, var(--line)); }
.bt-h { display: flex; justify-content: space-between; align-items: baseline; gap: 4px 16px; font-size: 15px; line-height: 1.4; }
.bt-who { font-weight: 600; min-width: 0; overflow-wrap: anywhere; } .bt-amt { font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
.bt-line p.bt-m { margin: 2px 0 0; font-size: 15px; line-height: 1.45; overflow-wrap: anywhere; } .bt-acct { white-space: nowrap; }
.bt-take { display: inline-flex; align-items: center; min-height: 44px; margin: 8px 0 0; color: var(--brand, var(--accent)); }
.bt-line > [class^="note"] { margin: 6px 0 0; } .bt-line > .acts { margin: 10px 0 2px; } .bt-lines + .acts { margin-top: 20px; }
`;

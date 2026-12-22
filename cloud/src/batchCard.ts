// What stands above a button that signs. A batch: the total per currency, the number of payments and every line with its
// payee, amount and account, never "and 5 more", each line with its own warnings. The engine reads them from the terms that
// are hashed (src/approve/client.ts batchCard, src/engine/host.ts); the approval page reads its own copy of those terms
// (./approveView.ts avBatch). And noSign: a payment a page cannot show gets no button, only a sentence that says so.
// Plain script, carried by the console and the approval page with ./keyStep.ts; it draws with the page's own el() and note().
import { TERMS_BINDINGS } from "../../src/lib/termsBinding.js";

/** The kinds that move no money when signed: every other kind, one this page has never heard of too, needs an amount and a payee in view. */
export const MOVES_NOTHING: readonly string[] = Object.entries(TERMS_BINDINGS).filter(([, b]) => b.money === null).map(([k]) => k);

export const BATCH_CARD_JS = String.raw`
const BC_W={en:{total:'Total',n:'In this batch',one:'1 payment',more:'{n} payments',invoice:'Invoice',fee:'Purser\'s fee',lines:'Every payment in this batch',
    unseen:'This page cannot show the amount and who is paid, so there is no button to sign. Nothing is paid.',unread:'This page cannot show every payment in this batch, so there is no button to sign. Nothing is paid.'},
  nl:{total:'Totaal',n:'In deze batch',one:'1 betaling',more:'{n} betalingen',invoice:'Factuur',fee:'Vergoeding van Purser',lines:'Alle betalingen in deze batch',
    unseen:'Deze pagina kan niet laten zien hoeveel er wordt betaald en aan wie. Daarom is er geen knop om te tekenen. Er wordt niets betaald.',unread:'Deze pagina kan niet elke betaling in deze batch laten zien. Daarom is er geen knop om te tekenen. Er wordt niets betaald.'}};
const bcw=(lang)=>BC_W[(lang||(NL?'nl':'en'))==='nl'?'nl':'en'];
const MOVES_NOTHING=__MOVES_NOTHING__;
/** A value a person can read: a string with something in it. Null, a number or nothing at all is not one. Pure. */
const readable=(v)=>typeof v==='string'&&!!v.trim();
/** Whether a batch's card shows all that is signed: a total, and a payee, an amount and an account on each of its lines. Pure. */
const batchWhole=(c)=>!!c&&!c.problem&&Array.isArray(c.lines)&&c.lines.length>0&&c.count===c.lines.length&&Array.isArray(c.totals)&&c.totals.length>0&&c.totals.every(readable)&&c.lines.every((l)=>!!l&&readable(l.payee)&&readable(l.amount)&&readable(l.account));
/** Why there is no button to sign this proposal, as a sentence; null when what it pays is in view. Pure. */
function noSign(p,lang){const f=factsIn(p,lang),fs=Array.isArray(f.facts)?f.facts:[],w=bcw(lang),shows=(i)=>Array.isArray(fs[i])&&readable(fs[i][1]);
  if(p.kind==='payment_batch')return batchWhole(f.batch_card)?null:f.batch_card&&f.batch_card.problem||w.unread;
  if(MOVES_NOTHING.includes(p.kind))return null;
  return shows(0)&&/\d/.test(fs[0][1])&&shows(1)?null:w.unseen}
/** The warnings that stand above the terms: for a batch only those of the whole of it, its lines carry their own. Pure. */
function warningsOf(p,lang){const f=factsIn(p,lang),ws=f.warnings||[],c=f.batch_card;if(!c)return ws;
  return ws.slice(0,ws.length-c.lines.reduce((n,l)=>n+l.warnings.length,0)).filter((x)=>x!==c.problem)}
/** Every line of a batch, all of them: who, how much, which invoice and account, and what Purser warns about for that one. */
function batchLines(c,lang){const w=bcw(lang),ol=el('ol','bt-lines',c.lines.map((l)=>el('li','bt-line',[el('div','bt-h',[el('b','bt-who',l.payee||'?'),el('b','bt-amt',l.amount||'?')]),
    el('p','bt-m',[l.invoice_no?w.invoice+' '+l.invoice_no+' · ':'',el('span','bt-acct',l.account||'?')]),l.fee?el('p','bt-m','+ '+w.fee+' '+l.fee):null,...l.warnings.map((x)=>note(x,'warn'))])));
  ol.setAttribute('aria-label',w.lines);return ol}
/** The batch's card: the totals, the number of payments, then every line. Null for anything that is not a batch. */
function batchView(p,lang){const c=factsIn(p,lang).batch_card,w=bcw(lang);if(!c)return null;
  return el('div','bt',[el('div','bt-top',[el('div','',[el('p','bt-k',w.total),...c.totals.map((x)=>el('p','bt-total',x))]),el('div','bt-n',[el('p','bt-k',w.n),el('p','bt-count',c.count===1?w.one:w.more.replace('{n}',c.count))])]),batchLines(c,lang)])}
`.replace("__MOVES_NOTHING__", () => JSON.stringify(MOVES_NOTHING));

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
.bt-line p.bt-m { margin: 2px 0 0; color: var(--muted, var(--sub)); font-size: 14px; line-height: 1.45; overflow-wrap: anywhere; } .bt-acct { white-space: nowrap; }
.bt-line > [class^="note"] { margin: 6px 0 0; }
`;

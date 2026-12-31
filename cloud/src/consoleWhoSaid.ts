// "Who said what" on an invoice's own page (31 Dec 2026; docs/who-said-what.md): the readers, Purser's checks, the Checker, the
// Coder, the Payer and a person, each with one word in the order it happened; a word that did not count struck through, with
// who overruled it; and on the last line whose turn it is. GET /v1/invoices/{id}/who-said (./whoSaid.ts) answers it in words.
//
// It only shows: there is no button in it, and nothing here decides. It comes after the page stands, so the page is never later
// for it, and when it does not come the page is complete without it. Every word is set as text: a supplier's words are not in
// it, and the one sentence of a model (own_words) stands in quotes, as its own.
//
//   wsIn(...)    in sight when something was overruled, two readings differed or the invoice is held; else in the closed part
//   saidView(...)  the card itself, in a file of its own (docs/portal-parts.md). o.mine(role): whether it is this person's turn; o.line: only that everybody agreed
//
// The words of each line come from the server in the language asked for, so this file holds only what is around them.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const WHO_SAID_WORDS = {
  en: {
    h: "Who said what", none: "Not recorded for this invoice.", all: "Everybody agreed", each: "What each of them said", off: "Did not count:", own: "In its own words:", more: "For a specialist", times: "asked {n} times",
    you: "It is your turn.", cfo: "It is the CFO's turn.", owner: "It is an owner's turn.", person: "It is a colleague's turn.", supplier: "It is the supplier's turn, since {d}.", purser: "Purser is sending the payment.", bank: "Your bank has the payment.", nobody: "Done.",
  },
  nl: {
    h: "Wie zei wat", none: "Niet vastgelegd bij deze factuur.", all: "Iedereen was het eens", each: "Wat elk van hen zei", off: "Telde niet:", own: "In zijn eigen woorden:", more: "Voor een specialist", times: "{n} keer gevraagd",
    you: "Nu ben jij aan zet.", cfo: "Nu is de CFO aan zet.", owner: "Nu is een eigenaar aan zet.", person: "Nu is een collega aan zet.", supplier: "De leverancier is aan zet, sinds {d}.", purser: "Purser verstuurt de betaling.", bank: "Je bank heeft de betaling.", nobody: "Klaar.",
  },
} as const;

export const WHO_SAID_JS = String.raw`
${/* --- Who said what (./consoleWhoSaid.ts) ------------------------------------------------------------------------------ */""}
const WS_W=` + json(WHO_SAID_WORDS) + String.raw`;
async function saidView(r,o){
  const W=WS_W[NL?'nl':'en'],box=el('section','card panel whos',el('h2','',W.h));
  if(!r.recorded){box.append(el('p','',W.none));return box}
  const deep=r.lines.filter((l)=>l.rule||l.times).map((l)=>el('p','',[l.name+': ',l.rule?el('code','',l.rule):null,l.times?(l.rule?', ':'')+W.times.replace('{n}',l.times):null])),B=r.ball,you=B.who==='person'&&o.mine(B.role);
  const rows=[el('ol','who-l',r.lines.map((l)=>{const no=!l.used&&l.verdict!=='no_answer';
    return el('li',l.used&&['stop','hold','reject','no','not_signed'].includes(l.verdict)?'who-no':'',[el('span','who-w',l.name),el('div','',[no?el('span','vh',W.off+' '):null,el(no?'s':'b','',l.word),l.says?el('p','',l.says):null,l.own_words?el('p','who-q',[W.own+' ',el('q','',l.own_words)]):null])])})),
    deep.length?el('details','who-d',[el('summary','',[W.more,ic('chevron-down')]),...deep]):null];
  if(o.line)box.append(el('p','who-all',W.all+': '+r.lines.filter((l)=>!['owner','cfo','person'].includes(l.who)).map((l)=>l.name).join(', ')+'.'),el('details','who-d',[el('summary','',[W.each,ic('chevron-down')]),...rows.filter(Boolean)]));
  else box.append(...rows.filter(Boolean),B.who==='unknown'?'':el('p','who-b'+(you?' you':''),you?W.you:W[B.at||(B.who==='person'?B.role||'person':B.who)].replace('{d}',day(B.since))));
  return box}
${/* at: its place in the column; rest: the closed part at the end of the page. It asks again when the invoice moved. */""}
async function wsIn(id,at,rest,held,mine){
  const [r,f]=await Promise.all([api('/v1/invoices/'+encodeURIComponent(id)+'/who-said?lang='+(NL?'nl':'en'),{bg:true}).catch(()=>null),pwFilm('saidView').catch(()=>null)]);
  ${/* No answer after the invoice moved: the old turn may be over, so the page goes on without the card. */""}
  if(!r||!f){at.replaceChildren();rest.replaceChildren();at.hidden=true;return}
  const see=r.recorded&&(r.disputed||held),card=await f(r,{mine,line:r.agreed&&!see}),to=see?at:rest;
  for(const x of [at,rest])x.replaceChildren(...(x===to?[card]:[]));at.hidden=!see}
`;

export const WHO_SAID_CSS = `
${/* Who said what: a name, and beside it one large word; the turn on a band of ink along the card's foot. */""}
.who-at[hidden] { display: none; }
.signed-in #view .card.panel.whos { display: grid; gap: 20px; overflow: hidden; } .signed-in #view .card.whos:has(> .who-b) { padding-bottom: 0; } .whos > :is(h2, p) { margin: 0; } .whos > p { font-size: 16px; }
.who-l { list-style: none; margin: 0; padding: 0; display: grid; gap: 16px; } .who-l li { display: grid; grid-template-columns: minmax(0, 7.4em) minmax(0, 1fr); gap: 4px 16px; align-items: baseline; font-size: 16px; } .who-l li > div { min-width: 0; }
.who-w { color: var(--muted); } .who-l :is(b, s) { font-size: 1.4em; line-height: 1.12; font-weight: 720; overflow-wrap: anywhere; } .who-l s { color: var(--muted); font-weight: 600; text-decoration-thickness: 2px; }
.who-l p { margin: 4px 0 0; line-height: 1.4; text-wrap: pretty; overflow-wrap: anywhere; } .who-q { color: var(--muted); } .who-q q { color: var(--text); }
.signed-in #view .who-d { margin: 0; padding: 0; } .signed-in #view .who-d > summary { min-height: 44px; font-size: 16px; font-weight: 500; } .who-d[open] > summary .ic { transform: rotate(180deg); } .who-d > p { margin: 0 0 6px; overflow-wrap: anywhere; } .who-d code { font-size: 1em; } .who-d .who-l { margin: 10px 0 6px; }
.whos > .who-b { margin: 0 -22px; padding: 20px 22px 22px; background: var(--text); color: var(--bg); font-size: 27px; line-height: 1.1; font-weight: 730; text-wrap: balance; } .whos > .who-b.you::before { content: ""; display: inline-block; width: .46em; height: .46em; margin-right: .42em; border-radius: 50%; background: color-mix(in srgb, var(--ok) 62%, var(--bg)); vertical-align: .08em; }
.whos > .who-all { font-size: 1.25em; line-height: 1.25; font-weight: 680; text-wrap: balance; }
@media (forced-colors: active) { .whos > .who-b { border-top: 2px solid CanvasText; } .whos > .who-b.you::before { background: CanvasText; } }
`;

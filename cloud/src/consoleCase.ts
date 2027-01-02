// What the Caseworker worked out, on the held invoice's own page (1 January 2027; src/engine/casework.ts, docs/casework.md): one sentence, the
// paper it rests on, and one button. The sentence, the amounts and the mail are the engine's (`case` in GET /v1/engine/invoices), made by code;
// this page writes none of them. The button is a route that was there: an order's link or its goods, "Do not pay this", or a note
// that somebody was asked. Every check runs again after it, and nothing here pays, approves or releases.
//
// Once it stands, the card "Why Purser stopped this" (./consoleWays.ts) goes behind one closed line under it: there is still every other way
// out. Where this does not load, or there is nothing worked out, that card stands as it stood.
//
// The view is a file of its own, which only such an invoice loads (docs/portal-parts.md). What an invoice says is set as text.
import { PALETTE } from "./consoleLook.js";

export const CASE_WORDS = {
  en: {
    link: "Yes, this is {po}", linked: "{po} belongs to this invoice now. Purser checked it again.",
    mail_receipt: "Ask a colleague", mail_colleague: "Ask a colleague", mail_supplier: "Mail the supplier", read: "Read the mail", copy: "Copy", own: "You send this mail yourself. Purser sends nothing.",
    asked: "Asked on {day} by {name}.", wait: "When you have the answer, go on here.", wait_come: "Did it come in? Note it here.",
    came: "It came in", already: "It came in already", came_q: "You note that {amt} of order {po} came in. Then Purser checks this invoice again.", came_with: "You note that {amt} of order {po} came in, for this invoice and {ids} together. Then Purser checks them again.", came_go: "Yes, {amt} came in", no: "Not yet",
    stop: "Do not pay this one", stop_q: "This is final: Purser never pays this one. {of} stays as it is.", stop_go: "Yes, do not pay it", back: "Go back",
    address: "Use the address you already had, not the one on this invoice.", is_linked: "This invoice is for order {po}. {name} said so.", wrong: "That is wrong", unlinked: "{po} does not belong to this invoice any more.", order: "Order {po}", order_shut: "Order {po}, closed", ordered: "Ordered", received: "Came in", others: "On {ids}", this: "This invoice", more: "another invoice", lacks: "Not noted yet", two_this: "This one", two_that: "The other one",
    who_code: "Worked out by Purser's own rules. You decide.", who_model: "Our AI pointed at it, and Purser's rules looked it up. You decide.", may: "An owner or whoever does the invoices can press here.",
    rest: "Why it was stopped, and what else you can do",
  },
  nl: {
    link: "Ja, dit is {po}", linked: "{po} hoort nu bij deze factuur. Purser heeft hem opnieuw nagekeken.",
    mail_receipt: "Vraag een collega", mail_colleague: "Vraag een collega", mail_supplier: "Mail de leverancier", read: "Lees de mail", copy: "Kopieer", own: "Jij stuurt deze mail zelf. Purser stuurt niets.",
    asked: "Gevraagd op {day} door {name}.", wait: "Heb je antwoord, ga dan hier verder.", wait_come: "Is het binnen? Noteer het dan hier.",
    came: "Het is binnen", already: "Het is al binnen", came_q: "Je noteert dat er voor {amt} van order {po} binnen is. Daarna kijkt Purser deze factuur opnieuw na.", came_with: "Je noteert dat er voor {amt} van order {po} binnen is, voor deze factuur en {ids} samen. Daarna kijkt Purser ze opnieuw na.", came_go: "Ja, {amt} is binnen", no: "Nog niet",
    stop: "Deze niet betalen", stop_q: "Dit is definitief: Purser betaalt deze nooit. {of} blijft zoals hij is.", stop_go: "Ja, niet betalen", back: "Terug",
    address: "Gebruik het adres dat je al had, niet dat op deze factuur.", is_linked: "Deze factuur hoort bij order {po}. Dat zei {name}.", wrong: "Dat klopt niet", unlinked: "{po} hoort niet meer bij deze factuur.", order: "Order {po}", order_shut: "Order {po}, gesloten", ordered: "Besteld", received: "Binnen", others: "Op {ids}", this: "Deze factuur", more: "een andere factuur", lacks: "Nog niet genoteerd", two_this: "Deze", two_that: "De andere",
    who_code: "Uitgezocht met de eigen regels van Purser. Jij beslist.", who_model: "Onze AI wees hem aan, en de regels van Purser zochten hem op. Jij beslist.", may: "Een eigenaar of wie de facturen doet, kan hier drukken.",
    rest: "Waarom hij stilstaat, en wat je nog meer kunt doen",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const CASE_JS = String.raw`
${/* --- What the Caseworker worked out (cloud/src/consoleCase.ts) ------------------------------------------------------------- */""}
${/** Its sentence in a list: '' where there is none. Pure. */""}
const caseHead=(i)=>{const s=i&&i.case&&i.case.says&&i.case.says[NL?'nl':'en'];return s?s.h:''};
${/** The same with what stands under it, where there is room for both. Pure. */""}
const caseAll=(i)=>{const h=caseHead(i);return h?h+' '+i.case.says[NL?'nl':'en'].p:''};
${/** Its place on the invoice's page; null where nothing was worked out, and no person said which order it is for. ways: the card of ./consoleWays.ts, which goes behind a closed line once this one stands. */""}
function casePart(v,o,ways){if(!v||!(v.case&&ways)&&!v.linked_order)return null;const box=el('section','');box.hidden=true;box.id='case';pwFilm('caseView').then((f)=>f&&f(v,o,box,ways),()=>{});return box}
const CW_W=` + json(CASE_WORDS) + String.raw`;
async function caseView(v,o,box,ways){
  const w=(k,x)=>{let s=CW_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(x||{}))s=s.split('{'+a+'}').join(String(b));return s};
  ${/* Which order a person said it is for, and the way back while nothing is filed for payment. */""}
  const L=v.linked_order,linked=()=>{if(!L)return null;const b=el('button','cw-q',w('wrong')),bad=el('div','');b.type='button';b.dataset.act='unlink';bad.setAttribute('role','status');
    b.onclick=async()=>{b.disabled=true;bad.replaceChildren();try{await api('/v1/engine/purchase-orders/unlink',{method:'POST',body:{invoice_id:v.id}});hoKeep(w('unlinked',{po:L.po_no}),'ok');await o.moved()}catch(e){if(e instanceof Expired)return;b.disabled=false;bad.replaceChildren(note(e.message,'bad'))}};
    return el('div','cw-linked',[el('p','',w('is_linked',{po:nb(L.po_no),name:L.by})),o.may&&L.can?b:null,bad])};
  if(!v.case||!ways){box.replaceChildren(linked());box.hidden=false;return}
  const C=v.case,S=C.says[NL?'nl':'en'],A=C.act,M=C.mail&&C.mail[NL?'nl':'en'],F=C.facts[0],go=el('div','cw-go'),err=el('div','cw-err'),at='/v1/engine/invoices/'+encodeURIComponent(v.id);err.setAttribute('role','status');
  const failed=(e)=>err.replaceChildren(note(answerLost(e)?how('lost'):e.message,'bad'));
  ${/* One press: what it asks of the server, then the page is read again and says what came of it. */""}
  const press=(b,run,said)=>{b.onclick=async()=>{b.disabled=true;err.replaceChildren();try{await run();if(said)hoKeep(said,'ok');await o.moved()}catch(e){if(e instanceof Expired)return;b.disabled=false;failed(e)}};return b};
  const big=(k,x,icon)=>{const b=btn('','primary cw-b');b.replaceChildren(el('span','',w(k,x)),ic(icon||'arrow-right'));return b},quiet=(k,f)=>{const b=el('button','cw-q',w(k));b.type='button';b.onclick=f;return b};
  ${/* A press that writes something down for good says first what that is. */""}
  const sure=(words,yes,no,run,said)=>{const y=press(big(...yes),run,said),n=quiet(no,()=>{err.replaceChildren();draw();const f=go.querySelector('button,a');if(f)f.focus()}),p=el('p','cw-p',words);p.tabIndex=-1;go.replaceChildren(p,el('div','cw-row',[y,n]));p.focus()};
  const receive=()=>{const amt=nb(ma(v.currency,A.amount));sure(w(A.with.length?'came_with':'came_q',{amt,po:nb(A.po_no),ids:A.with.slice(0,3).join(', ')}),['came_go',{amt},'check'],'no',()=>api('/v1/engine/purchase-orders/receipt',{method:'POST',body:{po_no:A.po_no,amount:A.amount,seen:A.seen}}),null)};
  const stop=()=>sure(w('stop_q',{of:A.of}),['stop_go',{},'check'],'back',()=>api(at+'/do-not-pay',{method:'POST',body:{reason:A.reason}}),wyw('stop_done',{id:v.id}));
  let asked=null;
  function draw(){
    const can=o.may,rows=[];
    if(M){
      if(asked)rows.push(el('p','cw-p',[el('b','',w('asked',{day:nb(day(asked.at)),name:asked.by})),' '+(A?w('wait_come'):w('wait'))]));
      if(asked&&A){if(can){const b=big('came',{},'check');b.onclick=receive;b.dataset.act='came';rows.push(b)}}
      else if(!asked&&can){const a=el('a','btn primary cw-b',[el('span','',w(C.step==='ask_supplier'?'mail_supplier':C.step==='ask_receipt'?'mail_receipt':'mail_colleague')),ic('mail')]);a.href='mailto:?subject='+encodeURIComponent(M.subject)+'&body='+encodeURIComponent(M.body);a.dataset.act='ask';
        ${/* It is noted on the invoice who asked, so the next person knows; the mail itself is the person's own. */""}
        a.onclick=()=>{api(at+'/notes',{method:'POST',body:{text:C.note}}).then((r)=>{asked={by:r.work.by,at:r.work.at};draw()},(e)=>{if(!(e instanceof Expired))failed(e)})};rows.push(a);if(C.step==='ask_supplier')rows.push(el('p','cw-addr',w('address')));
        if(A){const q=quiet('already',receive);q.dataset.act='already';rows.push(q)}}
      const cp=btn(w('copy'),'','copy');cp.onclick=async()=>{try{await navigator.clipboard.writeText(M.subject+'\n\n'+M.body);cp.replaceChildren(ic('circle-check'),t('cs.copied'))}catch(x){}};
      rows.push(el('details','cw-mail',[el('summary','',[w('read'),ic('chevron-down')]),el('b','',M.subject),el('p','cw-text',M.body.replace(/([€£$]) (?=\d)/g,'$1\u00a0')),el('div','cw-row',[cp]),el('p','cw-own',w('own'))]))}
    else if(A&&can){const link=A.do==='link',b=big(link?'link':'stop',{po:nb(A.po_no||'')},link?'check':'arrow-right');b.dataset.act=A.do;if(link)press(b,()=>api('/v1/engine/purchase-orders/link',{method:'POST',body:{invoice_id:v.id,po_no:A.po_no}}),w('linked',{po:A.po_no}));else b.onclick=stop;rows.push(b)}
    if(!can)rows.push(el('p','cw-own',w('may')));
    go.replaceChildren(...rows)}
  ${/* What it rests on, as paper: the order with what came in, or the two bills beside each other. */""}
  const line=(k,x,cls)=>el('div',cls||'',[el('dt','',k),el('dd','num',nb(x))]),m=(x)=>ma(v.currency,x),cents=(x)=>Math.round(Number(x)*100);
  function paper(){
    if(!F)return null;
    if(F.kind==='order'){const all=cents(F.ordered),got=cents(F.received),on=cents(F.on_others),bar=el('div','cw-bar');bar.setAttribute('aria-hidden','true');const fill=el('i','');fill.style.width=(all?Math.min(100,got/all*100):0)+'%';bar.append(fill);
      const h=el('h3','',w(F.closed?'order_shut':'order',{po:F.id})),a=el('a','',[h,ic('arrow-right')]);a.href='#/orders';
      return el('div','cw-paper',[a,bar,el('dl','',[line(w('ordered'),m(F.ordered)),line(w('received'),m(F.received)),on?line(w('others',{ids:F.also_on.slice(0,2).join(', ')||w('more')}),m(F.on_others)):null,line(w('this'),m(v.total),'cw-this'),A&&A.do==='receive'?line(w('lacks'),m(A.amount),'cw-gap'):null])])}
    const side=(k,i)=>{const no=el('p','cw-no',[i.link?vxLink(i.id):i.id,el('span','',i.no)]);return el('div','cw-side',[el('p','cw-k',w(k)),el('p','cw-amt num',nb(ma(i.currency,i.total))),no,i.date?el('p','cw-d',nb(day(i.date))):null,el('p','cw-d',i.status)])};
    return el('div','cw-paper cw-two',[side('two_this',{id:v.id,no:v.invoice_no,currency:v.currency,total:v.total,date:v.issue_date,status:statusWords(v.status,v.status_words)}),side('two_that',{id:F.id,no:F.no,currency:F.currency,total:F.total,date:F.date,status:statusWords(F.status),link:true})])}
  const h=el('h2','cw-h',S.h),sheet=paper();h.tabIndex=-1;
  box.className='cw'+(sheet?'':' cw-one');
  box.replaceChildren(...[el('div','cw-t',[h,el('p','cw-l',S.p),go,err,linked(),el('p','cw-own cw-who',w(C.by==='model'?'who_model':'who_code'))]),sheet].filter(Boolean));draw();
  const fold=el('details','cw-rest',[el('summary','',[w('rest'),ic('chevron-down')])]);ways.replaceWith(fold);fold.append(ways);box.hidden=false;
  ${/* Whether somebody was asked already, in the very words that a press writes down. */""}
  if(C.note)api('/v1/engine/exceptions',{bg:true}).then((E)=>{const x=(E.items||[]).find((y)=>y.id===v.id),n=x&&x.work.filter((y)=>y.kind==='note'&&y.text===C.note).pop();if(n&&!asked){asked=n;draw()}}).catch(()=>{})}
`;

/** Paper keeps the day's inks at night too. */
const DAY = (["surface", "text", "muted", "border", "accent", "sunken"] as const).map((k) => `--${k}: ${PALETTE.light[k]};`).join(" ");
export const CASE_CSS = `
.cw { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 28px clamp(32px, 5vw, 84px); align-items: start; margin: 0 0 30px; padding: 32px 0 36px; border-top: 2px solid var(--text); font-size: 18px; line-height: 1.5; } .cw[hidden] { display: none; } .cw-one { grid-template-columns: minmax(0, 46em); } .cw :is(p, h2, h3, dl, dd) { margin: 0; } :root:root body #view .cw [tabindex="-1"]:focus { outline: 0 !important; }
:root body #view .cw .cw-h { font-size: clamp(34px, 4.6vw, 64px); line-height: 1.02; font-weight: 730 !important; font-stretch: 112%; letter-spacing: -.04em; text-wrap: balance; overflow-wrap: anywhere; } ${/* The sentence is the largest thing on the page then; whose invoice it is stands over it, smaller. */""} :root body #view:has(> .cw:not([hidden])) > .dhead h1 { font-size: clamp(21px, 1.9vw, 26px); letter-spacing: -.025em; } #view:has(> .cw:not([hidden])) > .dhead { margin-bottom: 18px; }
.signed-in #view .cw .cw-l { margin-top: 18px; max-width: 30em; font-size: clamp(19px, 1.6vw, 22px); line-height: 1.42; text-wrap: pretty; }
.cw-go { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; margin-top: 28px; } .cw-go:empty { display: none; } .signed-in #view .cw-p { max-width: 32em; margin-bottom: 12px; font-size: 18px; } .cw-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 26px; }
:root:root body .cw-b { display: inline-flex; justify-content: space-between; align-items: center; gap: 34px; min-width: min(100%, 300px); min-height: 60px; padding: 0 22px 0 26px; border-radius: 14px; font-size: 19px; font-weight: 660; text-align: left; text-decoration: none; } .cw-b .ic { margin: 0; } .cw-b svg { display: block; width: 22px; height: 22px; }
.cw-q { min-height: 48px; padding: 0; border: 0; background: none; color: var(--text); font: 600 18px/1.3 var(--face); cursor: pointer; text-decoration: underline; text-decoration-color: var(--muted); text-underline-offset: 6px; } .signed-in #view .cw .cw-own { font-size: 16px; color: var(--muted); } .signed-in #view .cw .cw-who { margin-top: 26px; } .signed-in #view .cw-addr { margin: 4px 0 0; font-size: 16px; } .cw-linked { display: flex; flex-wrap: wrap; align-items: center; gap: 0 22px; margin: 20px 0 0; font-size: 17px; } .signed-in #view .cw-linked p { margin: 0; font-size: 17px; } #case > .cw-linked { margin: 0 0 20px; } @media (min-width: 981px) { #case:not([hidden], .cw) + .tc { margin-top: 54px; } }
.cw-err:not(:empty) { margin-top: 14px; }
.cw-mail { width: 100%; max-width: 34em; } .cw-mail > summary, .cw-rest > summary { display: inline-flex; align-items: center; gap: 9px; min-height: 48px; list-style: none; cursor: pointer; font-weight: 600; } .signed-in #view :is(.cw-mail, .cw-rest) > summary { height: auto; min-height: 48px; font-size: 18px; } :is(.cw-mail, .cw-rest) > summary::-webkit-details-marker { display: none; } :is(.cw-mail, .cw-rest) > summary svg { display: block; width: 18px; height: 18px; } :is(.cw-mail, .cw-rest)[open] > summary .ic { transform: rotate(180deg); }
.cw-mail > b { display: block; margin-top: 8px; } .signed-in #view .cw .cw-text { margin: 10px 0 16px; padding-left: 16px; border-left: 3px solid var(--border); font-size: 17px; white-space: pre-wrap; overflow-wrap: anywhere; } :root:root body .cw-mail .btn { min-height: 48px; padding: 0 18px; font-size: 17px; } .cw-mail .cw-own { margin-top: 10px; }
.cw-paper { ${DAY} --accent-ink: ${PALETTE.light.accent}; min-width: 0; padding: 26px clamp(20px, 2.2vw, 34px) 20px; background: #fff; color: var(--text); color-scheme: light; border-radius: 6px; box-shadow: 0 0 0 1px rgba(11, 28, 44, .12), 0 30px 50px -26px rgba(11, 28, 44, .35); } .cw-paper > a { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 44px; color: inherit; text-decoration: none; } .cw-paper > a:hover h3 { text-decoration: underline; text-underline-offset: 5px; } .cw-paper > a svg { display: block; width: 20px; height: 20px; }
.signed-in #view .cw-paper h3 { font-size: 25px; line-height: 1.15; font-weight: 700 !important; letter-spacing: -.03em; overflow-wrap: anywhere; } .cw-bar { height: 14px; margin: 12px 0 16px; border-radius: 4px; background: var(--sunken); box-shadow: inset 0 0 0 1px var(--border); overflow: hidden; } .cw-bar i { display: block; height: 100%; background: var(--accent); }
.cw-paper dl > div { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 16px; padding: 11px 0; border-top: 1px solid var(--border); font-size: 18px; } .cw-paper dt { min-width: 0; overflow-wrap: anywhere; } .cw-paper dd { white-space: nowrap; font-weight: 600; } .cw-paper dl .cw-this { border-top: 2px solid var(--text); } .cw-paper .cw-gap { font-weight: 700; } .cw-paper .cw-gap dd { font-weight: 760; font-size: 22px; line-height: 1.2; }
.cw-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0; } .cw-side { container-type: inline-size; min-width: 0; } .cw-side + .cw-side { padding-left: clamp(14px, 1.6vw, 24px); border-left: 1px solid var(--border); } .cw-side:first-child { padding-right: clamp(14px, 1.6vw, 24px); } .signed-in #view .cw-side p { font-size: 17px; overflow-wrap: anywhere; } .signed-in #view .cw-side .cw-k { font-weight: 660; } .signed-in #view .cw-side .cw-amt { margin: 12px 0 14px; font-size: clamp(19px, 15cqi, 30px); line-height: 1.1; font-weight: 740; letter-spacing: -.03em; white-space: nowrap; } .cw-no span { display: block; } .cw-no a { display: inline-flex; align-items: center; min-height: 44px; margin: -10px 0; color: inherit; font-weight: 600; text-underline-offset: 4px; }
${/* Home's sheet holds a whole sentence then: the engraved lines begin where the words have ended, and on a phone they are a band of their own over them. */""} .td-case { --tx: min(470px, 58%); } .td-case .td-wave { inset: 50% 0 auto var(--tx); width: calc(100% - var(--tx)); height: auto; aspect-ratio: 428 / 170; translate: 0 -50%; } .signed-in #view .td-case :is(.td-who, .td-amt, .td-y) { max-width: calc(var(--tx) - 34px); overflow-wrap: anywhere; } .signed-in #view .td-case .td-amt { font-size: clamp(38px, 4.4vw, 56px); }
@media (max-width: 640px) { .td-case .td-wave { position: relative; inset: auto; translate: none; aspect-ratio: auto; z-index: 0; width: calc(100% + 44px); height: 76px; margin: -24px -22px 18px; opacity: .6; } .signed-in #view .td-case :is(.td-who, .td-amt, .td-y) { max-width: none; } }
${/* Home: what was worked out is good news, so it is read beside the heading. */""} .signed-in #view .td-cases .lede { margin-top: 10px; font-size: 20px; font-weight: 600; }
.cw-rest { margin: 0 0 26px; border-block: 1px solid var(--border); } .signed-in #view .cw-rest > summary { display: flex; justify-content: space-between; min-height: 62px; } .cw-rest > .ways { margin: 8px 0 26px; }
@media (max-width: 940px) { .cw { grid-template-columns: minmax(0, 1fr); gap: 30px; margin-bottom: 22px; padding: 22px 0 28px; } .cw-go, .cw-row, .cw-row > .cw-b, .cw-go > .cw-b { width: 100%; } .cw-row { gap: 4px; flex-direction: column; align-items: stretch; } .cw-row > .cw-q { text-align: left; } .cw-mail .btn { width: auto; align-self: flex-start; } }
@media (max-width: 360px) { :root body #view .cw .cw-h { font-size: 30px; } .cw { padding-top: 18px; } .signed-in #view .cw .cw-l { margin-top: 12px; font-size: 18px; } .cw-go { margin-top: 18px; } }
@media (forced-colors: active) { .cw-paper { border: 1px solid; } .cw-bar { border: 1px solid; } .cw-bar i { background: Highlight; forced-color-adjust: none; } }
`;

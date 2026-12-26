// An invoice's checks on paper (24 Dec 2026): for who reads from paper, or keeps it with the books. The page draws it from
// what it already holds (GET /v1/invoices/{id}, the engine's view and its events); nothing is asked or sent for it, and
// what is not known is said to be not known. The same way as the signed note prints (./consoleNote.ts): a class on <body>
// while the browser prints. Checked in a browser by test/browser/everyone.check.ts.

export const PRINT_CHECKS_WORDS = {
  en: {
    go: "Print these checks", h: "Checks of invoice {no}", supplier: "Supplier", amount: "Amount", account: "Account", ends: "ends in {last4}", ours: "Purser's reference", stands: "Where it stands",
    passed: "Passed", found: "Found", none: "No check is recorded for this invoice.", all: "Every check passed. Which ones is not in this record.", happened: "What happened (times in UTC)", nothing: "Nothing is recorded yet.", test: "This is test money. No real money moves.", at: "Printed from Purser on {when}.",
  },
  nl: {
    go: "Print deze controles", h: "Controles van factuur {no}", supplier: "Leverancier", amount: "Bedrag", account: "Rekening", ends: "eindigt op {last4}", ours: "Kenmerk van Purser", stands: "Hoe het ervoor staat",
    passed: "Goed", found: "Gevonden", none: "Voor deze factuur is geen controle vastgelegd.", all: "Alle controles zijn goed. Welke dat zijn staat niet in dit overzicht.", happened: "Wat er gebeurde (tijden in UTC)", nothing: "Er is nog niets vastgelegd.", test: "Dit is testgeld. Er gaat geen echt geld weg.", at: "Geprint uit Purser op {when}.",
  },
} as const;

export const PRINT_CHECKS_JS = `const PCH_W=${JSON.stringify(PRINT_CHECKS_WORDS).replace(/</g, "\\u003c")};` + String.raw`
const pchw=(k,v)=>{const s=PCH_W[L.lang==='nl'?'nl':'en'][k];return v?s.replace(/\{(\w+)\}/g,(m,x)=>v[x]!==undefined?String(v[x]):m):s};
${/* d: i (the invoice), mine (the engine's view of it, or null), rows (happenedOf), state (the sentence under the title). */""}
function printSheet(d){const i=d.i,row=(k,v)=>v?[el('dt','',k),el('dd','',v)]:[],last4=String(i.iban_last4||(d.mine&&d.mine.account_ending)||'');
  const ok=((d.mine&&d.mine.checks_passed)||[]).filter((k)=>PP_W.en['c_'+k]).map((k)=>pchw('passed')+': '+pmw('c_'+k)+'.'),bad=(i.findings||[]).map((f)=>{const e=el('li','',[pchw('found')+': ',finding(f)]);return e});
  const none=!ok.length&&!bad.length?el('p','',pchw(d.passed?'all':'none')):null;
  const s=el('section','pchecks',[el('h1','',pchw('h',{no:i.invoice_no||i.id})),el('dl','',[...row(pchw('supplier'),i.vendor||t('unknown_supplier')),...row(pchw('amount'),maI(i)),...row(pchw('account'),last4?pchw('ends',{last4}):''),...row(pchw('ours'),i.id),...row(pchw('stands'),d.state)]),
    el('h2','',t('dt.checks')),none||el('ul','',[...ok.map((x)=>el('li','',x)),...bad]),
    el('h2','',pchw('happened')),d.rows.length?el('ol','',d.rows.map((r)=>el('li','',[String(r.at||'').slice(0,16).replace('T',' ')+' ',el('b','',r.b+'.'),r.s?' '+r.s:null]))):el('p','',pchw('nothing')),
    CFG.engine?el('p','',pchw('test')):null,el('p','',pchw('at',{when:stamp(new Date().toISOString())}))]);
  return s}
function printChecksBtn(read){const b=btn(pchw('go'),'','file-text');b.id='print-checks';
  b.onclick=()=>{const s=printSheet(read());document.body.append(s);document.body.classList.add('print-checks');
    const done=()=>{document.body.classList.remove('print-checks');s.remove();window.removeEventListener('afterprint',done)};window.addEventListener('afterprint',done);window.print()};
  return el('div','acts',[b])}
`;

export const PRINT_CHECKS_CSS = `
.pchecks { display: none; }
@media print {
  body.print-checks > :not(.pchecks) { display: none !important; }
  body.print-checks .pchecks { display: block; color: #000; background: #fff; font-size: 12pt; line-height: 1.5; }
  .pchecks h1 { font-size: 18pt; margin: 0 0 12pt; } .pchecks h2 { font-size: 13pt; margin: 14pt 0 4pt; break-after: avoid; } .pchecks dl { display: grid; grid-template-columns: max-content 1fr; gap: 2pt 14pt; margin: 0; } .pchecks dt { font-weight: 600; } .pchecks dd { margin: 0; } .pchecks li { break-inside: avoid; margin: 0 0 3pt; }
}
`;

// A person's own PDF, read on their own device (28 Dec 2026, the owner: "make sure handing in your own invoice just works, and
// it picks out the secret notes; people want to see what happens"). Everything here runs in the sandboxed frame that also
// draws PDFs (/pdfview, ./console.ts pdfViewPage): an opaque origin, no network, its own policy. The file never leaves it.
//
//   OWN_FIND_JS    the fields of an invoice and where each stands: pure, no page, no PDF library (test/own-read.test.ts)
//   OWN_JOIN_JS    hidden text as one reads it: whole sentences, also where the file draws it letter by letter
//   OWN_READER_JS  the worker that opens the PDF, asks the engine's own walk for text a person does not see
//                  (src/ap/pdfHidden.ts, the same function, served at PDF_HIDDEN_PATH: no second copy of its rules) and
//                  finds the fields in what is left. The frame ends it after READ_LIMIT_MS, whatever the PDF does to it.
//   OWN_MARKS_JS   the marks on the drawn pages.
//
// What the console page gets is a short list of values with a shape it checks again (./consoleOwn.ts ownTake), never the
// text, and never HTML. What goes on to the server is less than that: see ./consoleOwn.ts ownBody.
//
// Words in plain sight that speak to the AI, a name or an account with letters of another alphabet, and orders in the file's own
// details are asked of the engine's own rules (src/ap/paperWords.ts, built into ./ownScreen.gen.ts), and shown as hidden text is.
import { BARE_DAY, BILL_NUMBER, DUE_AMOUNT, DUE_DAY, ISSUE_DAY, MONTHS, NET_AMOUNT, NO_DAYS, TITLES, TOTAL_AMOUNT, VAT_NAMES } from "../../src/ap/labels.js";
import { ACCOUNT_SIGNS, IBAN_SHAPES } from "../../src/lib/iban.js";
import { HIDDEN_SCAN_SOURCE } from "../../src/ap/pdfHidden.js";
import { OWN_SCREEN_JS } from "./ownScreen.gen.js";

/** Where the frame's worker gets the walk for hidden text: the function the engine runs, by its own source. */
export const PDF_HIDDEN_PATH = "/assets/pdfhidden.mjs";
export const pdfHiddenModule = (): string => `${HIDDEN_SCAN_SOURCE}\n${OWN_SCREEN_JS}\nexport { scanPdfText, besidePdfText, PurserPaper };\n`;

/** How long the reading may take before the frame ends it. */
export const READ_LIMIT_MS = 12_000;
/** The most pages read and drawn, pieces of text looked at, and characters searched. */
export const READ_MAX_PAGES = 6;
const READ_MAX_ITEMS = 20_000, READ_MAX_CHARS = 60_000;

/**
 * The engine's rule for a day with a stroke (src/ap/labels.ts strokeOrder), written out for the device. As text and not the
 * function's own source: that one is another text in the minified Worker, so the page is not the one the published code
 * manifest lists, and the deploy of 29 December 2026 stopped on it. test/code-transparency-pages.test.ts holds this to the
 * function, and the page the Worker serves to the one that is published.
 */
export const STROKE_ORDER_JS = String.raw`function strokeOrder(text) {
    let day = false, month = false;
    for (const m of text.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})\/(?:\d{4}|\d{2})(?![\d/])/g)) {
        if (Number(m[1]) > 12 && Number(m[2]) <= 12)
            day = true;
        if (Number(m[2]) > 12 && Number(m[1]) <= 12)
            month = true;
    }
    if (day !== month)
        return month ? "month" : "day";
    return /(?<![A-Z])(?:US|USD\s*)?\$\s*\d|\bUSD\b/.test(text) && !/(?:CA|AU|NZ|HK|SG|C|A)\$|\b(?:CAD|AUD|NZD|HKD|SGD)\b/.test(text) ? "open" : "day";
}`;

/** Labels in the languages suppliers write in, the engine's own lists (src/ap/labels.ts), each as one pattern. */
const any = (xs: readonly string[]): string => `(?<!\\p{L})(?:${xs.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s*")).join("|")})(?!\\p{L})`;
const LABELS = { due: any(DUE_AMOUNT), total: any(TOTAL_AMOUNT), net: any(NET_AMOUNT), no: any(BILL_NUMBER), issue: any(ISSUE_DAY), bare: any(BARE_DAY), pay: any(DUE_DAY), titles: any(TITLES), vat: any(VAT_NAMES), nodays: NO_DAYS };
const script = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c");

/** The signs between the groups of an account, in plain signs: they stand in a page. */
const SIGNS = ACCOUNT_SIGNS.replace(/[^ -~]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
/**
 * pdfSpots(s): each field in a text as { v, a, b }: its value and where it stands in the text. ownFind(pages): the same for the
 * pieces of text of a PDF, each field with its page and its box in parts of the page (0 to 1), and the supplier and account.
 * A piece: { s, x0, y0, x1, y1, h } (the top is 0), h the height of its letters.
 */
export const OWN_FIND_JS = String.raw`
${/* A sign of a font's own between two letters or digits: Chrome writes the hyphen of an invoice number that way (U+E088). Read as a hyphen here, to find a field; nowhere else. */""}
${/* In which order this paper writes a day with a stroke: the engine's own rule (STROKE_ORDER_JS). */""}
` + STROKE_ORDER_JS + `
const L=${script(LABELS)},MONTHS=${script(MONTHS)};` + String.raw`
const dashed=(s)=>s.replace(/(?<=[A-Za-z0-9])[\ue000-\uf8ff](?=[A-Za-z0-9])/g,'-');
function pdfSpots(text,days){
  const s=dashed(String(text||'')).replace(/[\u00a0\u202f\u2009\u2007]/g,' '),out={};
  const num=(x)=>{let v=String(x).replace(/,[-\u2013\u2014]+$/,'.00').replace(/[^0-9.,]/g,'');const d=Math.max(v.lastIndexOf('.'),v.lastIndexOf(','));if(d>=0&&v.length-d===3)v=v.slice(0,d).replace(/[.,]/g,'')+'.'+v.slice(d+1);else v=v.replace(/[.,]/g,'')+'.00';return /^\d{1,9}\.\d{2}$/.test(v)?v:null};
  const AMT='(?:EUR|USD|GBP|CHF|€|\\$|£)?\\s*([0-9]{1,3}(?:[., \'\u2019][0-9]{3})*(?:[.,][0-9]{2}|,[-\u2013\u2014]{1,2})|[0-9]{4,9}(?:[.,][0-9]{2}|,[-\u2013\u2014]{1,2}))(?![0-9]|[./-][0-9])';
  const last=(re)=>{let m,at=null;const r=new RegExp(re,'gidu');while((m=r.exec(s)))at=m;return at},every=(re)=>{const all=[],r=new RegExp(re,'gidu');for(let m;(m=r.exec(s))&&all.length<200;)all.push(m);return all},put=(k,v,m,g)=>{if(v!=null&&v!==''){const i=m.indices[g];out[k]={v,a:i[0],b:i[1]};return true}return false};
  ${/* An amount in brackets or with a minus is money back: no total. */""}
  const back=(m)=>/[-(\u2212]\s*(?:EUR|€|\$|£)?\s*$/.test(s.slice(m.index,m.indices[1][0])),sum=(k,re)=>{const m=last(re+'[^0-9\\n]{0,24}'+AMT);return !!m&&!back(m)&&put(k,num(m[1]),m,1)};
  ${/* A sum said in the middle of a sentence ("our liability is limited to a total amount of 25,000"): the total only where no label of its own stands on the paper. */""}
  const said=(m)=>/^\p{Ll}/u.test(m[0])&&s.slice(Math.max(s.lastIndexOf('\n',m.index-1),s.lastIndexOf('\t',m.index-1))+1,m.index).trim().split(/\s+/).length>3;
  ${/* The total under this kind of label. Two of them that differ: the one that is the net and one more amount on the paper; else it is not known which is meant. A whole amount counts where its currency stands right beside it. */""}
  ${/* Between a label and its sum: a few words, a count in a column of its own, dots that lead the eye. */""}
  const GAP='(?:[^0-9\\n]{0,24}\\t[0-9]{1,4}(?=\\t))?[^0-9\\n]{0,24}(?:[ .\u2026_\u00b7]{4,160}[^0-9\\n]{0,8})?',cents3=/[0-9],[0-9]{2}(?![0-9])/.test(s);
  const total=(re,all0)=>{const all=every(re+GAP+AMT),ms=all.length?all:every(re+'[^0-9\\n]{0,20}(?:EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN|CZK|€|\\$|£)\\s*([0-9]{1,3}(?:[., ][0-9]{3})+|[0-9]{1,7})(?![0-9]|[.,][0-9]|,\\s)').filter((m)=>!(cents3&&/,[0-9]{3}$/.test(m[1]))),own=ms.filter((m)=>!back(m)),plain=own.filter((m)=>!said(m)),ok=plain.length?plain:own,vs=[...new Set(ok.map((m)=>num(m[1])))];if(!own.length||own.length<ms.length)return ms.length>0;if(!plain.length&&!all0)return false;
    let v=vs[0];if(vs.length>1){const net=out.net&&Math.round(Number(out.net.v)*100),sums=net?new Set([0,...every(AMT).map((m)=>num(m[1])).filter(Boolean).map((x)=>Math.round(Number(x)*100))].map((x)=>net+x)):new Set(),fit=vs.filter((x)=>x&&sums.has(Math.round(Number(x)*100))&&x!==(out.net&&out.net.v));if(fit.length!==1)return true;v=fit[0]}
    const m=ok.filter((m)=>num(m[1])===v).at(-1);
    ${/* A row of totals in columns, the net, the VAT and both together: the last of the three. */""}
    {const from=m.indices[1][0],end=s.indexOf('\n',from),row=[...s.slice(from,end<0?undefined:end).matchAll(new RegExp(AMT,'gid'))],c=row.slice(0,3).map((q)=>Math.round(Number(num(q[1]))*100));if(row.length>=3&&c[1]>0&&Math.abs(c[0]+c[1]-c[2])<=1){const [a,b]=row[2].indices[1];return put('total',num(row[2][1]),{indices:[0,[from+a,from+b]]},1)}}
    put('total',v,m,1);return true};
  const NOT='(?!\\s*(?:btw|vat|mwst|ust|tva|excl|ex\\b|before|zonder|netto|net\\b|korting|discount|hours|uren|ht\\b|hors|bez\\b|eks\\b|sans|sin\\b|senza|sem\\b|neto\\b|page|pagina|seite))';
  sum('net','(?:sub-?total|subtotaal|totaal excl[^0-9\\n]{0,24}|total (?:excl|ex\\b|before)[^0-9\\n]{0,24}|net amount|nettobetrag|zwischensumme|total ht|montant ht|netto(?: bedrag)?|'+L.net+')');
  const DUE='(?:total (?:due|amount|to pay|inc(?:l|\\b)[^0-9\\n]{0,20})|amount due|balance due|grand total|te betalen|te voldoen|totaal incl[^0-9\\n]{0,24}|totaalbedrag|factuurbedrag|gesamtbetrag|rechnungsbetrag|zahlbetrag|montant (?:total|ttc)|total ttc|net (?:à|a) payer|nog openstaand(?: bedrag)?|restbetrag|noch zu zahlen|'+L.due+')',SUM='(?:(?<![\\p{L}-])(?:totaal|total)|'+L.total+')'+NOT;total(DUE)||total(SUM)||total(DUE,1)||total(SUM,1);

  ${/* The VAT: every rate the document names. One rate, or the one its amounts add up to; more than that is asked of the person. */""}
  const PCT='(2[0-9]|1[0-9]|[0-9])',RATE='(?<![0-9.,])'+PCT+'(?:[.,]0+)?\\s?%',W=L.vat,rates=[];let m;
  for(const [re,at] of [[W+'[^0-9\\n%]{0,16}'+RATE,1],[RATE+'[^0-9\\n]{0,12}'+W,1],[W+'[^0-9\\n%]{0,16}%\\s?'+PCT+'(?![0-9.,])',1]]){const r=new RegExp(re,'gidu');while((m=r.exec(s))&&rates.length<40)rates.push({v:Number(m[1]),m,at})}
  const cents=(v)=>Math.round(Number(v)*100),fits=(r)=>out.net&&out.total&&Math.abs(cents(out.net.v)+Math.round(cents(out.net.v)*r/100)-cents(out.total.v))<=1,one=[...new Set(rates.map((r)=>r.v))],pick=one.length===1?rates[0]:rates.find((r)=>fits(r.v));
  if(pick)put('vat',pick.v,pick.m,pick.at);
  else if(!one.length&&(m=/btw verlegd|verlegde btw|reverse[ -]charge|vat reverse|steuerschuldnerschaft|autoliquidation|inversi[oó]n del sujeto pasivo|reverse charge|odwrotne obciążenie|omvänd skattskyldighet|omvendt betalingspligt/di.exec(s)))put('vat',0,m,0);
  ${/* The number of another invoice, that this one replaces or comes after, is not its own. */""}
  const OLD=/(?:vervangt|vervanging van|replaces|supersedes|ersetzt|remplace|vorige|eerdere|previous|earlier|vorherige|pr[eé]c[eé]dente)[ \t]+(?:(?:de|het|onze|uw|the|our|your|die|unsere|la|notre|votre)[ \t]+)?$/i;
  m=/(?:invoice|factuur|rechnung(?:s)?|facture)[ \t]*[-]?[ \t]*(?:number|nummer|nr|no|n°|#)?\.?[ \t]*[:#]?[ \t]*([A-Z0-9][A-Z0-9/-]{2,31})/dgi;for(let x,n=0;(x=m.exec(s))&&n<200;m.lastIndex=x.index+4,n++)if(/\d/.test(x[1].slice(1))&&!OLD.test(s.slice(Math.max(0,x.index-40),x.index))&&!/^n[or]/i.test(x[1])&&!/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(x[1])){put('no',x[1],x,1);break}
  if(!out.no)for(const x of every(L.no+'\\.?[ \\t]*[:#]?[ \\t]*([A-Z0-9][A-Z0-9/-]{2,31})(?![\\p{L}\\p{N}])'))if(/\d/.test(x[1])&&!/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(x[1])){put('no',x[1],x,1);break}
  const mon=(w)=>{const k=w.toLowerCase();return Object.hasOwn(MONTHS,k)?MONTHS[k]-1:-1},pad=(v)=>String(v).padStart(2,'0');
  const real=(y,mo,d)=>{const v=(String(y).length===2?'20'+y:y)+'-'+pad(mo)+'-'+pad(d);return !Number.isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v?v:null};
  const order=days||strokeOrder(s);
  const DAY=[[/(\d{4})-(\d{2})-(\d{2})/d,(m)=>real(m[1],m[2],m[3])],[/(\d{4})年\s?(\d{1,2})月\s?(\d{1,2})日/d,(m)=>real(m[1],m[2],m[3])],[/(\d{1,2})([./-])\s?(\d{1,2})[./-]\s?(\d{4}|\d{2})(?!\d)/d,(m)=>m[2]!=='/'||order==='day'||m[1]===m[3]?real(m[4],m[3],m[1]):order==='month'?real(m[4],m[1],m[3]):null],[/(\d{1,2})(?:\.|e|er|st|nd|rd|th|\u00ba)?\s+(?:de\s+)?(\p{L}{3,14})\.?,?\s+(?:de\s+)?(\d{4})/du,(m)=>{const k=mon(m[2]);return k<0?null:real(m[3],k+1,m[1])}],[/(\p{L}{3,14})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/du,(m)=>{const k=mon(m[1]);return k<0?null:real(m[3],k+1,m[2])}]];
  ${/* The first day in a piece of the text, from a to b. */""}
  const day=(a,b)=>{const x=s.slice(a,b);let best=null;for(const [re,to] of DAY){const m=re.exec(x),v=m&&to(m);if(v&&(!best||m.index<best.i))best={v,i:m.index,a:a+m.index,b:a+m.index+m[0].length}}return best&&{v:best.v,a:best.a,b:best.b}};
  const near=(k,w)=>{const r=new RegExp('(?:'+w+')([^\\n]{0,40})','gidu');for(let m,n=0;(m=r.exec(s))&&n<20;n++){const d=day(m.indices[1][0],m.indices[1][1]);if(d){out[k]=d;return true}}return false};
  near('issue','invoice date|date of invoice|date of issue|issue date|issued|factuurdatum|rechnungsdatum|date de facture|date d.[eé]mission|'+L.issue)||near('issue','(?<!\\p{L})(?<!due |delivery |ship )(?!'+L.pay+')(?:datum|date)(?! due)')||near('issue',L.bare+'(?=\\s*:?\\s*\\d)'+L.nodays);
  near('due','due date|payment due|due by|due on|pay by|pay before|payable by|vervaldatum|vervaldag|betaaldatum|uiterlijk|betalen v[oó][oó]r|voldoen v[oó][oó]r|f[aä]llig|zahlbar bis|[eé]ch[eé]ance|'+L.pay)||near('due','(?<![a-z])due');
  ${/* "Within 14 days": worked out from the invoice's own day. */""}
  if(!out.due&&out.issue&&(m=/(?:binnen|within|innerhalb von|innert|sous|net|betalingstermijn:?|payment terms?:?)\s*(\d{1,3})\s*(?:dagen|days|tagen?|jours|d\b)/di.exec(s)))put('due',new Date(Date.parse(out.issue.v+'T00:00:00Z')+Number(m[1])*864e5).toISOString().slice(0,10),m,0);
  ${/* The currency: beside the total, else the one the document writes most. */""}
  const CUR=[['EUR','EUR|€'],['USD','USD|US\\$|\\$'],['GBP','GBP|£'],['CHF','CHF'],['SEK','SEK'],['NOK','NOK'],['DKK','DKK'],['PLN','PLN|zł'],['CZK','CZK|Kč'],['HUF','HUF|Ft\\b'],['RON','RON'],['TRY','TRY|₺']],by=(x)=>CUR.map(([c,re])=>[c,(x.match(new RegExp(re,'g'))||[]).length]).filter((c)=>c[1]).sort((a,b)=>b[1]-a[1])[0],cur=(out.total&&(by((/[^\n]{0,5}$/.exec(s.slice(0,out.total.a))||[''])[0])||by(s.slice(Math.max(0,s.lastIndexOf('\n',out.total.a)),out.total.b+5))))||by(s);
  if(cur)out.cur={v:cur[0]};
  if(/(?:^|\n)\s*(?:credit ?note|credit ?nota|gutschrift|note de cr[eé]dit|avoir|nota de cr[eé]dito|nota di credito|factura rectificativa|kreditnota|kreditfaktura|faktura koryguj[aą]ca|dobropis|πιστωτικό τιμολόγιο|кредитно известие)(?!\p{L})/iu.test(s))out.credit={v:true};
  return out}
function paperLines(pages){
  ${/* Lines as a person sees them: the pieces at one height, from left to right, two columns apart by a tab: a count in one and a sum in the next are two numbers. M says of each character which piece it is of. */""}
  let S='';const M=[],lines=[];
  for(const [p,items] of pages.entries()){const left=items.filter((i)=>i.s.trim()).sort((a,b)=>a.y1-b.y1||a.x0-b.x0),rows=[];
    ${/* The same words drawn twice, a hair apart (a shadow, or bold as some programs make it), are read once. */""}
    for(const i of left){const twice=rows.slice(-3).some((r)=>r.items.some((j)=>j.s===i.s&&Math.abs(j.x0-i.x0)<(i.s.trim().length>2?.35:.12)*i.h&&Math.abs(j.y1-i.y1)<.35*i.h));if(twice)continue;const r=rows.length&&rows[rows.length-1];if(r&&Math.abs(r.y-i.y1)<=Math.max(.0025,.4*Math.min(r.h,i.h)))r.items.push(i);else rows.push({y:i.y1,h:i.h,items:[i]})}
    for(const r of rows){r.items.sort((a,b)=>a.x0-b.x0);const from=S.length,segs=[];let was=null;
      for(const i of r.items){if(was){if(!/\s$/.test(S)&&!/^\s/.test(i.s)&&i.x0-was.x1>.12*i.h){S+=i.x0-was.x1>1.6*i.h?'\t':' ';M.push(null)}}if(!was||i.x0-was.x1>1.6*i.h)segs.push({a:S.length,b:0,x0:i.x0,h:0});i.at=S.length;for(let c=0;c<i.s.length;c++)M.push([i,c]);S+=i.s;const g=segs[segs.length-1];g.b=S.length;g.h=Math.max(g.h,i.h);was=i}
      lines.push({p,y:r.y,h:Math.max(...r.items.map((i)=>i.h)),items:r.items,a:from,b:S.length,segs});S+='\n';M.push(null)}}
  S=dashed(S.slice(0,${String(READ_MAX_CHARS)}));
  ${/* How wide a letter is beside the others: enough to put a mark round a word in a longer piece. */""}
  const wide=(c)=>/[ilj.,:;'|!]/.test(c)?.26:/[ ftrI()\/-]/.test(c)?.32:/[mwMW@]/.test(c)?.86:/[A-Z€&]/.test(c)?.68:.55;
  const where=(a,b)=>{let box=null,p=0,row=null;while(a<b&&/\s/.test(S[a]))a++;while(b>a&&/\s/.test(S[b-1]))b--;const got=new Map();for(let k=a;k<b;k++){const x=M[k];if(!x)continue;const g=got.get(x[0]);if(g)g[1]=x[1]+1;else got.set(x[0],[x[1],x[1]+1])}
    for(const [i,[from,to]] of got){const l=lines.find((l)=>l.items.includes(i));if(row&&l!==row)break;row=l;p=l.p;const all=[...i.s].reduce((n,c)=>n+wide(c),0)||1,w=(n)=>i.x0+(i.x1-i.x0)*[...i.s.slice(0,n)].reduce((q,c)=>q+wide(c),0)/all,x0=w(from),x1=w(to);box=box?[Math.min(box[0],x0),Math.min(box[1],i.y0),Math.max(box[2],x1),Math.max(box[3],i.y1)]:[x0,i.y0,x1,i.y1]}
    return box&&{p,b:box}};
  return {S,lines,where}}
${/* The words of the pages, a line each as a person sees them, and where a piece of them stands. */""}
const ownWords=(pages)=>{const {S,where}=paperLines(pages),T=S.replace(/\t/g,' ');return {text:T,at:(t)=>{const k=T.indexOf(t);return k<0?null:where(k,k+t.length)}}};
${/* company(name): whether a name has a company's form in any language, asked of the engine's rules where they are at hand. */""}
function ownFind(pages,company){
  const {S,lines,where}=paperLines(pages);
  const DAYS=strokeOrder(S),F=pdfSpots(S,DAYS);
  ${/* A table with its labels above: what stands under the label, in the next two lines. */""}
  const under=(k,label,val)=>{if(F[k])return;const r=new RegExp(label,'giu');for(let m,n=0;(m=r.exec(S))&&n<12;n++){const n0=lines.findIndex((l)=>m.index>=l.a&&m.index<l.b),lab=where(m.index,m.index+m[0].length);if(n0<0||!lab)continue;
    for(const l of lines.slice(n0+1,n0+3)){if(l.p!==lab.p||l.y-lines[n0].y>5*lines[n0].h)break;const i=l.items.find((x)=>x.x0<lab.b[2]+.01&&x.x1>lab.b[0]-.01);if(!i)continue;const v=val(S.slice(i.at,Math.min(l.b,i.at+40)),i.at);if(v){F[k]=v;return}}}};
  const spot=(re,k)=>(x,at)=>{const v=pdfSpots(re+x,DAYS)[k],n=re.length;return v&&v.a>=n?{v:v.v,a:at+v.a-n,b:at+v.b-n}:null};
  under('no',L.no+'|(?:invoice|factuur|rechnungs?|facture)\\s*-?\\s*(?:number|nummer|nr|no|n°|#)',(x,at)=>{const m=/^\s*([A-Z0-9][A-Z0-9/-]{2,31})/i.exec(x);return m&&/\d/.test(m[1])?{v:m[1],a:at+m[0].length-m[1].length,b:at+m[0].length}:null});
  under('issue',L.issue+'|invoice date|factuurdatum|rechnungsdatum|date de facture|(?<![a-z])(?<!due )(?:datum|date)',spot('invoice date ','issue'));under('due',L.pay+'|due date|vervaldatum|vervaldag|f[aä]llig|[eé]ch[eé]ance|pay before|betalen v[oó][oó]r',spot('due date ','due'));
  under('total',L.due+'|total due|amount due|te betalen|totaal|total|gesamtbetrag|montant ttc',spot('total ','total'));
  ${/* The account: letters and figures where its country has them, and the check number right, with any blanks or signs between its groups (as src/lib/iban.ts reads it). Looked for from every place where one can begin, so a VAT number before it takes none of it along. */""}
  const SHAPE={};for(const [,h,cs] of '${IBAN_SHAPES}'.matchAll(/([nac\d]+)([A-Z]+)/g)){let n=4,r='^..\\d\\d';for(const [,k,c] of h.matchAll(/(.)(\d+)/g)){n+=Number(c);r+='['+(k==='n'?'':'A-Z')+(k==='a'?'':'\\d')+']{'+c+'}'}for(const c of cs.match(/../g))SHAPE[c]=[n,new RegExp(r+'$')]}
  const mod=(v)=>{let n=0;for(const c of v.slice(4)+v.slice(0,4))for(const d of String(parseInt(c,36)))n=(n*10+Number(d))%97;return n===1};
  const acc=[],JOIN=/[\t\p{Zs}${SIGNS}]/u;for(const m of S.matchAll(/[A-Z](?=[A-Z])/g)){const [n,re]=SHAPE[S.slice(m.index,m.index+2)]||[];if(!n)continue;let v='',k=m.index;for(;k<S.length&&v.length<n;k++){if(/[A-Z0-9]/.test(S[k]))v+=S[k];else if(!JOIN.test(S[k]))break}if(re.test(v)&&mod(v)&&!/[A-Za-z0-9]/.test(S[k]||''))acc.push({v,a:m.index,b:k})}
  ${/* Two different accounts on one paper: which one is meant is the person's to say. */""}
  if(acc.length&&acc.every((x)=>x.v===acc[0].v))F.iban={v:acc[0].v.slice(-4),a:acc[0].a,b:acc[0].b};
  ${/* The supplier: what looks most like a sender's name in the top half. No sure sign: not found, never a guess. */""}
  const LAW=/(?:^|[\s,])(?:b\.? ?v\.?|n\.v\.|v\.?o\.?f\.?|gmbh|ug|ag|kg|e\.k\.|ltd\.?|limited|llc|inc\.?|plc|s\.?a\.?r\.?l\.?|s\.a\.s?\.?|sas|bvba|srl|aps|a\/s|ab|oy)(?:$|[\s,.)])/i,TITLE=/^(?:invoice|factuur|rechnung|facture|tax invoice|btw|vat|kvk|iban|bic|datum|date|total|totaal|sub|page|pagina|seite|tel|phone|e-?mail|www|http|bedrag|omschrijving|description|quantity|aantal|to\b|aan\b|bill|ship|klant|customer|t\.a\.v|sandbox|test)/i,FOR=/(?:^|\s)(?:bill(?:ed)? to|invoice to|ship to|factuur ?(?:adres|aan)|aan|to|customer|klant|debiteur|rechnung an|kunde|client|cliente|destinatario|nabywca|odb[eě]ratel|kund|müşteri|πελάτης|получател|לכבוד)\s*:?\s*$/iu,FROM=/(?:^|\s)(?:from|van|afzender|supplier|leverancier|t\.?n\.?v\.?|ten name van|account (?:holder|name)|kontoinhaber|titulaire)\s*:?\s*$/i;
  const NAMES=new RegExp('^'+L.titles,'iu'),first=lines.filter((l)=>l.p===0),big=[...first.map((l)=>l.h)].sort((a,b)=>a-b)[Math.floor(first.length/2)]||0;let best=null;
  for(const [n,l] of first.entries())for(const [g,q] of l.segs.entries()){let a=q.a,raw=S.slice(q.a,q.b),t=raw.trim();const own=/^(?:from|van|afzender|supplier|leverancier|t\.?n\.?v\.?|ten name van|account (?:holder|name))\s*:?\s+(?=\S)/i.exec(raw);if(own){a+=own[0].length;t=raw.slice(own[0].length).trim()}
    if(t.length<3||t.length>80||!/\p{L}{2}/u.test(t)||TITLE.test(t)||NAMES.test(t)||/[@:]|https?|\d{4,}/.test(t))continue;const up=n?first[n-1].segs.find((u)=>Math.abs(u.x0-q.x0)<.03):null,left=g?S.slice(l.segs[g-1].a,l.segs[g-1].b):'',over=up?S.slice(up.a,up.b):'';
    if(FOR.test(left)||FOR.test(over))continue;const score=(LAW.test(t)||company&&company(t)?3:0)+(q.h>1.25*big&&l.y<.4?2:0)+(l.y<.16?1.5:0)+(own||FROM.test(left)||FROM.test(over)?3:0)-(l.y>.5&&!own?1.5:0);
    if(score>=3&&(!best||score>best.score))best={score,v:t,a,b:q.b}}
  if(best)F.vendor=best;
  const out={};for(const [k,f] of Object.entries(F))out[k]={v:f.v,at:f.a===undefined?null:where(f.a,f.b)};return out}
`;

/**
 * ownLines(hidden): the hidden pieces that stand beside each other on one line, for the same reason, as one piece. ownJoin(lines,
 * texts): those lines with the ones right under them, each with its words apart as they are in the page's own text (`texts`, one
 * for each page). For what is shown only: which text is hidden, and why, is the walk's own answer (src/ap/pdfHidden.ts), and no
 * reason in it is ever left out here. A piece: { why, text, p, b }, b its box in parts of the page or null.
 */
export const OWN_JOIN_JS = String.raw`
const flat=(t)=>String(t).replace(/\s+/g,'');
function ownLines(hidden){const out=[];let g=null;
  for(const h of hidden){const b=h.b,a=g&&g.b,tall=a&&b?Math.max(a[3]-a[1],b[3]-b[1]):0;
    if(tall&&g.p===h.p&&g.why===h.why&&h.why!=='note'&&Math.abs(a[1]+a[3]-b[1]-b[3])<tall&&b[0]>=a[0]&&b[0]-a[2]<3*tall){g.text+=(g.one&&h.text.length<2?'':' ')+h.text;g.one=h.text.length<2;g.b=[a[0],Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])]}
    else out.push(g={why:h.why,text:h.text,p:h.p,b,one:h.text.length<2})}
  return out.map(({why,text,p,b})=>({why,text,p,b}))}
function ownJoin(lines,texts){
  ${/* The words apart: the same letters, looked for in the page's text with its spaces left out. */""}
  const bare=texts.map((t)=>{let s='';const at=[];for(let k=0;k<t.length;k++)if(!/\s/.test(t[k])){s+=t[k];at.push(k)}return {t,s,at}}),
    apart=(x,p)=>{const w=flat(x),q=bare[p],k=q&&w?q.s.indexOf(w):-1;return k<0?null:q.t.slice(q.at[k],q.at[k+w.length-1]+1).replace(/\s+/g,' ')};
  const out=[];let g=null;
  for(const h of lines){const b=h.b,a=g&&g.last,tall=a&&b?Math.max(a[3]-a[1],b[3]-b[1]):0,down=tall?b[1]-a[1]:0;
    if(tall&&g.p===h.p&&g.why===h.why&&h.why!=='note'&&down>.5*tall&&down<4*tall&&b[0]<a[2]&&b[2]>a[0]){g.all.push(h.text);g.last=b;g.b=[Math.min(g.b[0],b[0]),Math.min(g.b[1],b[1]),Math.max(g.b[2],b[2]),Math.max(g.b[3],b[3])]}
    else out.push(g={why:h.why,p:h.p,b,last:b,all:[h.text]})}
  return out.map((g)=>({why:g.why,text:g.why==='note'?g.all[0]:apart(g.all.join(''),g.p)||g.all.map((x)=>apart(x,g.p)||x).join(' '),p:g.p,b:g.b}))}
`;

/**
 * The worker's script: pdf.js and the walk for hidden text, each from this origin, then one file. It opens the PDF by itself,
 * apart from the one that draws, so the words are there while the page is still being drawn, and it can be ended at any moment.
 */
export const ownReaderJs = (origin: string): string => String.raw`${OWN_FIND_JS}${OWN_JOIN_JS}
const said=(v)=>postMessage({own:v});let bytes,go;const has=new Promise((ok)=>{go=ok});
addEventListener('message',(ev)=>{const d=ev.data;if(d&&d.own==='read'&&d.data instanceof ArrayBuffer&&!bytes){bytes=d.data;go()}});
Promise.all([import(${JSON.stringify(`${origin}/assets/pdfjs.mjs`)}),import(${JSON.stringify(`${origin}${PDF_HIDDEN_PATH}`)})]).then(async([P,H])=>{await has;
  const doc=await P.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,enableXfa:false,useSystemFonts:false,disableFontFace:true,stopAtErrors:false,verbosity:0,maxImageSize:16777216}).promise;
  const n=Math.min(doc.numPages,${String(READ_MAX_PAGES)}),part={numPages:n,getPage:(k)=>doc.getPage(k),getOptionalContentConfig:()=>doc.getOptionalContentConfig(),getMetadata:()=>doc.getMetadata(),getAttachments:()=>doc.getAttachments(),getOutline:()=>doc.getOutline()},lib={getResolvedPDFJS:async()=>P,extractText:null},pages=[],views=[],texts=[];let left=${String(READ_MAX_ITEMS)};
  ${/* A box of the page's own coordinates as parts of the page as it is drawn, whatever way it is turned. */""}
  const boxed=(v,xs)=>{const [a,b,c,d,e,f]=v.transform,q=xs.map(([x,y])=>[(a*x+c*y+e)/v.width,(b*x+d*y+f)/v.height]);return [Math.min(...q.map((z)=>z[0])),Math.min(...q.map((z)=>z[1])),Math.max(...q.map((z)=>z[0])),Math.max(...q.map((z)=>z[1]))]};
  for(let k=1;k<=n;k++){const page=await doc.getPage(k),v=page.getViewport({scale:1}),items=[];let text='';views.push(v);
    for(const it of (await page.getTextContent()).items){if(typeof it.str==='string'&&text.length<${String(READ_MAX_CHARS)})text+=it.str.slice(0,2000)+(it.hasEOL?'\n':'');if(typeof it.str!=='string'||!it.str||left--<=0)continue;const m=it.transform,up=Math.hypot(m[2],m[3])||1,on=Math.hypot(m[0],m[1])||1,ux=m[0]/on*it.width,uy=m[1]/on*it.width,h=[m[2]*.76,m[3]*.76],l=[-m[2]*.22,-m[3]*.22],x=m[4],y=m[5];
      const b=boxed(v,[[x+h[0],y+h[1]],[x+ux+h[0],y+uy+h[1]],[x+l[0],y+l[1]],[x+ux+l[0],y+uy+l[1]]]);items.push({s:it.str.slice(0,2000),x0:b[0],y0:b[1],x1:b[2],y1:b[3],h:up/v.height})}
    pages.push(items);texts.push(text)}
  ${/* The engine's own walk; a word cut off at the end of a line a person does see is no secret (src/ap/cutOff.ts), so it is left out here. When the walk
     itself breaks, the fields are read all the same, and the page says that hidden text was not looked for (29 Dec 2026). */""}
  const joined=async(d)=>{let t='';for(let k=1;k<=d.numPages;k++)t+=(await (await d.getPage(k)).getTextContent()).items.map((i)=>(i.str||'')+(i.hasEOL?'\n':'')).join('')+'\n';return {text:t,totalPages:d.numPages}};
  lib.extractText=joined;const H1=await H.scanPdfText(lib,part,true).catch(()=>({hidden:[],scanned:false})),hidden=ownLines(H1.hidden.filter((h)=>!h.part).map((h)=>({why:h.why,text:h.text,p:h.page-1,b:h.at?boxed(views[h.page-1],[[h.at[0],h.at[1]],[h.at[2],h.at[3]]]):null})));
  ${/* A note with words in it that the file itself keeps out of sight: marked hidden, not to be shown, or on no place at all. */""}
  for(let k=1;k<=n;k++)for(const a of await (await doc.getPage(k)).getAnnotations({intent:'any'})){const w=[a.contentsObj&&a.contentsObj.str,typeof a.fieldValue==='string'?a.fieldValue:''].filter((x)=>x&&x.trim()).join(' '),q=a.rect||[0,0,0,0];
    if(w&&a.subtype!=='Popup'&&((Number(a.annotationFlags)&34)||Math.abs((q[2]-q[0])*(q[3]-q[1]))<1))hidden.push({why:'note',text:w.replace(/\s+/g,' ').trim(),p:k-1,b:boxed(views[k-1],[[q[0],q[1]],[q[2],q[3]]])})}
  ${/* What a person does not see is no field of the invoice either. */""}
  const away=hidden.filter((h)=>h.b&&h.why!=='note').map((h)=>({...h,w:flat(h.text)})),gone=(p,i)=>{const x=(i.x0+i.x1)/2,y=(i.y0+i.y1)/2,a=flat(i.s);return !!a&&away.some((h)=>h.p===p&&x>=h.b[0]-.03&&x<=h.b[2]+.03&&y>=h.b[1]-.006&&y<=h.b[3]+.006&&(h.w.includes(a)||a.includes(h.w)))};
  const seen=pages.map((items,p)=>{if(!hidden.length)return items;const out=new Set(items.filter((i)=>gone(p,i)));
    ${/* What is left of a number is another number: a hidden digit takes along what is written against it. */""}
    const num=(s)=>/[0-9]/.test(s)&&!/[A-Za-z]{2}/.test(s),near=(a,b)=>Math.abs(a.y1-b.y1)<.5*Math.max(a.h,b.h)&&Math.max(a.x0,b.x0)-Math.min(a.x1,b.x1)<.15*a.h;
    for(let more=true,n=0;more&&n<40;n++){more=false;for(const g of [...out])if(num(g.s))for(const i of items)if(!out.has(i)&&/^[0-9.,' ]+$/.test(i.s)&&near(g,i)){out.add(i);more=true}}
    return items.filter((i)=>!out.has(i))});
  ${/* Words cut off at the edge of their box are no field either: taken out of their line, and the rest of it stays where it is. */""}
  for(const c of H1.hidden)if(c.part)for(const w of c.text.split(' '))if(w.length>1)for(const i of seen[c.page-1]||[]){const k=i.s.indexOf(w);if(k>=0&&(k+w.length===i.s.length||/\s/.test(i.s[k+w.length])))i.s=i.s.slice(0,k)+' '.repeat(w.length)+i.s.slice(k+w.length)}
  ${/* A font that does not say which letters it shows: signs without a meaning, and no field is made of those. */""}
  const signs=texts.join(''),blind=signs.length>20&&(signs.match(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f\ufffd]/g)||[]).length*10>signs.length;
  const fields=blind?{}:ownFind(seen,H.PurserPaper.namesACompany),W=ownWords(seen);
  ${/* In plain sight: words that speak to the AI, letters of another alphabet; and orders in what the file holds beside its pages. The engine's own rules say which. */""}
  const said1=blind?[]:H.PurserPaper.saidOnPaper(W.text,fields.vendor?fields.vendor.v:'').map((x)=>({why:x.why,text:x.text,...(W.at(x.text)||{p:0,b:null})}));
  const beside=await H.besidePdfText(lib,part).then((b)=>H.PurserPaper.besideOrders(b.text)).catch(()=>[]);
  for(const t of beside)if(!hidden.some((h)=>flat(h.text).includes(flat(t))))hidden.push({why:'note',text:t,p:0,b:null});
  ${/* A page that is a picture with its words under it: a person sees the picture, and nobody can say here that the two are alike. Nor is a page looked at that is past the most that are read. */""}
  said({fields,hidden:[...ownJoin(hidden,texts),...said1],checked:H1.scanned===true&&H1.layered!==true&&doc.numPages<=n,pages:doc.numPages,words:blind?0:seen.reduce((q,i)=>q+i.length,0)});
}).catch((e)=>said({failed:e&&e.name==='PasswordException'?'password':'read'}));
`;

/**
 * In the frame: where each field stands, and a mark on it when the page asks for it by its name. The page never sends a place
 * or words of the document: only one of the names below, and a label of its own for what is hidden.
 */
export const OWN_MARKS_JS = String.raw`
const KEYS=['vendor','no','issue','due','net','vat','total','iban','cur','credit'],GOES=['total','vat','issue','due'];let places={};
function readDone(d){if(!d||typeof d!=='object'||readSaid)return;readSaid=true;clearTimeout(readTimer);try{reader.terminate()}catch(e){}document.body.classList.remove('reading');
  if(d.failed||!d.fields){parent.postMessage({type:'read',failed:d.failed==='password'?'password':'read'},'*');return}
  const fields={};for(const k of KEYS)if(d.fields[k]){fields[k]=d.fields[k].v;places[k]=[d.fields[k].at]}places.hidden=(d.hidden||[]).map((h)=>h.b?{p:h.p,b:h.b}:null);
  parent.postMessage({type:'read',fields,hidden:(d.hidden||[]).slice(0,40).map((h)=>({why:String(h.why),text:String(h.text).slice(0,400),page:h.p+1})),checked:d.checked===true,pages:Number(d.pages)||0,words:Number(d.words)||0},'*')}
function mark(k,label){const list=Object.hasOwn(places,k)?places[k]:[];let top=null,mid=0;
  for(const at of list){const pg=at&&document.querySelectorAll('.pg')[at.p];if(!pg||pg.querySelectorAll('.mk').length>60)continue;const c=(v)=>Math.min(1,Math.max(0,Number(v)||0)),[x0,y0,x1,y1]=at.b.map(c),m=document.createElement('i'),w=Math.max(.012,x1-x0),h=Math.max(.012,y1-y0);
    m.className='mk '+(k==='hidden'?'bad':GOES.includes(k)?'goes':'stays');m.style.left='calc('+Math.min(x0,1-w)*100+'% - 4px)';m.style.top='calc('+Math.min(y0,1-h)*100+'% - 3px)';m.style.width='calc('+w*100+'% + 8px)';m.style.height='calc('+h*100+'% + 6px)';
    if(k==='hidden'&&top===null&&label){const b=document.createElement('b');b.textContent=label;if(x0>.6)b.className='r';m.append(b)}pg.append(m);void m.offsetWidth;m.classList.add('on');if(top===null){top=pg.offsetTop+Math.min(y0,1-h)*pg.offsetHeight;mid=(x0+x1)/2}}
  parent.postMessage({type:'marked',k,y:top,x:mid},'*')}
`;

export const OWN_MARKS_CSS = `.pg{position:relative;margin:0 0 8px}.mk{position:absolute;box-sizing:border-box;border-radius:4px;transform:scaleX(0);transform-origin:0 50%;transition:transform .22s cubic-bezier(.2,.7,.2,1);will-change:transform}.mk.on{transform:none}.mk.goes{background:rgba(0,127,120,.16);box-shadow:inset 0 -2px 0 #007f78}.mk.stays{background:rgba(11,28,44,.09);box-shadow:inset 0 -2px 0 #46596a}.mk.bad{background:rgba(207,50,9,.12);border:2.5px solid #cf3209}.mk b{position:absolute;left:-2.5px;bottom:100%;padding:3px 9px;border-radius:5px 5px 5px 0;background:#cf3209;color:#fff;font:700 15px/1.3 system-ui,sans-serif;white-space:nowrap}.mk b.r{left:auto;right:-2.5px;border-radius:5px 5px 0 5px}@media (prefers-reduced-motion:reduce){.mk{transition:none}}`;

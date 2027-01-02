// Purser's functions in Excel, as Excel loads them: the list that Excel reads (cellsMetadata) and their script (cellsJs), which runs beside the
// pane in one runtime that lives as long as the workbook (integrations/teams/office.json; Microsoft: "shared runtime"). The figures come from
// ./officeCells.ts. What a cell may be is decided here:
//
//   one question a minute    for the whole workbook, however many cells: each cell listens to the same answer. A cell that wants a period
//                            nobody asked for yet makes one more.
//   a number that is one     =SUM adds it, and a card behind it says what is in it, what is left out and where it comes from.
//   never an old figure      as if it were today's: without an answer for two and a half minutes the cell shows #N/A, and a word why. Excel
//                            shows such a word for #N/A and #VALUE! alone, so those two are all there is.
//   no half sum              something that cannot be counted makes no smaller sum but #N/A.
//
//   https://learn.microsoft.com/en-us/office/dev/add-ins/excel/custom-functions-json (24 July 2026)
//   https://learn.microsoft.com/en-us/office/dev/add-ins/excel/custom-functions-errors (5 June 2026)
//   https://learn.microsoft.com/en-us/office/dev/add-ins/excel/excel-data-types-add-properties-to-basic-cell-values (17 June 2026)
// The last shows the card on a value the page sets, and custom-functions-data-types-concepts (5 August 2026) a function that gives such a value
// without one. That a function may give both together is shown on neither: with `purser.plain` on this device the cells are bare numbers.
import { js } from "./teamsTab.js";

interface Fn { id: string; about: string; matrix?: true; params: [name: string, about: string][] }
const CUR: [string, string] = ["currency", 'Like "EUR". Left out: the one your invoices are in'];
export const FUNCTIONS: readonly Fn[] = [
  { id: "DUE", about: "What you still have to pay: waiting for a signature, ready, or signed and not paid yet", params: [CUR, ["until", "Up to and with this day. Left out: all of it"]] },
  { id: "STOPPED", about: "What Purser stopped before payment, together", params: [CUR] },
  { id: "PAID", about: "What was paid in a month, a quarter or a year", params: [["period", 'Like "2026-12", "2026Q4" or 2026. Left out: this month'], CUR] },
  { id: "VAT", about: "VAT in a quarter or a year, from the books. An overview, not a return", params: [["period", 'Like "2026Q4" or 2026. Left out: this quarter'], ["what", '"input" on what you bought (left out), "owed", or "balance"']] },
  { id: "INVOICE", about: "One thing about one invoice", params: [["id", 'As Purser names it, like "AP-0012"'], ["what", '"amount" (left out), "due", "supplier", "number", "state" or "currency"']] },
  { id: "OPEN", about: "Every open invoice, as a list", matrix: true, params: [CUR] },
  { id: "ASOF", about: "When Purser last answered this workbook", params: [] },
];
/** The list Excel reads. Every function streams: Excel keeps it, and it sets the cell again when something changed. */
export const cellsMetadata = (origin: string): object => ({
  allowCustomDataForDataTypeAny: true,
  functions: FUNCTIONS.map((f) => ({ id: f.id, name: f.id, description: f.about, helpUrl: `${origin}/`, parameters: f.params.map(([name, description]) => ({ name, description, type: "any", dimensionality: "scalar", optional: true })), result: { type: "any", dimensionality: f.matrix ? "matrix" : "scalar" }, options: { stream: true } })),
});

const WORDS = {
  en: {
    wait: "Purser did not answer yet.", old: "Purser has not answered since {t}. This cell shows no old figure.", token: "Open Purser in this workbook once: it does not know who you are yet.", tie: "Tie this Microsoft account in Purser once, under Connections.", role: "Only an owner or the CFO sees this.", away: "Purser cannot be reached.",
    whole: "There is more open than can be added up here. Purser has it all.", amount: "One of these has no amount that can be read. Look in Purser.", none: "Purser has no invoice {id}.", nothing: "Purser does not know that of this invoice.",
    which: "There is more than one currency: say which, like {c}.", cur: "A currency is three letters, like EUR.", day: 'A day is a date, or text like "2026-12-31".', period: 'A period is "2026-12", "2026Q4" or 2026.', quarter: 'VAT goes by quarter: "2026Q4" or 2026.', many: "Two years of months, and no more.", vat: 'Say "input", "owed" or "balance".', field: 'Say "amount", "due", "supplier", "number", "state" or "currency".', id: 'An invoice is like "AP-0012".',
    c_n: "Invoices", c_big: "Largest", c_way: "Of this, signed and on its way", c_not: "Not in it", c_from: "Comes from", c_since: "So since", c_own: "Of these, by your own bank", n_else: "what you closed as paid another way", c_made: "Of these, practice", c_sup: "Supplier", c_no: "Number", c_state: "State", c_why: "Why", c_due: "Due", c_page: "In Purser",
    n_stop1: "one stopped", n_stop: "{n} stopped", n_maybe1: "one that may have been paid", n_maybe: "{n} that may have been paid", n_back1: "one that your bank sent back", n_back: "{n} that your bank sent back", n_cred1: "one credit note", n_cred: "{n} credit notes", n_cur1: "one in another currency", n_cur: "{n} in other currencies", n_day1: "one without a due date", n_day: "{n} without a due date",
    f_list: "What waits in Purser", f_paid: "Purser's monthly report, by the day it was paid", f_vat: "The books in Purser. An overview, not a return",
    v_owed: "VAT owed", v_input: "VAT on what you bought", v_balance: "Balance", v_abroad: "VAT from abroad, not in it", v_code: "Lines without a VAT code, not in it", v_cur: "Lines in other currencies, not in it",
    head: "Supplier|Number|Amount|Currency|Due|State|In Purser",
  },
  nl: {
    wait: "Purser gaf nog geen antwoord.", old: "Purser gaf sinds {t} geen antwoord. Deze cel toont geen oud cijfer.", token: "Open Purser één keer in deze werkmap: het weet nog niet wie je bent.", tie: "Koppel dit Microsoft-account één keer in Purser, bij Koppelingen.", role: "Alleen een eigenaar of de CFO ziet dit.", away: "Purser is niet te bereiken.",
    whole: "Er staat meer open dan hier op te tellen is. In Purser staat alles.", amount: "Van één ervan is het bedrag niet te lezen. Kijk in Purser.", none: "Purser heeft geen factuur {id}.", nothing: "Dat weet Purser niet van deze factuur.",
    which: "Er is meer dan één valuta: zeg welke, zoals {c}.", cur: "Een valuta is drie letters, zoals EUR.", day: 'Een dag is een datum, of tekst zoals "2026-12-31".', period: 'Een periode is "2026-12", "2026Q4" of 2026.', quarter: 'Btw gaat per kwartaal: "2026Q4" of 2026.', many: "Twee jaar aan maanden, en niet meer.", vat: 'Zeg "input", "owed" of "balance".', field: 'Zeg "amount", "due", "supplier", "number", "state" of "currency".', id: 'Een factuur is zoals "AP-0012".',
    c_n: "Facturen", c_big: "Grootste", c_way: "Hiervan getekend en onderweg", c_not: "Niet meegeteld", c_from: "Komt uit", c_since: "Zo sinds", c_own: "Hiervan door je eigen bank", n_else: "wat je afsloot als anders betaald", c_made: "Hiervan om te oefenen", c_sup: "Leverancier", c_no: "Nummer", c_state: "Stand", c_why: "Waarom", c_due: "Vervalt", c_page: "In Purser",
    n_stop1: "één tegengehouden", n_stop: "{n} tegengehouden", n_maybe1: "één die al betaald kan zijn", n_maybe: "{n} die al betaald kunnen zijn", n_back1: "één die je bank terugstuurde", n_back: "{n} die je bank terugstuurde", n_cred1: "één creditnota", n_cred: "{n} creditnota's", n_cur1: "één in een andere valuta", n_cur: "{n} in andere valuta", n_day1: "één zonder vervaldag", n_day: "{n} zonder vervaldag",
    f_list: "Wat er wacht in Purser", f_paid: "Het maandoverzicht van Purser, op de dag van betaling", f_vat: "De boeken in Purser. Een overzicht, geen aangifte",
    v_owed: "Verschuldigde btw", v_input: "Btw op wat je kocht", v_balance: "Saldo", v_abroad: "Btw uit het buitenland, niet meegeteld", v_code: "Regels zonder btw-code, niet meegeteld", v_cur: "Regels in andere valuta, niet meegeteld",
    head: "Leverancier|Nummer|Bedrag|Valuta|Vervalt|Stand|In Purser",
  },
} as const;

/** How long a figure stands without a new answer, and how often Purser is asked. */
export const OLD_MS = 150_000, EVERY_MS = 60_000, AGAIN_MS = 15_000;

export const cellsJs = (origin: string): string => String.raw`(()=>{'use strict';
const WORDS=__WORDS__,ORIGIN=__ORIGIN__,OLD=__OLD__,EVERY=__EVERY__,AGAIN=__AGAIN__,KINDS=['paid','vat','invoices'],MOST={paid:24,vat:8,invoices:60};
${/* Until Excel's own is there, and for the pane, which shows the same figures as the cells. */""}
let CF={Error:class{constructor(code,message){this.code=code;this.message=message}},ErrorCode:{invalidValue:'#VALUE!',notAvailable:'#N/A'}},data=null,at=0,why='wait',timer=null,soon=null,going=false,again=false;const cells=new Set();
const lang=()=>{try{return /^nl\b/i.test(window.Office.context.displayLanguage||'')?'nl':'en'}catch{return 'en'}};
const w=(k,v)=>{let s=WORDS[lang()][k]||'';for(const a in v||{})s=s.split('{'+a+'}').join(String(v[a]));return s};
const many=(k,n)=>n?w(k+(n===1?'1':''),{n}):'';
class No extends Error{constructor(k,v,bad){super(k);this.k=k;this.v=v;this.bad=!!bad}}
const na=(k,v)=>{throw new No(k,v)},bad=(k,v)=>{throw new No(k,v,true)};
const errorOf=(e)=>new CF.Error(e.bad?CF.ErrorCode.invalidValue:CF.ErrorCode.notAvailable,w(e.k,e.v));
${/* --- Days and sums. A day in Purser is a day in Amsterdam; the clock in a cell is the one of this computer, as Excel's own NOW() is. */""}
const two=(n)=>String(n).padStart(2,'0'),today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const serial=(d)=>Math.round((Date.parse(d+'T00:00:00Z')-Date.UTC(1899,11,30))/864e5),dayOf=(n)=>new Date(Date.UTC(1899,11,30)+Math.floor(n)*864e5).toISOString().slice(0,10);
const stamp=(ms)=>(ms-new Date(ms).getTimezoneOffset()*6e4-Date.UTC(1899,11,30))/864e5;
const when=(ms)=>{const d=new Date(ms);return d.toLocaleString(lang()==='nl'?'nl-NL':'en-GB',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'})};
const money=(c,cur)=>(cur==='EUR'&&lang()==='nl'?'€':cur)+' '+(c<0?'-':'')+String(Math.floor(Math.abs(c)/100)).replace(/\B(?=(\d{3})+$)/g,lang()==='nl'?'.':',')+(lang()==='nl'?',':'.')+two(Math.abs(c)%100);
const none=(x)=>x===undefined||x===null||x==='';
${/* What is typed in a cell: a date of Excel's is a number, and 2026 alone is a year. */""}
const currency=(x)=>{if(none(x))return '';const c=String(x).trim().toUpperCase();return /^[A-Z]{3}$/.test(c)?c:bad('cur')};
const day=(x)=>{if(none(x))return '';if(typeof x==='number'&&x>20000&&x<80000)return dayOf(x);const s=String(x).trim();return /^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s?s:bad('day')};
const months=(x)=>{if(none(x))return [today().slice(0,7)];if(typeof x==='number'&&x>20000&&x<80000)return [dayOf(x).slice(0,7)];const s=String(x).trim();
  if(/^\d{4}-(0[1-9]|1[0-2])$/.test(s))return [s];const q=/^((?:19|20)\d\d)[- ]?[QqKk]([1-4])$/.exec(s);if(q)return [0,1,2].map((i)=>q[1]+'-'+two((q[2]-1)*3+1+i));
  return /^(19|20)\d\d$/.test(s)?Array.from({length:12},(_x,i)=>s+'-'+two(i+1)):bad('period')};
const quarters=(x)=>{const of=(d)=>d.slice(0,4)+'Q'+Math.ceil(Number(d.slice(5,7))/3);if(none(x))return [of(today())];if(typeof x==='number'&&x>20000&&x<80000)return [of(dayOf(x))];const s=String(x).trim(),q=/^((?:19|20)\d\d)[- ]?[QqKk]([1-4])$/.exec(s);if(q)return [q[1]+'Q'+q[2]];
  return /^(19|20)\d\d$/.test(s)?[1,2,3,4].map((n)=>s+'Q'+n):bad('quarter')};
const choice=(x,all,k)=>{const s=none(x)?all[0]:String(x).trim().toLowerCase();return all.includes(s)?s:bad(k)};
${/* --- What a cell holds: the number, and behind it a card. Words in it are words: Excel makes no formula of what a function gives. */""}
const plain=()=>{try{if(localStorage.getItem('purser.plain'))return true}catch{}try{return !window.Office.context.requirements.isSetSupported('ExcelApi','1.16')}catch{return true}};
const str=(s)=>({type:'String',basicType:'String',basicValue:String(s).slice(0,300)}),num=(n,numberFormat)=>({type:'Double',basicType:'Double',basicValue:n,numberFormat});
const FORM=(cur)=>(cur==='EUR'?'"€" ':'"'+cur+'" ')+'#,##0.00',DATE='d mmm yyyy';
const sum=(c,cur,card)=>{if(plain())return c/100;const properties={};for(const [k,v] of card)if(v!==''&&v!==0&&v!==null)properties[w(k)]=typeof v==='number'?num(v,'0'):str(v);return {...num(c/100,FORM(cur)),properties}};
const left=(x)=>[many('n_stop',x.stop),many('n_maybe',x.maybe),many('n_back',x.back),many('n_cred',x.cred),many('n_cur',x.cur),many('n_day',x.day)].filter(Boolean).join(', ');
const big=(rows)=>[...rows].sort((a,b)=>b.cents-a.cents).slice(0,3).map((r)=>r.supplier+' '+money(r.cents,r.currency)).join('; ');
const only=(rows,cur)=>{if(cur)return cur;const all=[...new Set(rows.map((r)=>r.currency))].sort();return all.length>1?bad('which',{c:all.join(' / ')}):all[0]||data.currency};
const add=(rows)=>rows.some((r)=>r.cents===null)?na('amount'):rows.reduce((s,r)=>s+r.cents,0);
const MAKE={
  DUE:(x,y)=>{const c=currency(x),until=day(y);return {draw:()=>{if(!data.whole)na('whole');const all=data.open.filter((r)=>r.counts),cur=only(all,c),mine=all.filter((r)=>r.currency===cur),rows=until?mine.filter((r)=>r.due&&r.due<=until):mine,credit=data.open.filter((r)=>!r.counts&&!['stopped','unsure','sent_back'].includes(r.state)).length;
    const n=(s)=>data.open.filter((r)=>r.state===s&&r.currency===cur).length,way=rows.filter((r)=>r.state==='signed');
    return sum(add(rows),cur,[['c_n',rows.length],['c_big',big(rows)],['c_way',way.length?money(add(way),cur):''],['c_not',left({stop:n('stopped'),maybe:n('unsure'),back:n('sent_back'),cred:credit,cur:all.length-mine.length,day:until?mine.filter((r)=>!r.due).length:0})],['c_from',w('f_list')]])}}},
  STOPPED:(x)=>{const c=currency(x);return {draw:()=>{if(!data.whole)na('whole');const all=data.open.filter((r)=>r.state==='stopped'),cur=only(all,c),rows=all.filter((r)=>r.currency===cur);return sum(add(rows),cur,[['c_n',rows.length],['c_big',big(rows)],['c_not',left({cur:all.length-rows.length})],['c_from',w('f_list')]])}}},
  PAID:(x,y)=>{const paid=months(x),c=currency(y);return {paid,draw:()=>{const all=paid.map((m)=>data.paid[m]);if(all.some((m)=>!m.whole))na('amount');const have=[...new Set(all.flatMap((m)=>Object.keys(m.sums)))].sort(),cur=c||(have.length>1?bad('which',{c:have.join(' / ')}):have[0]||data.currency),S=all.map((m)=>m.sums[cur]).filter(Boolean),of=(k)=>S.reduce((s,z)=>s+z[k],0);
    return sum(of('cents'),cur,[['c_n',of('n')],['c_made',of('practice')],['c_own',of('own_bank')],['c_not',w('n_else')],['c_from',w('f_paid')]])}}},
  VAT:(x,y)=>{const vat=quarters(x),what=choice(y,['input','owed','balance'],'vat');return {vat,draw:()=>{const of=(k)=>vat.reduce((s,q)=>s+data.vat[q][k],0),line=(k)=>money(of(k),'EUR');
    return sum(of(what),'EUR',[...['input','owed','balance'].filter((k)=>k!==what).map((k)=>['v_'+k,line(k)]),['v_abroad',of('abroad')?line('abroad'):''],['v_code',of('uncoded')],['v_cur',of('other_currency')],['c_from',w('f_vat')]])}}},
  INVOICE:(x,y)=>{const id=none(x)?'':String(x).trim();if(!/^[A-Za-z0-9_.:-]{1,64}$/.test(id))bad('id');const what=choice(y,['amount','due','supplier','number','state','currency'],'field');return {invoices:[id],draw:()=>{const r=data.open.find((z)=>z.id===id)||data.others[id];if(!r)na('none',{id});
    if(what==='amount')return r.cents===null?na('nothing'):sum(r.cents,r.currency,[['c_sup',r.supplier],['c_no',r.no],['c_state',r.label],['c_why',r.says],['c_due',r.due],['c_page',r.url]]);if(what==='due')return !r.due?na('nothing'):plain()?serial(r.due):num(serial(r.due),DATE);
    return {supplier:r.supplier,number:r.no,state:r.label,currency:r.currency}[what]||na('nothing')}}},
  OPEN:(x)=>{const c=currency(x);return {draw:()=>{if(!data.whole)na('whole');const P=plain(),rows=data.open.filter((r)=>!c||r.currency===c);return [w('head').split('|'),...rows.map((r)=>[r.supplier,r.no,r.cents===null?'':P?r.cents/100:num(r.cents/100,'#,##0.00'),r.currency,!r.due?'':P?serial(r.due):num(serial(r.due),DATE),r.label,r.id])]}}},
  ASOF:()=>({each:true,draw:()=>plain()?stamp(at):num(stamp(at),'d mmm yyyy hh:mm')}),
};
${/* --- The one feed of this workbook ------------------------------------------------------------------------------------- */""}
const want=()=>{const all={};for(const k of KINDS)all[k]=[...new Set([...cells].flatMap((c)=>c[k]||[]))];return all},has=(c)=>!!data&&KINDS.every((k)=>(c[k]||[]).every((v)=>k==='invoices'?v in data.others||data.open.some((r)=>r.id===v):v in data[k]));
const draw=(c)=>{let v,key;try{if(why)na(why,{t:at?when(at):''});if(!c.over&&!has(c))return;v=c.draw();key=JSON.stringify(v)}catch(e){if(!(e instanceof No))e=new No('away');v=errorOf(e);key=e.k+JSON.stringify(e.v||'')+(e.bad?'!':'')}
  ${/* Set again only when something changed: a cell that is written each minute makes a workbook that is never saved. */""}
  if(key===c.key)return;c.key=key;if(v&&v.properties)v={...v,properties:{...v.properties,[w('c_since')]:str(when(at))}};try{c.set(v)}catch{cells.delete(c)}};
const all=()=>{for(const c of cells)draw(c)};
const fail=(k,hard)=>{if(hard||!at||Date.now()-at>OLD)why=at&&!hard?'old':k;all();plan(AGAIN)};
const token=()=>{const A=(window.OfficeRuntime&&window.OfficeRuntime.auth)||window.Office.auth;return Promise.race([A.getAccessToken({allowSignInPrompt:false,allowConsentPrompt:false}),new Promise((_ok,no)=>setTimeout(()=>no(new Error('late')),20000))])};
async function ask(){if(going){again=true;return}if(!cells.size)return;going=true;const q=want();
  ${/* More than one question may name: those cells say so, the others go on. */""}
  for(const c of cells)c.over=false;for(const k of KINDS)if(q[k].length>MOST[k]){const keep=new Set();for(const c of cells){const mine=c[k]||[];if(new Set([...keep,...mine]).size>MOST[k])c.over=true;else mine.forEach((v)=>keep.add(v))}q[k]=[...keep]}
  try{let t;try{t=await token()}catch{return fail('token',true)}
    const p=new URLSearchParams({lang:lang()});for(const k of KINDS)if(q[k].length)p.set(k,q[k].join(','));
    const r=await fetch(ORIGIN+'/v1/teams/outlook/cells?'+p,{headers:{authorization:'Bearer '+t},cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)}),d=await r.json().catch(()=>null);
    if(r.status===401)return fail('token',true);if(r.status===403)return fail(d&&d.code==='role'?'role':'tie',true);if(!r.ok||!d||!Array.isArray(d.open))return fail('away');
    data=d;at=Date.now();why='';all();plan(EVERY);
  }catch{fail('away')}finally{going=false;if(again){again=false;plan(100)}}}
const plan=(ms)=>{clearTimeout(timer);timer=cells.size?setTimeout(tick,ms):null},tick=()=>{${/* After a sleep the figure is old before the answer is there. */""}if(at&&Date.now()-at>OLD){why='old';all()}ask()};
const join=(name)=>(...args)=>{const call=args.pop();let c;try{c={...MAKE[name](...args),over:false,set:(v)=>call.setResult(v)}}catch(e){call.setResult(errorOf(e instanceof No?e:new No('away')));call.onCanceled=()=>{};return}
  const make=c.draw;c.draw=()=>c.over?bad('many'):make();cells.add(c);call.onCanceled=()=>{cells.delete(c);if(!cells.size)plan(0)};
  if(why===''&&has(c))draw(c);else{clearTimeout(soon);soon=setTimeout(ask,120)}};
const start=()=>{if(!window.CustomFunctions||start.done)return;CF=window.CustomFunctions;start.done=true;for(const k of Object.keys(MAKE))CF.associate(k,join(k))};
start();try{window.Office.onReady().then(start)}catch{}
${/* The same figure for the pane: watch() tells set() each time it changes, and gives what ends that; text() is how it reads. */""}
window.PurserCells={watch:(name,args,set)=>{const call={setResult:set};join(name)(...args,call);return ()=>call.onCanceled()},
  text:(v,time)=>{const n=typeof v==='number'?v:v&&v.basicValue;if(typeof n!=='number')return v&&v.message||String(v==null?'':v);const c=/^"([^"]+)" /.exec(v.numberFormat||''),cur=c?c[1]==='€'?'EUR':c[1]:'EUR';return time?when(at):money(Math.round(n*100),cur)}};
})();`.replace("__WORDS__", () => js(WORDS)).replace("__ORIGIN__", () => js(origin)).replace("__OLD__", String(OLD_MS)).replace("__EVERY__", String(EVERY_MS)).replace("__AGAIN__", String(AGAIN_MS));

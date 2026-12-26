// The Invoices list's search, sort, filters and totals (12 Dec 2026; docs/pilot/admin-guide.md "Finding invoices"):
// search by supplier or invoice number; sort by date, amount or due date; filter by status (the list's chips),
// supplier and a date range. Its totals are per currency, and a converted total is shown only when every other currency
// has a rate Purser recorded (the FX advisor's conversions in GET /v1/treasury: buy and sell amounts and when), named
// with the rate and its time; otherwise no converted total, and the currencies without a rate are said. No rate is ever
// made up, and money is integer cents throughout.
//
// Plain JavaScript in one string, INVOICE_LIST_JS: the console's script carries it as it is (./console.ts), and
// test/console-invoice-list.test.ts runs that same string (as ./sessionWarn.ts does).

import { LONG_ROWS_JS } from "./longRows.js";

export const INVOICE_LIST_JS = String.raw`
${/* The invoice's own date: its issue date, else the day it was received (YYYY-MM-DD). */""}
function invDate(i){const d=String(i&&i.issue_date||'');return /^\d{4}-\d{2}-\d{2}/.test(d)?d.slice(0,10):String(i&&i.received_at||'').slice(0,10)}
${/* An amount "1234.56" in integer cents; anything else is null (never guessed). */""}
function invCents(v){const m=/^(-?)(\d{1,13})(?:\.(\d{1,2}))?$/.exec(String(v==null?'':v).trim());if(!m)return null;const c=Number(m[2])*100+Number((m[3]||'0').padEnd(2,'0'));return m[1]?-c:c}
${/* The list as asked: q = { text, supplier, from, to, sort ('date' | 'amount' | 'due'; anything else keeps the list's */""}
${/* order), dir ('asc' | 'desc') }. */""}
${/* text matches the supplier's name or the invoice number, case and accents aside; supplier is the exact name; from and */""}
${/* to bound the invoice's date (inclusive). An invoice without a due date sorts last by due; ties keep the list's order. */""}
function invoiceQuery(items,q){q=q||{};const fold=(s)=>String(s==null?'':s).normalize('NFKD').replace(/[̀-ͯ]/g,'').toLowerCase();
  const text=fold(q.text).trim(),sup=q.supplier||'',from=/^\d{4}-\d{2}-\d{2}$/.test(q.from||'')?q.from:'',to=/^\d{4}-\d{2}-\d{2}$/.test(q.to||'')?q.to:'';
  const out=(items||[]).filter((i)=>{if(text&&!fold(i.vendor).includes(text)&&!fold(i.invoice_no).includes(text))return false;if(sup&&i.vendor!==sup)return false;
    const d=invDate(i);if(from&&(!d||d<from))return false;if(to&&(!d||d>to))return false;return true});
  if(!['date','amount','due'].includes(q.sort))return out;
  const dir=q.dir==='asc'?1:-1,key=q.sort==='amount'?(i)=>invCents(i.total):q.sort==='due'?(i)=>i.due_date||null:(i)=>invDate(i)||null;
  return out.map((i,n)=>[i,n,key(i)]).sort((a,b)=>{const x=a[2],y=b[2];if(x===y)return a[1]-b[1];if(x===null)return 1;if(y===null)return -1;return (x<y?-1:1)*dir}).map((r)=>r[0])}
${/* The suppliers in the list, each once, by name. */""}
function invoiceSuppliers(items){return [...new Set((items||[]).map((i)=>i.vendor).filter((v)=>typeof v==='string'&&v))].sort((a,b)=>a.localeCompare(b))}
${/* Not a bill of its own: a second copy or a reminder of one on file. One that was paid after all is. */""}
function invCopy(i){return i.status!=='paid'&&(i.doc_kind==='reminder'||(i.findings||[]).some((f)=>f&&(f.code==='duplicate'||f.code==='reminder')))}
${/* Totals per currency, in cents: [[currency, cents, count]], the largest first. An amount that does not read is left */""}
${/* out and counted in skipped; a second copy or a reminder in copies; a credit note is taken off. */""}
function currencyTotals(items){const m=new Map();let skipped=0,copies=0;for(const i of items||[]){if(invCopy(i)){copies++;continue}const raw=invCents(i.total),c=raw!==null&&(i.doc_kind==='credit_note'||i.credit_note)?-Math.abs(raw):raw;if(c===null||!/^[A-Z]{3}$/.test(String(i.currency||''))){skipped++;continue}
  const e=m.get(i.currency)||[i.currency,0,0];e[1]+=c;e[2]++;m.set(i.currency,e)}
  return {rows:[...m.values()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])),skipped,copies}}
${/* The rates Purser recorded: the FX advisor's conversions (GET /v1/treasury fx.proposals), each { buy_currency, buy_cents, */""}
${/* sell_currency, indicative_sell_cents, rate, rate_at, proposal_id }. A converted total into the largest currency, only */""}
${/* when each other currency has a recorded pair with it (either way round; the newest by rate_at): the amounts as */""}
${/* recorded give the rate, so nothing is assumed about its direction. Answers { ok, target, cents, used } or */""}
${/* { ok: false, target, missing }. */""}
function convertedTotal(rows,recorded){if(!rows||rows.length<2)return null;const target=rows[0][0];const used=[],missing=[];let total=rows[0][1];
  const recs=(recorded||[]).filter((r)=>r&&/^[A-Z]{3}$/.test(r.buy_currency)&&/^[A-Z]{3}$/.test(r.sell_currency)&&Number.isSafeInteger(r.buy_cents)&&r.buy_cents>0&&Number.isSafeInteger(r.indicative_sell_cents)&&r.indicative_sell_cents>0&&typeof r.rate_at==='string'&&Number.isFinite(Date.parse(r.rate_at)));
  for(const [cur,cents] of rows.slice(1)){
    const pick=recs.filter((r)=>(r.buy_currency===cur&&r.sell_currency===target)||(r.buy_currency===target&&r.sell_currency===cur)).sort((a,b)=>Date.parse(b.rate_at)-Date.parse(a.rate_at))[0];
    if(!pick){missing.push(cur);continue}
    ${/* One unit of cur in target, as the recorded amounts say. */""}
    const num=pick.buy_currency===cur?pick.indicative_sell_cents:pick.buy_cents,den=pick.buy_currency===cur?pick.buy_cents:pick.indicative_sell_cents;
    total+=Math.round(cents*num/den);
    used.push({from:cur,to:target,per_unit:(num/den).toFixed(4),rate:String(pick.rate||''),at:pick.rate_at,proposal_id:String(pick.proposal_id||'')})}
  return missing.length?{ok:false,target,missing}:{ok:true,target,cents:total,used}}` + LONG_ROWS_JS;

// The CFO's dedicated approval screen in Purser Cloud (P06-025, X-591-100, X-591-102, P06-046): /approve/{proposal},
// a page of its own beside the console, with nothing else on it. No navigation, no assistant, no charts, no other
// company view and no script but its own (one nonce, a strict CSP with Trusted Types: the only script URL it may load
// is the post-quantum leg's dedicated worker, ./pqHybridUi.ts). It trusts nothing it is sent: it reads the proposal's
// exact terms as canonical JSON (GET /v1/engine/proposals/{id}/terms), canonicalises and hashes them itself, derives
// the WebAuthn challenge itself, SHA-256("purser/approve/v1" || terms_sha256), and refuses to offer the passkey unless
// the hash and the challenge are the proposal's. What it shows is the signed terms and nothing else:
//   1. the amount and currency, large (in the person's language: "EUR 1,234.56" or "EUR 1.234,56", with a
//      spoken form for a screen reader), then the payee and the whole signed account in
//      groups of four ("DE89 3704 0044 0532 0130 00", its last four in bold), read from the signed fields themselves: each element carries the path of the field it shows (avModel
//      shown; the test holds every one equal to that field of the terms whose SHA-256 is signed);
//   2. under them, in plain words, everything else that changes what leaves the account or who gets it, and the dates:
//      the invoice, the fees, an exchange and its rate, the way it goes, until when it can be signed (avOpen). A field
//      this page does not know, or one whose value is not what it always is, stands there too under its own name;
//   3. one closed line, "All N signed fields": every signed field, in canonical order, each with its exact field name
//      (avRows: the leaves of the terms; the test holds them equal to the terms whose SHA-256 is signed), and the hash;
//   4. the one button.
// Text that could mislead is shown as what it is: a direction control, an invisible character or an unusual space as
// ⟨U+XXXX⟩, a payee whose word mixes alphabets or is written in look-alike letters with a warning. A payee name with
// hidden or direction-changing characters, or an amount not in its plain decimal form ("1,234.56", "1.234,56", digits
// of another script, a no-break space) is refused here: no button.
//
// Phone first (360 px): one column, the amount and payee at the top, the button full width and at least 48 px tall.
// The words are in English and Dutch (src/ui/i18n.ts "av.*"). The session is the console's own (sessionStorage, this
// tab); the approval goes to the same route as the console's (POST /v1/engine/proposals/{id}/approve), with the same
// passkey ceremony (./consoleSpc.ts, ./pqHybridUi.ts). Nothing here approves: the engine checks the signature.
//
// After the signature the page says what became of it (./afterSign.ts): the state of the payment first, then that you
// signed. An answer that did not arrive is looked up, never guessed (./approvalAnswer.ts, as the console does). When the
// server asks for a fresh passkey check of the session (./guard.ts), this page asks it, once, and sends the same signed
// body again. A session that ended leads to the sign-in and back to this approval (./sessionWarn.ts), nowhere else.

import { named } from "./aiReader.js";
import { BROWSER_MARK_JS } from "./sameBrowser.js";
import { AFTER_SIGN_JS } from "./afterSign.js";
import { APPROVAL_ANSWER_JS } from "./approvalAnswer.js";
import { HELD_KEY_JS } from "./consoleHeld.js";
import { TIMING_JS } from "./consoleSignCard.js";
import { DIRECTION_CLASS, UNKNOWN_CLASS, UNSEEN_CLASS } from "../../src/lib/unseen.js";
import { MESSAGES } from "../../src/ui/i18n.js";
import { PALETTE } from "./consoleLook.js";
import { SPC_JS } from "./consoleSpc.js";
import { BATCH_CARD_CSS } from "./batchCard.js";
import { EASY_JS, EVERYONE_CSS, KEEPER_JS, READ_JS, SAY_JS } from "./everyone.js";
import { KEY_STEP_JS } from "./keyStep.js";
import { PQ_HYBRID_JS, PQ_WORKER_PATH } from "./pqHybridUi.js";

/** The proposal id in an approval screen's path, or null for any other path. */
export function approveViewId(pathname: string): string | null {
  return /^\/approve\/([A-Za-z0-9_-]{1,64})$/.exec(pathname)?.[1] ?? null;
}


/**
 * The page's own reading of the terms: plain script with no DOM, carried by the page as it is and run by
 * test/cloud-approve-view.test.ts against the real cloud and engine (as ./approvalAnswer.ts is).
 */
export const APPROVE_CHECK_JS = String.raw`
${/* --- The exact terms, read and checked by this page itself (cloud/src/approveView.ts) ------------------------------ */""}
const AV_TAG='purser/approve/v1';
${/* RFC 8785 for the terms (no numbers: money is a decimal string), as the engine hashes them (src/lib/terms.ts). */""}
function avCanon(v){if(v===null||typeof v==='boolean'||typeof v==='string')return JSON.stringify(v);
  if(typeof v==='number'){if(!Number.isFinite(v))throw new Error('not JSON');return JSON.stringify(v)}
  if(Array.isArray(v))return '['+v.map(avCanon).join(',')+']';
  if(typeof v==='object')return '{'+Object.keys(v).sort().map((k)=>JSON.stringify(k)+':'+avCanon(v[k])).join(',')+'}';
  throw new Error('not JSON')}
const avHex=(b)=>Array.from(new Uint8Array(b),(x)=>x.toString(16).padStart(2,'0')).join('');
const avB64u=(b)=>{let s='';for(const x of new Uint8Array(b))s+=String.fromCharCode(x);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
async function avSha256Hex(text){return avHex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))}
${/* What the passkey signs (src/lib/challengeDomain.ts): base64url of SHA-256("purser/approve/v1" || the hash's 32 bytes). */""}
async function avChallenge(hashHex){if(!/^[0-9a-f]{64}$/.test(hashHex))throw new Error('not a hash');
  const tag=new TextEncoder().encode(AV_TAG),u=new Uint8Array(tag.length+32);u.set(tag,0);
  for(let i=0;i<32;i++)u[tag.length+i]=parseInt(hashHex.slice(2*i,2*i+2),16);
  return avB64u(await crypto.subtle.digest('SHA-256',u))}
${/* The terms as the engine sent them (v: { proposal_id, terms_sha256, canonical }) against the proposal (p): they parse, */""}
${/* are canonical, hash to the proposal's hash, and that hash gives the proposal's challenge. Else why it is refused. */""}
async function avCheck(v,p){
  if(!v||!p||typeof v.canonical!=='string'||v.proposal_id!==p.id)return {ok:false,why:'proposal'};
  let terms;try{terms=JSON.parse(v.canonical)}catch(e){return {ok:false,why:'form'}}
  let canon;try{canon=avCanon(terms)}catch(e){return {ok:false,why:'form'}}
  if(canon!==v.canonical||!terms||typeof terms!=='object'||Array.isArray(terms))return {ok:false,why:'form'};
  const hash=await avSha256Hex(v.canonical);
  if(hash!==v.terms_sha256||hash!==p.terms_sha256)return {ok:false,why:'hash'};
  if(terms.proposal_id!==undefined&&terms.proposal_id!==p.id&&terms.proposal_id!=='P-PENDING')return {ok:false,why:'proposal'};
  const challenge=await avChallenge(hash);
  if(challenge!==p.challenge)return {ok:false,why:'challenge'};
  return {ok:true,terms,hash,challenge}}
`;
/** The same, with what the page shows of the terms. */
export const APPROVE_TERMS_JS = APPROVE_CHECK_JS + String.raw`
${/* Characters that hide or reorder text, spaces that are not a plain space, and controls: shown as ⟨U+XXXX⟩. */""}
${/* (The two lists are src/lib/unseen.ts's, the ones the entrance and the screen on documents use.) */""}
const AV_BIDI=/[${DIRECTION_CLASS}]/u;
const AV_HIDDEN=/(?![${DIRECTION_CLASS}])[${UNSEEN_CLASS}${UNKNOWN_CLASS}]/u;
${/* A Japanese name may choose the form of a Han character with a selector right after it: shown and warned of, not refused. */""}
const AV_FORM=/(\p{Script=Han})[\u{E0100}-\u{E01EF}]/gu;
const AV_SPACE=/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/;
${/* (The line and paragraph separators by code: a bundler may write them out as characters, which end a regex literal.) */""}
const AV_CONTROL=new RegExp('[\\u0000-\\u001F\\u007F-\\u009F'+String.fromCharCode(0x2028,0x2029)+']');
const AV_MARKED=new RegExp([AV_BIDI,AV_HIDDEN,AV_SPACE,AV_CONTROL].map((r)=>r.source).join('|'),'gu');
const avMark=(ch)=>'\u27E8U+'+ch.codePointAt(0).toString(16).toUpperCase().padStart(4,'0')+'\u27E9';
function avVisible(s){return String(s).replace(AV_MARKED,avMark)}
${/* Letters of Cyrillic, Greek and Armenian that look like Latin ones (Unicode TR #39's confusables, the common ones). */""}
const AV_LOOKALIKE=/^[\u0430\u0435\u043E\u0440\u0441\u0443\u0445\u0456\u0458\u0455\u0501\u051B\u051D\u0410\u0412\u0415\u041A\u041C\u041D\u041E\u0420\u0421\u0422\u0425\u0406\u0408\u0405\u03BF\u03BD\u03B1\u0391\u0392\u0395\u0396\u0397\u0399\u039A\u039C\u039D\u039F\u03A1\u03A4\u03A5\u03A7\u0585\u0578\u057D]+$/u;
${/* The repository's own mixed-script check (src/policy/scripts.ts mixedScriptWord, Unicode TR #39), written out for the */""}
${/* page: the same scripts, the same mixes a language writes in one word (Han with kana, Bopomofo or Hangul, Latin beside */""}
${/* them), the same words (split at what is not a letter, mark or digit, after NFKC). test/cloud-approve-view.test.ts */""}
${/* holds the two to the same verdict on every name it tries. */""}
const AV_SCRIPTS=['Latin','Greek','Cyrillic','Armenian','Georgian','Hebrew','Arabic','Syriac','Thaana','Devanagari','Bengali','Gurmukhi','Gujarati','Oriya','Tamil','Telugu','Kannada','Malayalam','Sinhala','Thai','Lao','Tibetan','Myanmar','Khmer','Hangul','Han','Hiragana','Katakana','Bopomofo','Ethiopic','Cherokee','Mongolian'].map((n)=>[n,new RegExp('\\p{Script='+n+'}','u')]);
const AV_MIXES=[['Latin','Han','Hiragana','Katakana'],['Latin','Han','Bopomofo'],['Latin','Han','Hangul']];
function avScriptOf(ch){if(!/\p{L}/u.test(ch)||/\p{Script=Common}|\p{Script=Inherited}/u.test(ch))return null;for(const [n,r] of AV_SCRIPTS)if(r.test(ch))return n;return 'Other'}
function avMixedWord(s){for(const w of String(s).normalize('NFKC').split(/[^\p{L}\p{M}\p{N}]+/u)){const set=new Set();for(const ch of w){const x=avScriptOf(ch);if(x)set.add(x)}
  if(set.size>1&&!AV_MIXES.some((m)=>[...set].every((x)=>m.includes(x))))return w}return null}
${/* What may mislead in one text: bidi, hidden, control, space, mixed_script (a word of two of those alphabets), */""}
${/* lookalike (a word wholly of look-alike letters), compat (full-width or stylised forms: NFKC differs), digits (another script's). */""}
function avFlags(s){s=String(s);const f=[];
  if(AV_BIDI.test(s))f.push('bidi');const plain=s.replace(AV_FORM,'$1');if(AV_HIDDEN.test(plain))f.push('hidden');else if(plain!==s)f.push('form');if(AV_CONTROL.test(s))f.push('control');if(AV_SPACE.test(s))f.push('space');
  const mixed=avMixedWord(s)!==null;
  ${/* Look-alike: the whole name's letters, not one word's ("ООО Ромашка" is a Cyrillic name; "САР" reads as "CAP"). */""}
  const letters=s.replace(/[\s\p{P}\p{S}\d]+/gu,'');
  if(mixed)f.push('mixed_script');else if(letters&&AV_LOOKALIKE.test(letters))f.push('lookalike');
  if(s.normalize('NFKC')!==s)f.push('compat');
  if(/[^\x00-\x7F]/.test(s)&&/\p{Nd}/u.test(s.replace(/[0-9]/g,'')))f.push('digits');
  return f}
${/* Flags that hide what is signed: a payee holding one is not offered for signature. */""}
const AV_HIDING=['bidi','hidden','control'];
${/* An amount as signed: ASCII digits, one point, two decimals; nothing else is read as money. */""}
const avAmountOk=(s)=>typeof s==='string'&&/^(0|[1-9][0-9]{0,14})\.[0-9]{2}$/.test(s);
const avCurrencyOk=(s)=>typeof s==='string'&&/^[A-Z]{3}$/.test(s);
function avGroup(int,sep){return int.replace(/\B(?=(\d{3})+(?!\d))/g,sep)}
${/* The amount in the person's language: English "EUR 1,234.56", Dutch "EUR 1.234,56"; null when it is not signable. */""}
function avAmount(currency,value,lang){if(!avAmountOk(value)||!avCurrencyOk(currency))return null;const [i,c]=value.split('.');
  return currency+' '+(lang==='nl'?avGroup(i,'.')+','+c:avGroup(i,',')+'.'+c)}
${/* The account at the top: the WHOLE signed account, never masked (two accounts that differ anywhere look different */""}
${/* here), in groups of four from the left ("DE89 3704 0044 0532 0130 00"); tail is where its last four characters */""}
${/* begin, which the screen sets in bold. Terms that sign only the last four (iban_last4) show those, after dots, and say */""}
${/* so (last4_only). Text with anything hidden, reordered or spaced oddly is not grouped: shown whole, each such */""}
${/* character as ⟨U+XXXX⟩. */""}
const AV_DOTS='\u2022\u2022\u2022\u2022';
function avAccount(path,raw){const text=String(raw);
  if(avFlags(text).length){const v=avVisible(text);return {path,text:v,tail:v.length,last4_only:false}}
  const compact=text.replace(/ /g,'');
  if(path==='iban_last4'){const v=AV_DOTS+' '+compact;return {path,text:v,tail:v.length-compact.length,last4_only:true}}
  const grouped=(compact.match(/.{1,4}/g)||[]).join(' ');
  let i=grouped.length,k=0;while(k<4&&i>0){i--;if(grouped[i]!==' ')k++}
  return {path,text:grouped,tail:i,last4_only:false}}
${/* Every signed field, in canonical order: [path, value] for each leaf (an empty object or list is a leaf of its own). */""}
${/** Why this person cannot approve: after the last CFO was removed nobody can until a moment (./cfoGone.ts), else only the CFO does. The words' key and what fills it. */""}
function avNotYou(me){const at=me.approves_from||(me.cfo_wait||{}).until;return at?['cs.eng.owner_waits',{at:String(at).slice(0,16).replace('T',' ')}]:['av.cfo_only']}
function avRows(t){const out=[];
  const walk=(v,path)=>{if(v!==null&&typeof v==='object'){const ks=Array.isArray(v)?v.map((_,i)=>i):Object.keys(v).sort();
      if(!ks.length){out.push({path,value:Array.isArray(v)?'[]':'{}',raw:v});return}
      for(const k of ks)walk(v[k],Array.isArray(v)?path+'['+k+']':(path?path+'.':'')+k);return}
    out.push({path,value:typeof v==='string'?v:JSON.stringify(v),raw:v,flags:typeof v==='string'?avFlags(v):[]})};
  walk(t,'');return out}
${/* A batch, read here from the signed lines: who, how much and which account on each, and the total per currency added up */""}
${/* from them (Purser's fee included). whole: false when a line cannot be read or the signed count or totals are not theirs. */""}
function avBatch(t,lang){const sums={};let whole=Array.isArray(t.lines)&&t.lines.length>0;const cents=(v)=>avAmountOk(v)?BigInt(v.replace('.','')):null;
  const lines=(Array.isArray(t.lines)?t.lines:[]).map((l,i)=>{const x=l&&l.terms&&typeof l.terms==='object'&&!Array.isArray(l.terms)?l.terms:{},at='lines['+i+'].terms.',s=(k)=>typeof x[k]==='string'?x[k]:'';
    const fee=x.platform_fee&&typeof x.platform_fee==='object'?x.platform_fee:null,name=s('beneficiary_name'),amount=avAmount(x.currency,x.amount,lang),feeSaid=fee?avAmount(fee.currency,fee.amount,lang):null;
    const ap=s('account')?'account':s('iban_last4')?'iban_last4':null,acct=ap?avAccount(ap,x[ap]):null;
    if(!name.trim()||!amount||!acct||!(ap==='account'?/\u2026[0-9A-Za-z]{4}(?![0-9A-Za-z])/:/^[0-9A-Za-z]{4}$/).test(x[ap])||!['invoice_payment','supplier_payment'].includes(x.kind)||l.kind!==x.kind||fee&&(!feeSaid||fee.currency!==x.currency))whole=false;
    else sums[x.currency]=(sums[x.currency]||0n)+cents(x.amount)+(fee?cents(fee.amount):0n);
    const no=s('invoice_no'),end=' \u00B7 '+s('vendor');
    return {id:l&&typeof l.proposal_id==='string'?l.proposal_id:'',invoice_no:avVisible(s('vendor')&&no.endsWith(end)?no.slice(0,-end.length):no),payee:avVisible(name),payee_flags:avFlags(name),payee_path:at+'beneficiary_name',
      account:ap==='account'?avVisible(x[ap]):acct?acct.text:'',account_path:at+(ap||'account'),amount:amount||'',amount_path:at+'amount',...(feeSaid?{fee:feeSaid}:{}),warnings:[]}});
  const signed=t.totals&&typeof t.totals==='object'&&!Array.isArray(t.totals)?t.totals:{},cs=Object.keys(sums);
  if(t.count!==String(lines.length)||Object.keys(signed).length!==cs.length||!cs.every((c)=>cents(signed[c])===sums[c]))whole=false;
  return {whole,count:lines.length,lines}}
${/* Whether each line's own hash is that of the terms beside it: the whole batch's hash covers both, so it does not tell them */""}
${/* apart, and the executor pays a line by its own. Hashed here, from the same text the page shows. */""}
async function avLinesHashed(t){for(const l of Array.isArray(t.lines)?t.lines:[]){let h=null;try{h=await avSha256Hex(avCanon(l.terms))}catch(e){}if(!h||h!==l.terms_sha256)return false}return true}
${/* What the screen puts first, from the signed fields only (each with the path it was read from). */""}
function avModel(t,lang){
  const s=(k)=>typeof t[k]==='string'?t[k]:null;const blocked=[],warnings=[];
  const amounts=[];
  if(s('amount')!==null||s('currency')!==null)amounts.push({currency:s('currency'),value:s('amount'),path:'amount',currency_path:'currency'});
  else if(t.totals&&typeof t.totals==='object'&&!Array.isArray(t.totals))for(const c of Object.keys(t.totals).sort())amounts.push({currency:c,value:t.totals[c],path:'totals.'+c,currency_path:'totals'});
  for(const a of amounts){a.display=avAmount(a.currency,a.value,lang);
    if(!avCurrencyOk(a.currency))blocked.push('currency_form');else if(!avAmountOk(a.value))blocked.push('amount_form')}
  let payee=null;const pk=['beneficiary_name','payee','vendor'].find((k)=>s(k)!==null);
  ${/* A file for the company's own bank signs who it pays as creditor (src/payouts/bankFile.ts): that name and account. */""}
  const cr=t.kind==='bank_file_payment'&&t.creditor&&typeof t.creditor.name==='string'&&typeof t.creditor.iban_last4==='string'?t.creditor:null;
  if(cr||pk){const name=cr?cr.name:t[pk],f=avFlags(name);payee={path:cr?'creditor.name':pk,text:name,visible:avVisible(name),flags:f};
    if(f.some((x)=>AV_HIDING.includes(x))||!/[\p{L}\p{N}]/u.test(name))blocked.push('payee_hidden');
    for(const x of f)if(!AV_HIDING.includes(x))warnings.push(x)}
  const account=cr?{...avAccount('iban_last4',cr.iban_last4),path:'creditor.iban_last4'}:s('account')!==null?avAccount('account',t.account):s('iban_last4')!==null?avAccount('iban_last4',t.iban_last4):null;
  const lines=Array.isArray(t.lines)?t.lines.length:0,batch=t.kind==='payment_batch'?avBatch(t,lang):null;
  if(batch){if(!batch.whole)blocked.push('batch');
    if(batch.lines.some((l)=>!/[\p{L}\p{N}]/u.test(l.payee)))blocked.push('payee_hidden');
    for(const l of batch.lines)for(const x of l.payee_flags){if(AV_HIDING.includes(x))blocked.push('payee_hidden');else warnings.push(x)}}
  ${/* Terms v3 (P08-014): the company, the CFO policy at filing and the payout attempt are signed; an attempt after the */""}
  ${/* first is named before signing. */""}
  const bound=s('schema')==='kit11.approval-terms/v3'?{tenant:s('tenant'),policy_version:s('policy_version'),attempt:s('attempt')}:null;
  if(bound&&bound.attempt!==null&&bound.attempt!=='1')warnings.push('attempt');
  const rows=avRows(t);
  ${/* Any other field with characters that hide or reorder text: named, so the person reads it before signing. */""}
  const odd=rows.filter((r)=>r.path!==(payee&&payee.path)&&r.flags&&r.flags.some((x)=>AV_HIDING.includes(x)||x==='space'||x==='form')).map((r)=>r.path);
  ${/* What the top of the screen shows, each with the signed field it was read from (the test holds each to that field). */""}
  const shown=[];
  for(const a of amounts){shown.push({path:a.path,role:'amount',text:a.display});shown.push({path:a.currency_path,role:'currency',text:a.currency})}
  if(payee)shown.push({path:payee.path,role:'payee',text:payee.visible});
  if(account)shown.push({path:account.path,role:'account',text:account.text});
  if(batch)for(const l of batch.lines)shown.push({path:l.amount_path,role:'amount',text:l.amount},{path:l.payee_path,role:'payee',text:l.payee},{path:l.account_path,role:'account',text:l.account});
  return {kind:s('kind')||'',amounts,payee,account,shown,lines,batch,bound,changes:Array.isArray(t.changes)?t.changes.length:0,test_money:t.test_money===true,
    rows,blocked:[...new Set(blocked)],warnings:[...new Set(warnings)],odd}}
`;

/**
 * What stays open on the page under the amount and the payee, and what only stands in the whole list: with the reading
 * above, plain script with no DOM (test/cloud-approve-view.test.ts). This page's own: the console does not carry it.
 */
export const APPROVE_OPEN_JS = String.raw`
${/* --- What stays open under the amount and the payee ------------------------------------------------------------------ */""}
const AV_PAYS=['invoice_payment','supplier_payment','bank_file_payment'];
${/* The fields that change nothing about what leaves or who gets it, each with the only value it is expected to have. A */""}
${/* field that is not here, or has another value, stays open under its own name. t: the terms the field is in, top: the whole. */""}
const AV_HEX=/^[0-9a-f]{64}$/,AV_ID=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/,AV_TIME=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const avDigits=(s)=>String(s).replace(/\D/g,'');
const avNo=(t)=>{const no=typeof t.invoice_no==='string'?t.invoice_no:'',end=' \u00B7 '+t.vendor;return t.vendor&&no.endsWith(end)?no.slice(0,-end.length):no};
const AV_ALWAYS=[[/^schema$/,(v)=>/^kit11\.approval-terms\/v[1-9]$/.test(v)],[/^tenant$/,(v)=>/^[0-9a-f]{32}$/.test(v)],[/^policy_version$/,(v)=>AV_HEX.test(v)],
  [/^proposal_id$/,(v)=>AV_ID.test(v)]];
const AV_USUAL=[...AV_ALWAYS,[/^kind$/,(v)=>AV_PAYS.includes(v)||v==='payment_batch'],
  [/^expires_at$/,(v,t,top)=>t!==top&&v===top.expires_at],[/^attempt$/,(v)=>v==='1'],
  [/^conversion\.valid_to$/,(v,t)=>AV_TIME.test(v)&&AV_TIME.test(t.expires_at)&&Date.parse(v)>=Date.parse(t.expires_at)],
  [/^(beneficiary_id|creditor\.beneficiary_id|transfer_request_id|conversion\.(request_id|quote_id)|platform_fee\.request_id)$/,(v)=>AV_ID.test(v)],[/^platform_fee\.bps$/,(v)=>/^\d{1,4}$/.test(v)],
  [/^(balances_before|balances_after|floors|after)\.\w+$/,(v)=>avAmountOk(v)],
  [/^evidence\[0\]\.type$/,(v)=>v==='invoice'],[/^evidence\[0\]\.ref$/,(v,t)=>v===t.invoice_no],[/^evidence\[0\]\.sha256$/,(v)=>AV_HEX.test(v)],[/^creditor\.iban_sha256$/,(v)=>AV_HEX.test(v)],
  [/^vendor$/,(v,t)=>v===(t.beneficiary_name||(t.creditor||{}).name)],[/^reference$/,(v,t)=>v===avNo(t)],[/^document_currency$/,(v,t)=>v===t.currency],
  [/^document_total_line$/,(v,t)=>avAmountOk(t.amount)&&(v.match(/\d[\d., ]*/g)||[]).some((n)=>avDigits(n)===avDigits(t.amount))],
  [/^reason$/,(v)=>v==='goods_purchased'||v==='professional_business_services'],[/^source$/,(v)=>v==='payables_inbox'],[/^rail$/,(v)=>v==='bank_file'],[/^format$/,(v)=>/^pain\.001\.001\.\d{2}$/.test(v)],
  [/^payee_check\.result$/,(v)=>v==='match'],[/^payee_check\.checked_at$/,(v)=>AV_TIME.test(v)],[/^payee_check\.provider_ref$/,(v)=>AV_ID.test(v)],[/^payee_check\.name_returned$/,(v,t)=>v===(t.creditor||{}).name]];
${/* Two are no text: test money is true, and no exchange, no fee and no clearing are null. */""}
const avQuiet=(list,k,v,t,top)=>typeof v==='string'?!avFlags(v).length&&list.some(([r,ok])=>r.test(k)&&ok(v,t,top)===true):v===true?k==='test_money':v===null&&list===AV_USUAL&&/^(conversion|platform_fee|clearing)$/.test(k);
${/* One payment's own rows in words: {k: the words' key for its name, text or say: [key, what fills it] or day, paths}. */""}
${/* A value that is not in its plain form makes no row: it is listed raw. */""}
function avWorded(t,lang){const out=[],s=(k)=>{const v=k.split('.').reduce((o,x)=>o&&typeof o==='object'?o[x]:undefined,t);return typeof v==='string'&&v.trim()&&!avFlags(v).length?v:null},put=(k,paths,x)=>out.push({k,paths,...x});
  if(s('invoice_no'))put('av.invoice',['invoice_no'],{text:avNo(t)});
  const payee=s('beneficiary_name')||s('creditor.name');if(s('vendor')&&s('vendor')!==payee)put('av.vendor',['vendor'],{text:t.vendor});
  if(s('reference')&&t.reference!==avNo(t))put('av.reference',['reference'],{text:t.reference});
  if(s('debtor.name')&&s('debtor.iban')&&s('debtor.bic'))put('av.o.from',['debtor.name','debtor.iban','debtor.bic'],{text:t.debtor.name+', '+avAccount('account',t.debtor.iban).text+', '+t.debtor.bic});
  const c=t.conversion,sell=c&&avAmount(c.sell_currency,c.sell_amount,lang),buy=c&&avAmount(c.buy_currency,c.buy_amount,lang);
  if(sell&&buy&&/^\d{1,6}(\.\d{1,8})?$/.test(c.client_rate))put('av.o.exchange',['sell_currency','sell_amount','buy_currency','buy_amount','client_rate'].map((x)=>'conversion.'+x),{say:['av.o.exchanged',{sell,buy,rate:lang==='nl'?c.client_rate.replace('.',','):c.client_rate}]});
  for(const k of ['fee_max','fee_reserve']){const most=avAmount(t.currency,t[k],lang);if(most)put('av.o.costs',[k],{text:most})}
  const fee=t.platform_fee&&avAmount(t.platform_fee.currency,t.platform_fee.amount,lang);if(fee&&s('platform_fee.to_account'))put('av.o.fee',['platform_fee.amount','platform_fee.currency','platform_fee.to_account'],{say:['av.o.fee_to',{amount:fee,account:t.platform_fee.to_account}]});
  const bic=s('bic')?'bic':s('creditor.bic')?'creditor.bic':null,way=[s('method')?'method':null,s('clearing')?'clearing':null].filter(Boolean);
  if(way.length||bic)put('av.o.way',[...way,...(bic?[bic]:[])],{say:[bic?way.length?'av.o.way_bic':'av.o.bic':'av.o.way_only',{way:way.map((k)=>s(k)).join(', '),bic:bic?s(bic):''}]});
  if(/^\d{4}-\d{2}-\d{2}$/.test(t.requested_execution_date))put('av.o.pay_on',['requested_execution_date'],{day:t.requested_execution_date});
  return out}
${/* What stays open: {rows, lines}. rows: in words first, then every field left over under its own name (raw: its path). */""}
${/* A batch: what is the same for all its payments once (each), what differs with its payment (lines, by number). */""}
function avOpen(t,m,lang){const ls=Array.isArray(t.lines)?t.lines:[],termsOf=(i)=>{const x=ls[i]&&ls[i].terms;return x&&typeof x==='object'?x:{}};const seen=new Set(m.shown.map((x)=>x.path)),rows=[],lines=[],see=(at,r)=>{const paths=r.paths.map((p)=>at+p);for(const p of paths)seen.add(p);return {...r,paths}};
  if(AV_PAYS.includes(m.kind))for(const r of avWorded(t,lang))rows.push(see('',r));
  if(m.batch){const all=ls.map((l,i)=>avWorded(termsOf(i),lang).filter((r)=>r.k!=='av.invoice')),id=(r)=>JSON.stringify([r.k,r.text,r.say,r.day]),same=(r)=>all.length>1&&all.every((ls)=>ls.some((x)=>id(x)===id(r)));
    all.forEach((ls,i)=>{const at='lines['+i+'].terms.';for(const k of ['invoice_no','currency','platform_fee.amount','platform_fee.currency'])if(k!=='platform_fee.amount'&&k!=='platform_fee.currency'||m.batch.lines[i].fee)seen.add(at+k);
      lines.push([]);for(const r of ls){const x=see(at,r);if(!same(r))lines[i].push(x);else if(!i)rows.push({...x,each:true})}})}
  if(typeof t.expires_at==='string'&&AV_TIME.test(t.expires_at)){seen.add('expires_at');rows.push({k:'av.o.until',paths:['expires_at'],time:t.expires_at})}
  const list=AV_PAYS.includes(m.kind)||m.batch?AV_USUAL:AV_ALWAYS;
  for(const r of m.rows){if(seen.has(r.path))continue;const at=/^lines\[(\d+)\]\.(?:(terms)\.)?(.+)$/.exec(r.path);
    if(m.batch&&at&&!at[2]){if(at[3]==='proposal_id'&&typeof r.raw==='string'&&AV_ID.test(r.raw)||at[3]==='kind'&&AV_PAYS.includes(r.raw)||at[3]==='terms_sha256'&&AV_HEX.test(r.raw))continue}
    else if(m.batch&&at?avQuiet(list,at[3],r.raw,termsOf(at[1]),t):avQuiet(list,r.path,r.raw,t,t)||m.batch&&r.path==='count'&&r.raw===String(ls.length))continue;
    rows.push({raw:r.path,paths:[r.path],text:avVisible(r.value)})}
  return {rows,lines}}
`;

/** The page's flow: plain script over the DOM, the terms read above, and the console's own passkey ceremonies. */
const APPROVE_VIEW_JS = String.raw`
const CFG=JSON.parse(document.querySelector('meta[name="purser-approve"]').content);
const CAT=JSON.parse(document.getElementById('av-words').textContent);
const LANG=(()=>{let p=null;try{p=localStorage.getItem('purser.cloud.language')}catch(e){}if(p==='nl'||p==='en')return p;return /^nl\b/i.test(navigator.language||'')?'nl':'en'})();
document.documentElement.lang=LANG;
const W=CAT[LANG];
function t(k,v){const s=W[k]!==undefined?W[k]:(CAT.en[k]!==undefined?CAT.en[k]:k);return s.replace(/\{(\w+)\}/g,(_,x)=>v&&v[x]!==undefined?String(v[x]):'{'+x+'}')}
${/* The one Trusted Types policy: no HTML, no script text; the only script URL is the post-quantum leg's worker. */""}
try{if(window.trustedTypes)trustedTypes.createPolicy('default',{createHTML:()=>null,createScript:()=>null,createScriptURL:(u)=>u===CFG.worker?u:null})}catch(e){}
function el(tag,cls,kids){const e=document.createElement(tag);if(cls)e.className=cls;
  for(const k of [].concat(kids===undefined?[]:kids))if(k!==null&&k!==undefined&&k!==false)e.append(typeof k==='string'?document.createTextNode(k):k);return e}
const note=(text,tone)=>{const n=el('p','note '+(tone||'info'),text);if(tone==='bad')n.setAttribute('role','alert');return n};
const btn=(text,cls)=>{const b=el('button',cls||'',text);b.type='button';return b};
class Expired extends Error{}
` + BROWSER_MARK_JS + String.raw`
const b64u=(buf)=>{let s='';for(const b of new Uint8Array(buf))s+=String.fromCharCode(b);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
const fromB64u=(s)=>{const n=s.replace(/-/g,'+').replace(/_/g,'/');const bin=atob(n+'==='.slice((n.length+3)%4));return Uint8Array.from(bin,(c)=>c.charCodeAt(0))};
${/* The console's session, in this tab only (cloud/src/console.ts KEY). This page adds to it only what the console would: a */""}
${/* fresh passkey check, and, when it ended, which approval to come back to. */""}
const KEPT=(()=>{try{const s=JSON.parse(sessionStorage.getItem('purser.cloud.session')||'null');return s&&typeof s==='object'?s:null}catch(e){return null}})();
const SESSION=KEPT&&KEPT.exp>Date.now()&&!KEPT.guest?KEPT:null;
async function api(path,o){o=o||{};const headers={authorization:'Bearer '+SESSION.token};if(o.body!==undefined)headers['content-type']='application/json';
  ${/* The fresh passkey check of this session (cloud/src/stepUp.ts), while it lasts. */""}
  if(SESSION.up&&SESSION.up.exp>Date.now())headers['x-purser-step-up']=SESSION.up.token;if(path.endsWith('/approve'))headers['x-purser-browser']=brMark();
  ${/* No answer at all, or one cut off on the way: a TypeError, by which a lost approval is known (./approvalAnswer.ts answerLost). */""}
  const r=await fetch(path,{method:o.method||'GET',headers,body:o.body===undefined?undefined:JSON.stringify(o.body),cache:'no-store'}).catch(()=>{throw new TypeError(t('cs.no_answer'))});
  ${/* A passkey the check did not take is a 401 too (o.check): the session itself still stands, or its next request says so. */""}
  if(r.status===401&&!o.check)throw new Expired('signed out');
  const j=await r.json().catch(()=>{if(r.ok)throw new TypeError(t('cs.no_answer'));return {error:r.statusText}});
  if(!r.ok){const e=new Error(j.error||j.message||r.statusText);e.status=r.status;e.code=j.code;e.body=j;throw e}return j}
const engineCall=api;const engineStale=()=>{};
const credOf=(c,response)=>({id:c.id,rawId:b64u(c.rawId),type:c.type,response,clientExtensionResults:noPrfResults(c.getClientExtensionResults()),...(c.authenticatorAttachment?{authenticatorAttachment:c.authenticatorAttachment}:{})});
const signedOf=(c)=>{const r=c.response;return credOf(c,{clientDataJSON:b64u(r.clientDataJSON),authenticatorData:b64u(r.authenticatorData),signature:b64u(r.signature),...(r.userHandle?{userHandle:b64u(r.userHandle)}:{})})};
function myAllow(eng,mine){const ks=(eng&&eng.my_passkeys)||[];const ok=ks.filter((k)=>!k.cooling_until&&!k.model_stopped);const use=ok.length?ok:ks.length?ks:mine?[mine]:[];return use.map((k)=>({type:'public-key',id:fromB64u(k.credential_id)}))}
__SPC__
__PQ__
__TERMS__
__EVERYONE__
const PID=(()=>{const m=/^\/approve\/([A-Za-z0-9_-]{1,64})$/.exec(location.pathname);return m?m[1]:null})();
const main=document.getElementById('av');
const status=el('div','said');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
const back=()=>{const a=el('a','back',t('av.back'));a.href='/#/invoices';return a};
const proposalPath='/v1/engine/proposals/'+encodeURIComponent(PID||'');
const readAgain=async()=>(await api(proposalPath)).proposal;
${/* Signed out, or the session ended (over): one way on, the sign-in, which then opens this approval again. Only its path is */""}
${/* kept, in this tab, and the console opens it only when it is one (./sessionWarn.ts returnAfterSignIn). A dead session goes. */""}
function toSignIn(over){
  try{sessionStorage.setItem('purser.cloud.return',JSON.stringify({path:'/approve/'+PID,slug:KEPT&&!KEPT.guest&&typeof KEPT.slug==='string'&&KEPT.slug?KEPT.slug:'*',at:Date.now()}));if(KEPT&&!KEPT.guest)sessionStorage.removeItem('purser.cloud.session')}catch(e){}
  const a=el('a','primary',afw('login_go'));a.href='/#/sign-in';a.id='av-login';return [note(afw(over?'ended':'login'),'info'),a]}
${/* The passkey signs a server's challenge under the sign-in tag (console.ts signInCh), never an approval's: it signs no payment. */""}
const checkCh=async(s)=>{const tag=new TextEncoder().encode('purser/signin/v1'),n=fromB64u(s),u=new Uint8Array(tag.length+n.length);u.set(tag,0);u.set(n,tag.length);return new Uint8Array(await crypto.subtle.digest('SHA-256',u))};
async function stepUp(){
  const ch=await api('/v1/auth/step-up/start',{method:'POST'});
  const c=await navigator.credentials.get({publicKey:{challenge:await checkCh(ch.challenge),rpId:CFG.rpId,userVerification:'required',timeout:60000}});
  const r=await api('/v1/auth/step-up',{method:'POST',check:true,body:{challenge_id:ch.challenge_id,credential_id:b64u(c.rawId),assertion:{authenticatorData:b64u(c.response.authenticatorData),clientDataJSON:b64u(c.response.clientDataJSON),signature:b64u(c.response.signature)}}});
  if(r.session){SESSION.token=r.session;SESSION.exp=Date.now()+r.session_expires_in*1000-5000}
  SESSION.up={token:r.step_up,exp:Date.now()+r.expires_in*1000-5000};try{sessionStorage.setItem('purser.cloud.session',JSON.stringify(SESSION))}catch(e){}}
function draw(kids){main.replaceChildren(...kids.filter(Boolean))}
${/* The page is no live region (it would be read out whole at every change): why it shows no payment is said here. */""}
const drawWhy=(text,tone)=>{draw([note(text,tone),back()]);if(tone!=='bad')sayOnce(text)};
keepFocus(main);
const stamp=(iso)=>{const d=new Date(iso);return isNaN(d)?String(iso):d.toLocaleString(LANG==='nl'?'nl-NL':'en-GB',{dateStyle:'medium',timeStyle:'short'})};
${/* The top of the screen: the amount (big, in the person's language, the signed decimal beside it), then the payee. */""}
function headline(m,signed){
  const parts=[];
  const at=(e,path,role)=>{e.dataset.path=path;e.dataset.role=role;return e};
  for(const a of m.amounts){const cur=avVisible(String(a.currency)),big=at(el('p','amount',[at(el('span','',cur),a.currency_path,'currency'),(a.display||cur+' '+avVisible(String(a.value))).slice(cur.length)]),a.path,'amount');if(m.amounts.indexOf(a)===0)big.id='av-amount';
    ${/* Said in words beside it (a paragraph takes no aria-label: readers drop it), the figure itself for the eye. */""}
    const words=a.display&&sayAmount(a.currency,a.value,LANG);if(words)big.setAttribute('aria-hidden','true');
    parts.push(el('div','amt',[el('p','k',m.amounts.length>1||m.lines?t('av.total'):t('av.amount')),big,words?el('p','vh',words):null]))}
  if(m.lines)parts.push(el('p','who',t('av.payments',{n:m.lines})));
  if(m.changes&&!m.amounts.length)parts.push(el('p','who',t('av.policy',{n:m.changes})));
  if(m.payee){const who=at(el('p','who',m.payee.visible),m.payee.path,'payee');who.id='av-payee';who.dir='auto';
    const acct=m.account?at(el('code','',[m.account.text.slice(0,m.account.tail),m.account.tail<m.account.text.length?el('b','',m.account.text.slice(m.account.tail)):null]),m.account.path,'account'):null;
    const said=acct?sayAccount(m.account.text,LANG):null;if(said)acct.setAttribute('aria-hidden','true');
    parts.push(el('div','pay',[el('p','k',t('av.payee')),who,acct?el('p','acct',[el('span','',t('av.account')+' '),acct,said?el('span','vh',said.say):null]):null]))}
  if(m.open.rows.length){const dl=el('dl','open',m.open.rows.map(openRow));dl.id='av-open';parts.push(dl)}
  const g=el('div','ring'+(signed?' on':''));g.setAttribute('aria-hidden','true');
  return el('section','head',[el('div','top',[signed===null?null:g,el('div','',[signed===null?null:el('p','is',t(signed?'av.ring_yes':'av.ring_no')),m.test_money?el('p','badge',t('av.test_money')):null])]),...parts])}
${/* The ring closes when the engine says approved, never at the press. */""}
const ringOn=()=>{const g=document.querySelector('.ring');if(g){g.classList.add('on');document.querySelector('.is').textContent=t('av.ring_yes')}};
${/* One open row: its name in words (or, for a field left over, the name it is signed under) and its value. */""}
const openText=(r)=>(r.time?stamp(r.time):r.day?sayDay(r.day,LANG):r.say?t(...r.say):r.text)+(r.each?' '+t('av.o.each'):'');
const openRow=(r)=>{const dd=el('dd','',openText(r));dd.dir='auto';const row=el('div',r.raw?'left':'',[el('dt','',r.raw?[LABELS[r.raw]?t(LABELS[r.raw])+' ':null,el('code','path',r.raw)]:t(r.k)),dd]);row.dataset.paths=r.paths.join(' ');return row};
const LABELS={amount:'av.amount',currency:'av.currency',beneficiary_name:'av.payee',account:'av.account',iban_last4:'av.account',invoice_no:'av.invoice',vendor:'av.vendor',expires_at:'av.expires',kind:'av.kind',reference:'av.reference',tenant:'av.tenant',policy_version:'av.policy_version',attempt:'av.attempt'};
${/* Every signed field: its name as signed, what it is called here, and its value with anything hidden made visible. */""}
function termsList(m){const dl=el('dl','terms');dl.id='av-terms';
  for(const r of m.rows){const name=el('dt','',[LABELS[r.path]?el('span','lbl',t(LABELS[r.path])):null,el('code','path',r.path)]);
    const val=el('dd',r.flags&&r.flags.length?'odd':'',avVisible(r.value));val.dir='auto';
    const row=el('div','row',[name,val]);row.dataset.path=r.path;dl.append(row)}
  return dl}
${/* On opening, only what the payment is (its first two sentences) is said by itself. */""}
let told=false;
async function start(){
  if(!PID)return drawWhy(t('av.not_found'),'bad');
  ${/* Why there is only a sign-in is said, as above: the page is no live region. */""}
  const goSignIn=(over)=>{draw([...toSignIn(over),back()]);sayOnce(afw(over?'ended':'login'))};
  if(!SESSION)return goSignIn(!!KEPT&&!KEPT.guest);
  draw([el('p','muted',t('av.loading'))]);
  let p,v,eng,me;
  try{[p,v,eng,me]=await Promise.all([readAgain(),api(proposalPath+'/terms'),api('/v1/engine'),api('/v1/me')])}
  catch(e){return e instanceof Expired?goSignIn(true):drawWhy(e.message,'bad')}
  const check=await avCheck(v,p);
  if(!check.ok)return drawWhy(t('av.mismatch',{why:t('av.why.'+check.why)}),'bad');
  const m=avModel(check.terms,LANG);m.open=avOpen(check.terms,m,LANG);
  if(m.batch&&!(await avLinesHashed(check.terms)))m.blocked.push('batch_line');
  ${/* EU AI Act Art. 50, the pilot agreement: the details came from a model's reading; said before the terms, never in them. */""}
  const ai=p.read_by_ai?note(t('av.ai'),'info'):null;if(ai){ai.id='av-ai';ai.setAttribute('data-ai-generated','true')}
  ${/* Each line of a batch with what the engine warns about for it: its own terms' reading, never the engine's figures. */""}
  const sent=(factsIn(p,LANG).batch_card||{}).lines||[];
  if(m.batch)m.batch.lines.forEach((l,i)=>{l.warnings=(sent.find((x)=>x.id===l.id)||{}).warnings||[];l.more=m.open.lines[i].map((r)=>t(r.k)+': '+openText(r))});
  const every=m.batch?el('section','head',[el('h2','',t('av.payments_h')),batchLines(m.batch,LANG,p,(me.scopes||[]).includes('approve'))]):null;if(every)every.id='av-batch';
  ${/* A kind whose amount or payee is not in the fields read above (a policy change, a new supplier): what the engine reads in it, in words. */""}
  const facts=factsIn(p,LANG).facts||[];
  const inWords=!m.batch&&(!m.amounts.length||!m.payee)&&facts.length?el('section','head',[el('h2','',t('av.facts_h')),...facts.map(([k,x])=>el('div','fact',[el('p','k',avVisible(k)),el('p','',avVisible(x))]))]):null;if(inWords)inWords.id='av-facts';
  ${/* The engine's own answer too, for a batch as for any other: what it found wrong is said, and there is no button. */""}
  const unseen=noSign(p,LANG);
  ${/* Signed only when this person did; a payment that no longer waits says what became of it below, and gets no ring. */""}
  const kids=[headline(m,p.status==='PENDING_APPROVAL'?signedByMe(p,((eng&&eng.my_passkeys)||[]).map((k)=>k.credential_id)):null),ai];
  for(const w of m.warnings)kids.push(note(t('av.w.'+w),'warn'));
  if(m.odd.length)kids.push(note(t('av.w.fields',{paths:m.odd.join(', ')}),'warn'));
  for(const w of warningsOf(p,LANG))kids.push(note(w,'warn'));
  const ids=((eng&&eng.my_passkeys)||[]).map((k)=>k.credential_id);if(p.second_key)kids.push(note(keyWords(p,ids),'warn'));
  kids.push(every||inWords);
  kids.push(el('details','exact-terms',[el('summary','',t('av.all_fields',{n:m.rows.length})),el('p','sub',t('av.terms_sub')),termsList(m),
    el('p','hash',[el('span','k',t('av.hash')),el('code','',check.hash)]),el('p','fine ok',t('av.checked'))]));
  const act=el('section','act');
  ${/* Approved, and in its waiting time or held for the alert channel (until: when it ends, if the answer said it; else the */""}
  ${/* engine's list). The same words after the signature, after a lost answer and on a page opened again. Null: neither. */""}
  ${/* Asked again while it is being told. A line of a signed batch waits with its batch. */""}
  const waitsNote=async(until,id)=>{const now=await api('/v1/engine').catch(()=>null),w=(now&&now.cancel_window)||{},of=(l)=>(l||[]).find((x)=>x.proposal_id===(id||PID)),h=of(w.held),at=until||(of(w.waiting)||{}).not_before;
    if(!h&&!at)return null;
    return {again:!!h&&h.state!=='held',note:h&&h.state==='held'?note(heldText(h.reason),'warn'):h?note(t('cs.eng.telling'),'info'):goesNever(now,at)?note(goesNever(now,at),'warn'):note(t('av.waits',{when:stamp(at)}),'ok')}};
  const showWaits=async(until,id,put)=>{const look=async(n)=>{const x=await waitsNote(until,id);if(!x||n>1&&!act.isConnected)return !!x;
      put(x.note);if(x.again&&n<8)setTimeout(()=>look(n+1),n<4?1500:4000);return true};
    return look(1)};
  ${/* The line is a status already: an alert inside it would be said twice. */""}
  const say=(n)=>{n.removeAttribute('role');status.replaceChildren(n)};
  const mine=eng&&eng.my_passkey;
  ${/* Not waiting any more: where it stands, so a reload after a signature is told the same as the page that signed. */""}
  if(p.status!=='PENDING_APPROVAL'){const x=afterState(p,null,p.kind),lines=el('div','',afterLines(x,'',p.kind).map(([w,tone])=>note(w,tone)));act.append(lines,el('p','fine',t('av.not_waiting',{status:p.status})));
    if(x.key==='approved')await showWaits(null,p.batch,(n)=>lines.replaceChildren(n))}
  ${/* One payment of a batch that waits: signed or cancelled as one, on the batch's own screen (the engine takes no signature on it here). */""}
  else if(p.in_batch){const to=el('a','back',t('av.open_batch',{id:p.in_batch}));to.href='/approve/'+encodeURIComponent(p.in_batch);act.append(note(t('av.in_batch',{id:p.in_batch}),'info'),to)}
  ${/* An amount and a payee are in view before anything that pays is signed, whatever its kind (./batchCard.ts). */""}
  else if(m.blocked.length||unseen){if(m.blocked.length)act.append(note(t('av.blocked',{why:m.blocked.map((b)=>t('av.b.'+b)).join('; ')}),'bad'));if(unseen)act.append(note(unseen,'bad'))}
  ${/* Held as a possible copy of another supplier's invoice: the engine takes no signature on it (409 copy_held). */""}
  else if(p.copy_held)act.append(note(t('av.copy_held'),'bad'));
  ${/* A bill its supplier collects itself (409 supplier_collects). */""}
  else if(p.supplier_collects)act.append(note(t('av.supplier_collects'),'bad'));
  ${/* The account in it is not the one on file now (409 account_differs). */""}
  else if(p.account_differs)act.append(note(t('av.account_differs'),'bad'));
  ${/* An earlier payment of the same invoice is out (./billState.ts): signing this one could pay it twice. */""}
  else if(earlierOn(p)==='out')act.append(earlierNote(p,'out',LANG));
  else if(!(me.scopes||[]).includes('approve')&&me.raises_to&&(me.raises_to.scopes||[]).includes('approve'))act.append(note(t('av.account_only'),'info'));
  else if(!(me.scopes||[]).includes('approve'))act.append(note(t(...avNotYou(me)),'info'));
  else if(!(window.PublicKeyCredential&&navigator.credentials))act.append(note(t('av.no_webauthn'),'bad'));
  else if(!mine)act.append(note(t('av.no_passkey'),'warn'));
  ${/* This person signed already and a second one signs next (four eyes): nothing more to press here. */""}
  else if(signedByMe(p,ids)){const done=note(t('av.signed_first'),'info');done.id='av-signed';act.append(done)}
  else{
    const keyNext=keyStep(p,ids)==='mine';
    const words=keyNext?t('av.touch_key'):m.amounts.length===1&&m.amounts[0].display?t('av.approve',{amount:m.amounts[0].display}):t('av.approve_plain');
    const b=btn(words,'primary');b.id='av-approve';
    ${/* The challenge this page derived itself: never one the server handed it (they are equal, or nothing was offered). */""}
    const signed=Object.assign({},p,{challenge:check.challenge,terms_sha256:check.hash});
    ${/* What was signed and not taken yet (the server wants the fresh check first): kept on this page only, so a check that */""}
    ${/* was stopped does not cost a second signature. A changed proposal draws the page again, and it is gone. */""}
    let kept=null;
    const send=async()=>{const post=()=>api(proposalPath+'/approve',{method:'POST',body:kept});
      try{return await post()}
      catch(e){if(!(e.status===403&&e.code==='step_up_required'))throw e;
        say(note(afw('step'),'info'));
        ${/* Only this check failed: the signature is still good for the next press. */""}
        try{await stepUp()}catch(e){if(e instanceof Expired)throw e;throw Object.assign(new Error((e&&e.status&&e.status<500?e.message+'. ':'')+afw('step_stopped')),{name:'StepStopped'})}
        status.replaceChildren();return post()}};
    ${/* What became of it: the state first (./afterSign.ts), then who signed. s: the engine's settled, or null. */""}
    const tell=async(q,s,head,signed)=>{const x=afterState(q,s,p.kind),put=(...notes)=>act.replaceChildren(...(head?[note(head,'info')]:[]),...notes,back());
      if(x.key!=='approved'||!(await showWaits(null,q.batch,put)))put(...afterLines(x,signed,p.kind).map(([w,tone])=>note(w,tone)));
      status.replaceChildren()};
    b.onclick=async()=>{if(b.disabled)return;b.disabled=true;b.textContent=t('av.working');status.replaceChildren();
      try{
        const allow=keyNext?keyIds(p,eng).map((id)=>({type:'public-key',id:fromB64u(id)})):myAllow(eng,mine);
        if(keyNext&&!allow.length)throw new Error(t('cs.sec.no_key'));
        const other=await timingChanged(p,readAgain);
        if(other){const now=await api('/v1/engine').catch(()=>eng);await start();say(note(changedWords(p,other,now),'warn'));return}
        const moved=await what.again();if(moved){say(note(moved,'warn'));return}
        if(!kept){await pqWraps();const legged=!keyNext&&allow.some((a)=>!!pqLegOf(b64u(a.id)));
          const c=await approvalCredential(signed,allow,keyNext||legged,pqExt());
          kept=await approvalBody(c,signed)}
        const x=await sendApproval({send,read:readAgain,wait:(ms)=>new Promise((ok)=>setTimeout(ok,ms)),quiet:(e)=>e instanceof Expired,
          checking:(why)=>say(note(t(why==='lost'?'cs.eng.lost_check':'cs.eng.already_check'),'info'))});
        kept=null;
        if(!x.answer){const q=x.proposal;
          ${/* It still waits: for a colleague or a second key after this signature (the page draws that), or it never arrived. */""}
          if(q&&q.status==='PENDING_APPROVAL'&&(signedByMe(q,ids)||keyStep(q,ids)!==keyStep(p,ids))){status.replaceChildren();await start();return}
          if(q&&q.status==='PENDING_APPROVAL'||x.why==='already'&&!q){const w=whereWords(x,t);say(note(w.text,w.tone));return}
          if(!q){const w=whereWords(x,t);act.replaceChildren(note(w.text,'warn'),back());return}
          await tell(q,null,x.why==='lost'?t('cs.eng.lost_head'):['APPROVED','EXECUTING','EXECUTED','FAILED'].includes(q.status)?t('cs.eng.already_head'):'','');return}
        const r=x.answer;
        if(r.status==='second_key'){say(note(r.message,'warn'));setTimeout(start,800);return}
        if(r.status!=='approved'){say(note(r.code==='pq_key_missing'?t('cs.pq.lost_here'):r.code==='account_differs'?t('av.account_differs'):/cannot tell at which bank/.test(r.message)?t('av.bank_unknown'):r.message,r.status==='cosigned'?'info':'bad'));if(r.status==='cosigned')b.remove();return}
        ringOn();
        ${/* At once: the payment ran, or did not. The proposal is read again, and what cannot be read is not guessed. */""}
        if(!r.cooldown_until){const q=await readAgain().catch(()=>null),when={when:stamp(new Date().toISOString())};
          await tell(q,r.settled||null,'',MOVES_NOTHING.includes(p.kind)?afw('signed',when):t('cs.eng.you_signed',when));return}
        ${/* In its waiting time: told to a channel, still being told, or held because no channel was reached (./consoleHeld.ts). */""}
        await showWaits(r.cooldown_until,null,(n)=>act.replaceChildren(n,back()));status.replaceChildren()}
      catch(e){if(e instanceof Expired){act.replaceChildren(...toSignIn(true),back());return}
        if(!e||e.name!=='StepStopped')kept=null;
        say(note(e&&(e.name==='NotAllowedError'||e.name==='AbortError')?t('cs.eng.cancelled'):e&&e.body&&e.body.message?e.body.message:(e&&e.message)||String(e),e&&e.name==='StepStopped'?'info':'bad'))}
      finally{if(b.isConnected){b.disabled=false;b.textContent=words}}};
    if(p.practice_now)act.append(note(t('cs.eng.practice_now'),'info'));
    else if(WAITS_KINDS.includes(p.kind)&&eng.cancel_window&&eng.cancel_window.minutes>0&&eng.alert_channels===0)act.append(note(t('cs.eng.no_channel'),'info'));
    ${/* The supplier's whole account on file, beside the payee: it is not signed, and is shown only when it ends as the terms do. */""}
    const at=m.batch?[...every.querySelectorAll('.bt-line')]:m.account?[...kids[0].querySelectorAll('.pay')]:[];
    const what=signSay(check.terms,b,{h:'h2',file:v.payee_on_file,frees:()=>!me.demo&&(me.scopes||[]).includes('admin'),slots:fileSlots(at),again:async()=>({terms:check.terms,file:(await api(proposalPath+'/terms')).payee_on_file})});
    act.append(what,...(earlierOn(p)?[earlierNote(p,earlierOn(p),LANG)]:[]),...(what.off?[note(what.off,'warn')]:[b]),otherWay(),el('p','fine',t('av.holder',{name:mine.label})));
    ${/* "Why Face ID?" (16 Dec 2026): what the signature is for and what it covers, closed so the terms stay first. */""}
    act.append(el('details','why',[el('summary','',t('cs.eng.why_h')),el('ul','',[el('li','',t('cs.eng.why_1')),el('li','',t('cs.eng.why_2')),el('li','',t('cs.eng.why_3'))])]));
  }
  act.append(status,back());
  kids.push(act);
  draw(kids);
  if(!told){told=true;easyFor(me.user&&me.user.id);const s=sayTerms(check.terms,LANG).slice(0,2).map((x)=>x.say).join(' ');if(s)sayOnce(s)}
  document.getElementById('av-amount')&&document.title&&(document.title=t('av.title')+' \u00B7 '+(m.amounts[0]&&m.amounts[0].display||PID));
}
start();
`;

/** The page's own look: one column, phone first, light and dark; nothing loaded but the console's font. */
const { light: L, dark: D } = PALETTE;
const APPROVE_VIEW_CSS = `
@font-face{font-family:"Mona Sans";src:url(/assets/mona-sans.woff2) format("woff2");font-weight:200 900;font-stretch:75% 125%;font-display:swap}
:root{--bg:${L.bg};--card:${L.surface};--raise:${L.sunken};--ink:${L.text};--sub:${L.muted};--line:${L.border};--brand:${L.accent};--brand-ink:${L["on-accent"]};--warn-bg:${L.sunken};--warn:${L.warn};--bad-bg:${L.sunken};--bad:${L.warn};--ok-bg:${L.sunken};--ok:${L.text};--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root{--bg:${D.bg};--card:${D.surface};--raise:${D.sunken};--ink:${D.text};--sub:${D.muted};--line:${D.border};--brand:${D.accent};--brand-ink:${D["on-accent"]};--warn-bg:${D.sunken};--warn:${D.warn};--bad-bg:${D.sunken};--bad:${D.warn};--ok-bg:${D.sunken};--ok:${D.text}}}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 "Mona Sans",system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-text-size-adjust:100%}
.bar{display:flex;align-items:center;gap:8px;max-width:560px;margin:0 auto;padding:20px 16px 4px;font-size:18px;font-weight:600}
.bar .sub{font-weight:400;color:var(--sub);font-size:15px;line-height:1.35;margin:0}
.vh{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
main{max-width:560px;margin:0 auto;padding:16px 16px 40px}
.head{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:22px;margin:0 0 12px}
.k{margin:0;color:var(--sub);font-size:15px}
.amount{margin:2px 0 0;font:700 36px/1.1 "Mona Sans",system-ui,sans-serif;font-stretch:112%;letter-spacing:-.04em;overflow-wrap:anywhere}
.amt{margin:0 0 14px}
.open{margin:16px 0 0}.open>div{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 16px;padding:9px 0;border-top:1px solid var(--line);font-size:16px}.open dt{color:var(--sub)}.open dd{margin:0;overflow-wrap:anywhere;min-width:0}.open .left dt{color:var(--ink)}.open .left dd{color:var(--warn);font-weight:600}
.who{margin:2px 0 0;font-size:20px;line-height:1.25;font-weight:600;overflow-wrap:anywhere}
.acct{margin:4px 0 0;color:var(--sub)}
.fact{padding:8px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}.fact p{margin:0}
.badge{margin:2px 0 0;color:var(--sub);font-size:15px}
.top{display:flex;align-items:center;gap:16px;margin:0 0 20px}.is{margin:0;font-weight:600}
.ring{flex:none;width:72px;height:72px;border-radius:50%;background:var(--sub);opacity:.55;-webkit-mask:radial-gradient(circle,#0000 15px,#000 16px),repeating-radial-gradient(circle,#000 0 1px,#0000 1.7px 4px);-webkit-mask-composite:source-in;mask:radial-gradient(circle,#0000 15px,#000 16px),repeating-radial-gradient(circle,#000 0 1px,#0000 1.7px 4px);mask-composite:intersect}
.ring.on{opacity:1;background:conic-gradient(#d6336c,#7c3aed,#2f54eb,#0d9488,#2f54eb,#7c3aed,#d6336c);animation:ring .7s ease-out}@keyframes ring{from{transform:rotate(-90deg) scale(.86);opacity:.3}}
code{font-family:var(--mono);font-size:.92em;overflow-wrap:anywhere}
.note{margin:8px 0;padding:12px 16px;border-radius:12px;background:var(--raise);font-size:15px}
.note.warn{background:var(--warn-bg);color:var(--warn);border-color:transparent}
.note.bad{background:var(--bad-bg);color:var(--bad);border-color:transparent}
.note.ok{background:var(--ok-bg);color:var(--ok);border-color:transparent}
.exact-terms{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:4px 22px;margin:12px 0}.exact-terms[open]{padding-bottom:18px}.exact-terms summary{min-height:48px;display:flex;align-items:center;justify-content:space-between;cursor:pointer;font-weight:600;list-style:none}.exact-terms summary::-webkit-details-marker{display:none}.exact-terms summary::after{content:"";width:8px;height:8px;margin:-4px 4px 0 0;border:solid var(--sub);border-width:0 2px 2px 0;transform:rotate(45deg)}.exact-terms[open] summary::after{margin-top:4px;transform:rotate(225deg)}
h2{font-size:18px;margin:0 0 2px}
.sub,.muted,.fine,.ev-other{color:var(--sub);font-size:15px;margin:6px 0}
.fine.ok{color:var(--ok)}
.terms{margin:12px 0 0}
.terms .row{display:block;padding:8px 0;border-top:1px solid var(--line)}
.terms dt{display:flex;flex-wrap:wrap;gap:6px;align-items:baseline;color:var(--sub);font-size:14px}
.terms dt .lbl{color:var(--ink);font-weight:600}
.terms dt .path{font-size:14px}
.terms dd{margin:2px 0 0;font-family:var(--mono);font-size:14px;overflow-wrap:anywhere;white-space:pre-wrap}
.terms dd.odd{color:var(--warn);font-weight:600}
.hash{margin:12px 0 0;padding-top:8px;border-top:1px solid var(--line)}
.hash .k{display:block}
.ev-row .ev-btn{min-height:44px;padding:8px 16px;border:1px solid var(--sub);border-radius:12px;background:var(--card);color:var(--ink);font:inherit;cursor:pointer}:root[data-easy=on]{--sub:var(--ink);--line:var(--ink)}
.act{margin:16px 0 0}details.why{margin:10px 0 0;font-size:15px}details.why summary{cursor:pointer;font-weight:500;min-height:44px;display:flex;align-items:center}details.why ul{margin:6px 0 0;padding-left:18px}details.why li{margin:4px 0;line-height:1.45}
button.primary,a.primary{display:block;box-sizing:border-box;text-align:center;text-decoration:none;width:100%;min-height:52px;padding:12px;border:0;border-radius:12px;text-wrap:balance;background:var(--ink);color:var(--bg);font:inherit;font-weight:600;font-size:16px;cursor:pointer}
button.primary:disabled{opacity:.6;cursor:progress}
button:focus-visible,a:focus-visible{outline:3px solid var(--brand);outline-offset:3px}
.back{display:inline-block;margin:14px 0 0;padding:12px 0;color:var(--ink);text-underline-offset:3px;min-height:48px}
${BATCH_CARD_CSS.trim().replace(/\n/g, "")}
${EVERYONE_CSS.trim().replace(/\n/g, "")}
@media (min-width:720px){main{padding-top:32px}.terms .row{display:grid;grid-template-columns:minmax(160px,38%) 1fr;gap:12px}.terms dd{margin:0}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;

/** The words the page carries: its own (av.*) and those of the console's passkey ceremonies it runs. */
const WORDS = (lang: "en" | "nl") =>
  Object.fromEntries(Object.entries(MESSAGES[lang]).filter(([k]) => /^(av|cs\.spc|cs\.pq)\./.test(k) || /^cs\.eng\.(cancelled|you_signed|goes_stopped|goes_frozen|goes_over|no_channel|practice_now|timing_changed|timing_waits|changed_open|not_checked|telling|held(_failed|_silent)?|why_.*|lost_.*|already_.*|where_.*)$/.test(k) || k === "cs.sec.no_key" || k === "cs.eng.owner_waits" || k === "cs.no_answer"));

/** The approval screen: one document, its words and config inline, one script under the nonce. */
export function approveViewPage(n: string, cfg: { origin: string; rpId: string }): string {
  const words = named(JSON.stringify({ en: WORDS("en"), nl: WORDS("nl") })).replace(/</g, "\\u003c");
  const meta = JSON.stringify({ origin: cfg.origin, rpId: cfg.rpId, worker: PQ_WORKER_PATH }).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const script = APPROVE_VIEW_JS.replace("__SPC__", () => SPC_JS).replace("__PQ__", () => PQ_HYBRID_JS).replace("__TERMS__", () => APPROVE_TERMS_JS + APPROVE_OPEN_JS + KEY_STEP_JS + APPROVAL_ANSWER_JS + AFTER_SIGN_JS + HELD_KEY_JS + "\n" + TIMING_JS).replace("__EVERYONE__", () => SAY_JS + EASY_JS + KEEPER_JS + READ_JS);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark"><meta name="referrer" content="no-referrer">
<meta name="purser-approve" content="${meta}">
<title>${MESSAGES.en["av.title"]} \u00B7 Purser</title>
<style nonce="${n}">${APPROVE_VIEW_CSS}</style></head><body>
<header class="bar"><span>Purser</span><span class="sub" data-t="av.trusted">${MESSAGES.en["av.trusted"]}</span><h1 class="vh" data-t="av.title">${MESSAGES.en["av.title"]}</h1></header>
<main id="av"><p class="muted">${MESSAGES.en["av.loading"]}</p></main>
<noscript><p>${MESSAGES.en["av.noscript"]}</p></noscript>
<script type="application/json" id="av-words" nonce="${n}">${words}</script>
<script type="module" nonce="${n}">${script}
for(const k of ['av.trusted','av.title']){const e=document.querySelector('[data-t="'+k+'"]');if(e)e.textContent=t(k)}</script>
</body></html>`;
}

/**
 * The approval screen's policy: its one nonce for script and style, this origin only for the API, the font and the
 * post-quantum worker, nothing framed and no frame of it, no form, no base, and Trusted Types (no HTML or script from
 * text anywhere; the only script URL is the worker's, by the page's one policy).
 */
export const approveViewCsp = (n: string) =>
  `default-src 'none'; script-src 'nonce-${n}'; style-src 'nonce-${n}'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; frame-src 'none'; manifest-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types default`;

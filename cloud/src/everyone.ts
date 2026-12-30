// Purser for everyone (24 Dec 2026): what a person who cannot see, sees badly, reads slowly or uses no mouse needs on the
// console and on the approval screen, in one module. Presentation only: nothing here changes what is signed, when the
// passkey is asked or what the server checks.
//
//   SAY_JS     the payment to be signed in short sentences, from its terms: what a screen reader says at the button, what
//              "Read it to me" speaks and what Easy reading shows are the same words. Pure; test/everyone-say.test.ts.
//   EASY_JS    the "Easy reading" switch (larger text, more contrast, no motion, the short sentences in sight), kept in
//              this browser for each person apart.
//   KEEPER_JS  the focus never falls off the page: a button that was off while it worked gets it back, a part that was
//              drawn anew hands it to its heading, and a page that opens starts at its title. And what a press led to is
//              said once.
//   READ_JS    the block at the button: those sentences, "Read it to me" (a voice of the device itself, or none) and the
//              switch.
//
// Checked in a browser by test/browser/everyone.check.ts. The words are here, in both languages.

export const EVERYONE_WORDS = {
  en: {
    pay: "You pay {amount}.", to: "To {payee}.", account: "Account: {account}.", ends: "The account ends in {last4}.",
    file: "On file for this supplier: {account}.", file_differs: "Careful: this is not the account on file for this supplier.", file_none: "The full number is not on file.", file_error: "The number on file could not be read.", file_wait: "Checking the account on file.", file_changed: "This press signed nothing. What is on file for this supplier's account has just changed. Read it again, and press again if you agree.", file_lost: "This press signed nothing. The number on file could not be read just now. Press again if you want to sign without it.", file_short: "On file: {account}",
    invoice: "For invoice {no}.", due: "The invoice asks for payment by {day}.", until: "You can sign until {time} on {day}, your time.", test: "This is test money. No real money moves.",
    press_none: "This press signed nothing.", file_batch: "Another account is on file for {name}. Do not sign this batch.", file_stops_batch: "It stops at {time}.", file_stops: "It stops at {time}.", file_batch_then: "After that you can file the others again.", file_one: "Another account is on file for {name}. Do not sign this.", file_one_then: "This invoice asks for a different account: call the supplier on a number you already have and ask for a new invoice.", undrawn: "This batch is not shown on the page, so nothing is signed. Reload the page and look at it first.", file_open: "Open this supplier", batch_one: "You sign 1 payment.", batch: "You sign {n} payments at once.", together: "Together {amount}.", line: "Payment {i}. {amount} to {payee}.",
    h: "What you sign", read: "Read it to me", stop: "Stop reading", easy: "Easy reading", no_voice: "This device has no English voice of its own. Purser does not send the payment to a voice on the internet.",
    other_face: "No Face ID? Your device then asks for a fingerprint or its PIN. ", other_way: "Another phone or a security key works too, once it holds your passkey.",
    easy_sub: "Larger text, more contrast, short sentences and no movement. Kept for you, in this browser.", skip: "Skip to the page", ending: "ending in {last4}", acts: "What you can do",
  },
  nl: {
    pay: "Je betaalt {amount}.", to: "Aan {payee}.", account: "Rekening: {account}.", ends: "De rekening eindigt op {last4}.",
    file: "Bekend van deze leverancier: {account}.", file_differs: "Let op: dit is niet de rekening die we van deze leverancier kennen.", file_none: "Het volledige nummer is niet bekend.", file_error: "Het bekende nummer kon niet worden gelezen.", file_wait: "De bekende rekening wordt nagekeken.", file_changed: "Met deze druk is niets getekend. Wat er van de rekening van deze leverancier bekend is, is zojuist veranderd. Lees het opnieuw en druk opnieuw als je akkoord bent.", file_lost: "Met deze druk is niets getekend. Het bekende nummer kon nu niet worden gelezen. Druk opnieuw als je zonder dat nummer wilt tekenen.", file_short: "Bekend: {account}",
    invoice: "Voor factuur {no}.", due: "De factuur vraagt betaling voor of op {day}.", until: "Je kunt tekenen tot {time} op {day}, jouw tijd.", test: "Dit is testgeld. Er gaat geen echt geld weg.",
    press_none: "Met deze druk is niets getekend.", file_batch: "Voor {name} is een ander rekeningnummer bekend. Teken deze batch niet.", file_stops_batch: "Hij stopt om {time}.", file_stops: "Het stopt om {time}.", file_batch_then: "Daarna kun je de andere opnieuw indienen.", file_one: "Voor {name} is een ander rekeningnummer bekend. Teken dit niet.", file_one_then: "Op deze factuur staat een andere rekening: bel de leverancier op een nummer dat je al hebt en vraag om een nieuwe factuur.", undrawn: "Deze batch staat niet op de pagina, dus er is niets getekend. Laad de pagina opnieuw en bekijk hem eerst.", file_open: "Open deze leverancier", batch_one: "Je tekent 1 betaling.", batch: "Je tekent {n} betalingen in een keer.", together: "Samen {amount}.", line: "Betaling {i}. {amount} aan {payee}.",
    h: "Wat je tekent", read: "Lees het voor", stop: "Stop met voorlezen", easy: "Makkelijk lezen", no_voice: "Dit apparaat heeft zelf geen Nederlandse stem. Purser stuurt de betaling niet naar een stem op internet.",
    other_face: "Geen Face ID? Dan vraagt je apparaat om een vingerafdruk of de pincode. ", other_way: "Een andere telefoon of een beveiligingssleutel kan ook, als je passkey daarop staat.",
    easy_sub: "Grotere tekst, meer contrast, korte zinnen en geen beweging. Onthouden voor jou, in deze browser.", skip: "Naar de pagina", ending: "eindigt op {last4}", acts: "Wat je kunt doen",
  },
} as const;

/** The one way a voice is chosen, here and for the spoken answers (./ask/extras.ts, ./consoleVoice.ts). */
export const PICK_VOICE_JS = String.raw`
${/* A voice of the device itself for this language, or null: some browsers list voices that send the text to a server */""}
${/* (localService false), and a payment is never read by one. */""}
function pickVoice(voices,lang){const own=(voices||[]).filter((v)=>v.localService===true&&String(v.lang).toLowerCase().replace('_','-').split('-')[0]===lang);return own.find((v)=>v.default)||own[0]||null}
`;

/** The sentences of a payment, and the voice that may say them: plain script with no DOM. Declares only say* names, SAY_W and pickVoice. */
export const SAY_JS = `const SAY_W=${JSON.stringify(EVERYONE_WORDS).replace(/</g, "\\u003c")};` + String.raw`
function sayw(lang,k,v){return SAY_W[lang==='nl'?'nl':'en'][k].replace(/\{(\w+)\}/g,(m,x)=>v&&v[x]!==undefined?String(v[x]):m)}
${/* "1,850 euros and 56 cents", "1850 euro en 56 cent": the Dutch number without its points, which some voices read as */""}
${/* decimals. null for what is not a plain decimal amount: it is never guessed. */""}
const SAY_CUR={en:{EUR:['euro','euros','cent','cents'],USD:['US dollar','US dollars','cent','cents'],GBP:['pound','pounds','penny','pence']},nl:{EUR:['euro','euro','cent','cent'],USD:['Amerikaanse dollar','Amerikaanse dollar','cent','cent'],GBP:['Britse pond','Britse pond','penny','pence']}};
function sayAmount(cur,value,lang){if(typeof value!=='string'||!/^(0|[1-9][0-9]{0,14})\.[0-9]{2}$/.test(value)||!/^[A-Z]{3}$/.test(cur||''))return null;
  const nl=lang==='nl',[i,c]=value.split('.'),n=nl?i:i.replace(/\B(?=(\d{3})+(?!\d))/g,','),w=SAY_CUR[nl?'nl':'en'][cur];
  if(!w)return n+(c==='00'?'':(nl?',':'.')+c)+' '+cur;
  return n+' '+w[i==='1'?0:1]+(c==='00'?'':(nl?' en ':' and ')+Number(c)+' '+w[c==='01'?2:3])}
${/* Characters that hide or reorder text are said by their code, as the approval screen shows them (./approveView.ts). */""}
const sayPlain=(s)=>String(s).replace(/[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/g,(c)=>'\u27E8U+'+c.charCodeAt(0).toString(16).toUpperCase().padStart(4,'0')+'\u27E9');
const saySigns=(s)=>s.split('').join(' ');
${/* An account number digit by digit, in groups of four; "ends in" when only its last four are known. {see, say}. */""}
function sayAccount(raw,lang){const s=sayPlain(raw).trim(),bare=s.replace(/ /g,'');if(!bare)return null;
  const last=/^(?:IBAN)?(?:\u2026|\u2022+|\.{2,}|\*+)?([0-9A-Za-z]{4})$/.exec(bare),mask=/^(?:IBAN [0-9A-Z]{4}|account )\u2026([0-9A-Za-z]{1,4})((?:, .+)?)$/.exec(s);
  ${/* Its last four and its bank: "account \u20266789, ABA 021000021 (US)". */""}
  if(mask)return {see:sayw(lang,'ends',{last4:mask[1]+mask[2]}),say:sayw(lang,'ends',{last4:saySigns(mask[1])+mask[2].replace(/\d{2,}/g,saySigns)})};
  if(last)return {see:sayw(lang,'ends',{last4:last[1]}),say:sayw(lang,'ends',{last4:saySigns(last[1])})};
  const g=/^[0-9A-Za-z]+$/.test(bare)?bare.match(/.{1,4}/g):null;
  return {see:sayw(lang,'account',{account:g?g.join(' '):s}),say:sayw(lang,'account',{account:g?g.map(saySigns).join(', '):s})}}
${/* The account on file for the supplier (f, the server's answer beside the terms), next to the signed one (raw): its whole */""}
${/* number only when it ends in the signed last four, else a sentence that says why not. {state, see, say, short}; null: not told. */""}
function sayFile(raw,f,lang){if(!f||typeof raw!=='string')return null;const n=typeof f.account==='string'?f.account.replace(/ /g,''):'',last=/\u2026([0-9A-Za-z]{1,4})(?![0-9A-Za-z])/.exec(raw)||/([0-9A-Za-z]{4})$/.exec(raw.trim());
  const ok=f.state==='match'&&!!last&&/^[0-9A-Za-z]{1,34}$/.test(n)&&(last[1].length<4?n:n.slice(-4))===last[1],k=ok?'file':f.state==='none'?'file_none':'file_differs';
  if(!ok){const s=sayw(lang,k);return {state:k,see:s,say:s,short:s}}
  const g=n.match(/.{1,4}/g),see=g.join(' ');return {state:k,see:sayw(lang,k,{account:see}),say:sayw(lang,k,{account:g.map(saySigns).join(', ')}),short:sayw(lang,'file_short',{account:see})}}
const sayDay=(iso,lang)=>{const d=new Date(String(iso).length===10?iso+'T12:00:00':iso);return isNaN(d)?null:d.toLocaleDateString(lang==='nl'?'nl-NL':'en-GB',{day:'numeric',month:'long',year:'numeric'})};
const sayTime=(iso,lang)=>new Date(iso).toLocaleTimeString(lang==='nl'?'nl-NL':'en-GB',{hour:'2-digit',minute:'2-digit'});
${/* The payment in short sentences, from its signed terms (t). more: due (the invoice's date), file (the */""}
${/* account on file for each payment, in order: sayFile; without it, that it could not be read). Empty when the amount or the payee cannot be read: half a payment is not said. */""}
function sayTerms(t,lang,more){const x=more||{},out=[],put=(k,v)=>{const s=sayw(lang,k,v);out.push({see:s,say:s})};
  if(!t||typeof t!=='object')return out;
  const of=(p)=>{const cr=p&&p.kind==='bank_file_payment'&&p.creditor?p.creditor:null,name=p?(cr?cr.name:p.beneficiary_name||p.payee||p.vendor):null,acct=p?(cr?cr.iban_last4:p.account||p.iban_last4):null;
    return {amount:p?sayAmount(p.currency,p.amount,lang):null,payee:typeof name==='string'&&name.trim()?sayPlain(name):null,raw:acct,account:typeof acct==='string'?sayAccount(acct,lang):null}},none=()=>{const s=sayw(lang,'file_error');return {see:s,say:s}},fileOf=(p,i)=>!p.account?null:x.file?sayFile(p.raw,x.file[i],lang):none();
  if(t.kind==='payment_batch'){const ls=(Array.isArray(t.lines)?t.lines:[]).map((l)=>of(l&&l.terms)),sums=Object.keys(t.totals||{}).sort().map((c)=>sayAmount(c,t.totals[c],lang));
    if(!ls.length||ls.some((l)=>!l.amount||!l.payee)||!sums.length||sums.some((s)=>!s))return [];
    put(ls.length===1?'batch_one':'batch',{n:ls.length});put('together',{amount:sums.join(lang==='nl'?' en ':' and ')});
    ls.forEach((l,i)=>{const s=sayw(lang,'line',{i:i+1,amount:l.amount,payee:l.payee});const f=fileOf(l,i);out.push({see:s+(l.account?' '+l.account.see:'')+(f?' '+f.see:''),say:s+(l.account?' '+l.account.say:'')+(f?' '+f.say:'')})})}
  else{const p=of(t);if(!p.amount||!p.payee)return [];
    put('pay',{amount:p.amount});put('to',{payee:p.payee});if(p.account){out.push(p.account);const f=fileOf(p,0);if(f)out.push({see:f.see,say:f.say})}
    const no=typeof t.invoice_no==='string'?t.invoice_no:'',end=' \u00B7 '+(t.vendor||'');if(no)put('invoice',{no:sayPlain(t.vendor&&no.endsWith(end)?no.slice(0,-end.length):no)});
    const due=x.due?sayDay(x.due,lang):null;if(due)put('due',{day:due})}
  const ends=typeof t.expires_at==='string'?sayDay(t.expires_at,lang):null;if(ends)put('until',{time:sayTime(t.expires_at,lang),day:ends});
  if(t.test_money===true)put('test');
  return out}
` + PICK_VOICE_JS;

/**
 * The Easy reading switch: data-easy on <html>, which EVERYONE_CSS and a page's own script (matchMedia) read. Kept in this
 * browser only, for each person by their id; "last" is what a page with nobody signed in goes by.
 */
/** What a person chose under Settings, Look and reading (./consoleReading.ts), put on <html> before anything is drawn; kept in this browser only. */
export const LOOK_KEPT_JS = `try{const o=JSON.parse(localStorage.getItem('purser.look')||'{}'),d=document.documentElement.dataset;for(const k of ['theme','size','contrast','calm','links'])if(/^[a-z]{1,6}$/.test(o[k]||''))d[k]=o[k];else delete d[k]}catch(e){}`;

export const EASY_JS = String.raw`
${/* --- Easy reading (cloud/src/everyone.ts) -------------------------------------------------------------------------------- */""}
const EV_KEY='purser.easy',evLang=()=>document.documentElement.lang==='nl'?'nl':'en',evw=(k,v)=>sayw(evLang(),k,v);let EV_WHO=null;
const evKept=()=>{try{const o=JSON.parse(localStorage.getItem(EV_KEY)||'{}');return o&&typeof o==='object'?o:{}}catch(e){return {}}};
const easyOn=()=>document.documentElement.dataset.easy==='on';
function easyShow(on){document.documentElement.dataset.easy=on?'on':'off';
  for(const b of document.querySelectorAll('.ev-easy'))b.setAttribute('aria-pressed',String(on));for(const c of document.querySelectorAll('#set-easy'))c.checked=on;
  for(const l of document.querySelectorAll('.ev-lines'))l.hidden=!on&&l.dataset.reading!=='on'}
${/** Whose choice counts from here on: a person's id, or null for nobody signed in. */ ""}
function easyFor(who){EV_WHO=who||null;const o=evKept();easyShow(EV_WHO?o[EV_WHO]===true:o.last===true)}
function easySet(on){const o=evKept();o.last=on;if(EV_WHO)o[EV_WHO]=on;try{localStorage.setItem(EV_KEY,JSON.stringify(o))}catch(e){}easyShow(on)}
const lookKept=()=>{` + LOOK_KEPT_JS + String.raw`};lookKept();
${/* Nothing moves while it is on, as for a device that asks for less motion, and a chosen light or dark is the device's: the page's own scripts ask here. */""}
{const ask=window.matchMedia.bind(window);window.matchMedia=(q)=>{const m=/prefers-(?:reduced-motion:\s*(reduce|no-preference)|color-scheme:\s*(light|dark))/.exec(q),d=document.documentElement.dataset;
  return m&&(m[1]?easyOn()||d.calm:d.theme)?{matches:m[1]?m[1]==='reduce':m[2]===d.theme,media:q,onchange:null,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){},dispatchEvent:()=>false}:ask(q)}}
easyFor(null);
`;

/**
 * Focus and what is said. keepFocus(root) watches the one part of a page that is drawn anew (the console's #view, the
 * approval screen's main), which is itself no live region: a reader would be read every redraw whole.
 */
export const KEEPER_JS = String.raw`
${/* --- The focus stays on the page, and what happened is said once (cloud/src/everyone.ts) ----------------------------------- */""}
const evLive=(()=>{const p=document.createElement('p');p.className='vh';p.id='ev-live';p.setAttribute('role','status');document.body.append(p);return p})();
function sayOnce(text){evLive.textContent='';setTimeout(()=>{evLive.textContent=text},60)}
const evText=(e)=>e.textContent.replace(/\s+/g,' ').trim(),evSeen=(e)=>e.isConnected&&e.getClientRects().length>0;
function evFocus(e){if(!e.matches('a[href],button,input,select,textarea,summary,[tabindex]'))e.tabIndex=-1;e.focus({preventScroll:true})}
function keepFocus(root){
  let last=null,ups=[],page=location.hash.split('?')[0],opened=false,pressed=false,known=new Set(),state=null,soon=0,later=0,queue=[];
  const NOTES='[class^="note-"],.note',LIVE='[role=status],[role=alert],[aria-live]';
  const lost=()=>!document.activeElement||document.activeElement===document.body;
  document.addEventListener('focusin',(e)=>{last={e:e.target,tag:e.target.tagName,text:evText(e.target)};ups=[];for(let n=e.target.parentElement;n&&n!==document.body;n=n.parentElement)ups.push(n)});
  ${/* A press on the page itself lets go of the focus on purpose. */""}
  document.addEventListener('pointerdown',()=>{last=null});
  ${/* The signed note is the receipt, read when a person goes to it: that it is signed is said already. */""}
  ${/* What a press leads to is said; what stood there already is not. */""}
  root.addEventListener('click',(e)=>{if(!e.target.closest('button'))return;pressed=true;known=new Set([...root.querySelectorAll(NOTES)].map(evText))},true);
  window.addEventListener('hashchange',()=>{const now=location.hash.split('?')[0];if(now===page)return;page=now;opened=true;pressed=false;state=null;queue=[]});
  const heading=(box)=>[...box.querySelectorAll('h1,h2,h3')].find(evSeen);
  function look(){soon=0;if(document.querySelector('dialog[open]')||root.querySelector('.skel'))return;
    if(opened){const h=heading(root);if(!h)return;opened=false;last=null;if(!root.contains(document.activeElement))evFocus(h);return}
    if(!last||!lost())return;
    if(last.e.isConnected){if(!last.e.disabled&&evSeen(last.e))last.e.focus({preventScroll:true});else if(!last.e.disabled)last=null;return}
    const box=ups.find((n)=>n.isConnected);if(!box||!(root===box||root.contains(box)))return;
    const same=[...box.querySelectorAll(last.tag)].find((n)=>!n.disabled&&evSeen(n)&&evText(n)===last.text&&n.matches('a[href],button,input,select,textarea,summary'));
    ${/* Else the title of the nearest part that is left, or a link in it (never a button: a key held down would press it). */""}
    const to=same||ups.filter((n)=>n.isConnected&&root.contains(n)).map((n)=>heading(n)||[...n.querySelectorAll('a[href]')].find(evSeen)).find(Boolean)||root;evFocus(to)}
  function tell(){later=0;const d=root.querySelector('.dst'),now=d?evText(d):null,out=queue.filter((n)=>evSeen(n)&&!n.closest(LIVE)&&!n.querySelector('.signed-note')).map(evText).filter((x)=>x&&!known.has(x));queue=[];
    if(now&&state&&now!==state&&!opened)out.push(now);if(now)state=now;
    for(const x of out)known.add(x);if(out.length)sayOnce([...new Set(out)].join(' '))}
  new MutationObserver((ms)=>{if(pressed)for(const m of ms)for(const n of m.addedNodes)if(n.nodeType===1)queue.push(...(n.matches(NOTES)?[n]:n.querySelectorAll(NOTES)));
    if(!soon)soon=setTimeout(look,30);clearTimeout(later);later=setTimeout(tell,350)}).observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','hidden']})}
`;

/**
 * The block at the button that signs: signSay(terms, button, more) puts the payment's sentences (SAY_JS) before it, for a
 * screen reader always, in sight in Easy reading and while they are read aloud. more: due, id (when a page may
 * have two), h (the heading's tag),
 * file (the account on file for each payment, src/engine/payeeOnFile.ts), slots (fileSlots: where it is shown beside the
 * payee), apart (the two buttons are not in the block but in box.tools, for the card's title line), again (reads {terms,
 * file} once more). terms: the terms, or a promise of {terms, file}: until it is in, or for 8 seconds, the button waits.
 * box.again(), right before the passkey is asked: null when the account on file is still what the page shows, else it is
 * shown as it is now and the answer is what to say: that press signs nothing. No answer is a state like any other, said
 * once: it stops nobody who presses again. box.off: why there is no button (a payee's account on file is another one).
 */
export const READ_JS = String.raw`
${/* --- What you sign, in short sentences, and aloud (cloud/src/everyone.ts) ---------------------------------------------------- */""}
const evEl=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e};
let evStop=()=>{};window.addEventListener('hashchange',()=>evStop());window.addEventListener('pagehide',()=>evStop());
${/* The device's voices: some browsers have them only after a moment. */""}
const evVoices=()=>new Promise((ok)=>{const s=window.speechSynthesis;if(!s)return ok([]);const v=s.getVoices();if(v.length)return ok(v);const done=()=>ok(s.getVoices());s.addEventListener('voiceschanged',done,{once:true});setTimeout(done,1000)});
${/* "…3000" to the eye, "ending in 3 0 0 0" to the ear: the nodes of a line of text with an account's last four in it. */""}
const evEnds=(text)=>text.split(/(\u2026[0-9A-Z]{1,4}\b)/).filter(Boolean).flatMap((x)=>{if(!/^\u2026[0-9A-Z]{1,4}$/.test(x))return [document.createTextNode(x)];const s=evEl('span','',x);s.setAttribute('aria-hidden','true');return [s,evEl('span','vh',' '+evw('ending',{last4:saySigns(x.slice(1))})+' ')]});
function easyBtn(){const b=evEl('button','ev-btn ev-easy',evw('easy'));b.type='button';b.setAttribute('aria-pressed',String(easyOn()));b.onclick=()=>easySet(!easyOn());return b}
${/* On the console the button itself says what this device asks for (fid, ./console.ts): then nothing about Face ID under it. */""}
const otherWay=()=>evEl('p','fine ev-other',(typeof fid==='function'&&/Android|Windows/.test(navigator.userAgent)?'':evw('other_face'))+evw('other_way'));
${/* The account on file, in sight beside the payee of the terms (at: an element for each payment), its height kept while it is read. */""}
const fileSlots=(at)=>at.map((e)=>{const s=evEl('span','ev-file'),t=e.querySelector('.bt-take');if(t)t.before(s);else e.append(s);return s});
function fillFile(s,raw,f){const x=f?sayFile(raw,f,evLang()):{state:'file_error',short:evw('file_error'),say:evw('file_error')};if(!x)return s.remove();
  const eye=evEl('span','',x.short);eye.setAttribute('aria-hidden','true');s.dataset.state=x.state;s.replaceChildren(eye,evEl('span','vh',' '+x.say))}
${/* The signed last four of each payment, as sayTerms reads them. */""}
const signedEnds=(t)=>(t.kind==='payment_batch'?(t.lines||[]).map((l)=>l&&l.terms):[t]).map((p)=>{const c=p&&p.kind==='bank_file_payment'&&p.creditor?p.creditor:p;return c?c.account||c.iban_last4:null});
function signSay(terms,button,more){const box=evEl('div','ev-say'),lang=evLang();box.id=(more&&more.id)||'sign-say';
  const said=evEl('div','vh'),seen=evEl('ol','ev-lines'),why=evEl('p','ev-why'),read=evEl('button','ev-btn ev-read',evw('read'));said.id=box.id+'-text';seen.setAttribute('aria-hidden','true');seen.hidden=!easyOn();why.setAttribute('role','status');read.type='button';
  const row=evEl('div','ev-row');row.append(read,easyBtn());if(more&&more.apart){row.append(why);box.tools=row}box.append(evEl((more&&more.h)||'h3','vh',evw('h')),said,seen,...(box.tools?[]:[row,why]));let lines=[];
  let shown=null,last=null;const slots=(more&&more.slots)||[],fill=(tm,file)=>{const f=shown=file||null;last=tm;lines=sayTerms(tm,lang,Object.assign({},more,{file:f}));const ends=signedEnds(tm);slots.forEach((s,i)=>f&&!f[i]?s.remove():fillFile(s,ends[i],f&&f[i]));if(f)stop(tm,ends,f);read.hidden=!lines.length;said.replaceChildren(...lines.map((l)=>evEl('p','',l.say)));seen.replaceChildren(...lines.map((l)=>evEl('li','',l.see)));if(lines.length)button.setAttribute('aria-describedby',said.id)};
  ${/* A payment whose payee has another account on file, alone or in a batch, is not signed: it has no button (nor the bar */""}
  ${/* that leads to it), for as long as this card stands. An account that is not on file or could not be read changes nothing. */""}
  const stop=(tm,ends,f)=>{const many=tm.kind==='payment_batch',who=(many?(tm.lines||[]).map((l)=>l.terms):[tm]).map((x,i)=>(sayFile(ends[i],f[i],lang)||{}).state==='file_differs'?sayPlain(x.beneficiary_name||(x.creditor&&x.creditor.name)||x.vendor||'?'):null);if(!who.some(Boolean))return;
    const day=sayDay(tm.expires_at,lang),time=day?sayTime(tm.expires_at,lang)+(new Date(tm.expires_at).toDateString()===new Date().toDateString()?'':', '+day):null;
    ${/* "After that ..." is said only to somebody whose page may free the others then (ranOut below); the rest is so for everyone. */""}
    const then=[time?evw(many?'file_stops_batch':'file_stops',{time}):'',!many?evw('file_one_then'):more&&more.frees&&more.frees()?evw('file_batch_then'):''].filter(Boolean).map((x)=>' '+x).join(''),line=(name)=>evw(many?'file_batch':'file_one',{name});box.off=[...new Set(who.filter(Boolean))].map(line).join(' ')+then;lines.push({say:box.off,see:box.off});if(button.bar)button.bar.remove();button.remove();
    who.forEach((name,i)=>{if(!name)return;const s=slots[i]||box.appendChild(evEl('p','ev-file'));const a=evEl('a','',evw('file_open'));a.href='/#/suppliers';s.dataset.state='file_differs';s.replaceChildren(line(name)+then+' ',a);
      ${/* Its page is the one of the record on file now, not of the one in the terms; two of one name: the list of suppliers. */""}
      api('/v1/engine/payees').then((P)=>{const x=(P.items||[]).filter((y)=>y.name.trim().toLowerCase()===name.trim().toLowerCase());if(x.length===1)a.href='/#/suppliers/'+encodeURIComponent(x[0].beneficiary_id)}).catch(()=>{})})};
  let run=0;const quiet=()=>{run++;if(window.speechSynthesis)speechSynthesis.cancel();read.textContent=evw('read');seen.dataset.reading='off';seen.hidden=!easyOn();for(const li of seen.children)li.classList.remove('on');evStop=()=>{}};
  read.onclick=async()=>{if(seen.dataset.reading==='on')return quiet();evStop();const mine=++run;why.textContent='';const v=pickVoice(await evVoices(),lang);if(mine!==run||!box.isConnected)return;
    if(!v){why.textContent=evw('no_voice');return}
    evStop=quiet;read.textContent=evw('stop');seen.dataset.reading='on';seen.hidden=false;speechSynthesis.cancel();
    const next=(i)=>{if(mine!==run)return;if(i>=lines.length||!box.isConnected)return quiet();[...seen.children].forEach((li,k)=>li.classList.toggle('on',k===i));
      const u=new SpeechSynthesisUtterance(lines[i].say);u.voice=v;u.lang=v.lang;u.rate=.95;u.onend=()=>next(i+1);u.onerror=()=>{if(mine===run)quiet()};box._u=u;speechSynthesis.speak(u)};next(0)};
  ${/* A press on the button that signs ends the voice: the device's own prompt may speak. */""}
  button.addEventListener('click',()=>evStop());
  const inTime=(ask,ms)=>Promise.race([ask,new Promise((ok,no)=>setTimeout(()=>no(new Error('no answer in time')),ms))]);
  if(terms&&typeof terms.then==='function'){const off=button.disabled,wait=evw('file_wait');read.hidden=true;button.disabled=true;slots.forEach((s)=>{s.textContent=wait});if(!slots.length)why.textContent=wait;
    inTime(terms,8000).then((r)=>fill(r.terms,r.file),()=>{slots.forEach((s)=>fillFile(s));if(slots.length){said.replaceChildren(evEl('p','',evw('file_error')));button.setAttribute('aria-describedby',said.id)}}).finally(()=>{if(why.textContent===wait)why.textContent='';button.disabled=off})}
  else fill(terms,more&&more.file);
  box.again=async()=>{if(box.off)return evw('press_none')+' '+box.off;let r=null;try{r=await inTime(more.again(),5000)}catch(e){}const f=(r&&r.file)||null;if(JSON.stringify(f)===JSON.stringify(shown))return null;
fill(r?r.terms:last,f);if(box.off){const a=slots.map((s)=>s.querySelector('a')).find(Boolean);if(a)a.focus()}
    return box.off?evw('press_none')+' '+box.off:evw(f?'file_changed':'file_lost')};
  return box}
`;

/** Both pages. The console's own names for its colours are set where they exist; the approval screen has its own (--ink, --sub, --line). */
export const EVERYONE_CSS = `
.ev-row { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0 0; }
.ev-say { margin: 12px 0; }
.ev-lines { margin: 0; padding: 0 0 0 1.4em; font-size: 18px; line-height: 1.55; max-width: 60ch; } .ev-lines[hidden] { display: none; }
.ev-lines li { margin: 0 0 6px; padding: 2px 6px; overflow-wrap: anywhere; } .ev-lines li.on { outline: 2px solid currentColor; border-radius: 6px; font-weight: 650; }
.ev-file { display: block; min-height: 1.5em; font-weight: 400; overflow-wrap: anywhere; } .ev-file:is([data-state="file_differs"], [data-state="file_error"]) { font-weight: 650; }
.ev-why { margin: 8px 0 0; } .ev-why:empty { display: none; }
.ev-easy[aria-pressed="true"] { text-decoration: underline 2px !important; text-underline-offset: 4px !important; }
.ev-easy[aria-pressed="true"]::before { content: "\\2713\\00a0" / ""; }
@media (forced-colors: active) { :root button, :root body .btn { border: 1px solid ButtonText !important; } .ev-lines li.on { outline-color: Highlight; } }
@media print { .ev-say { display: none; } }
:root:is([data-easy="on"], [data-calm]) *, :root:is([data-easy="on"], [data-calm]) *::before, :root:is([data-easy="on"], [data-calm]) *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
:root[data-size="large"] :is(#view, #av) { zoom: 1.12; } :root[data-size="huge"] :is(#view, #av) { zoom: 1.28; }
:root[data-easy="on"] :is(#view, #av) { zoom: 1.2; letter-spacing: .01em; word-spacing: .06em; line-height: 1.6; }
@media (max-width: 360px) { :root[data-easy="on"] :is(#view, #av) { zoom: 1.1; } }
`;

/** The console: a way past its menu, room for its bars, and nothing cut when a person widens the text. */
export const EVERYONE_CONSOLE_CSS = EVERYONE_CSS + `
.ev-btn { min-height: 44px; padding: 8px 16px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); color: var(--text); font: inherit; font-weight: 600; cursor: pointer; } .ev-btn:hover { background: var(--sunken); } .ev-btn[hidden] { display: none; }
.ev-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin: 0 0 12px; } .signed-in #view .ev-head h2 { margin: 0; } .ev-head .ev-row { margin: 0; } .ev-head .ev-why { flex-basis: 100%; margin: 0; } .pay:has(> .ev-head) .ev-say { margin-block: 0; }
@media (min-width: 761px) { .ev-head { margin: -8px 0 4px; } .signed-in .pay:has(> .ev-head) dl.facts { margin-top: 8px; } .signed-in .pay:has(> .ev-head) dl.facts :is(dt, dd) { padding-block: 5px; } .signed-in .pay:has(> .ev-head) > dl.facts + details { margin-top: 4px; } .signed-in .pay:has(> .ev-head) > .acts { margin-top: 10px; } }
.lab > a { display: inline-flex; align-items: center; min-height: 24px; } th:has(> .vh) { position: relative; }
.paper .pp-from > div { grid-template-columns: minmax(0, 1fr); } .paper .pp-from .sub { white-space: normal !important; } #co :is(.cn, .aw), .ovk-v, .row > .due { white-space: normal !important; overflow: visible !important; overflow-wrap: anywhere; }
.vx-tools > * , .vx-tools input { min-width: 0; max-width: 100%; }
.vx-table td a { display: inline-block; min-height: 24px; }
.skip { position: fixed; z-index: 100; top: 8px; left: 8px; padding: 12px 18px; border: 2px solid var(--text); border-radius: 10px; background: var(--surface); color: var(--text); font-weight: 600; } .skip:not(:focus) { transform: translateY(-200%); } .signed-out .skip { display: none; }
html { scroll-padding-top: calc(var(--top) + 12px); }
:root:root:root:is([data-easy="on"], [data-contrast]) { --muted: var(--text); --border: color-mix(in srgb, var(--text) 55%, transparent); }
:root:root:is([data-easy="on"], [data-contrast]) #view :is(a, .btn, button):focus-visible { outline-width: 4px !important; }
:root[data-links] #view a:not(.btn) { text-decoration: underline !important; }
@media (max-width: 760px) { html { scroll-padding-bottom: calc(var(--tabbar) + env(safe-area-inset-bottom) + 84px); } }
`;

/** The console's own part: the terms of a payment to sign, read and hashed here, so what is said is what the passkey signs. */
export const SIGN_SAY_JS = String.raw`
${/* The server's own messages are English on every page. On a Dutch one they are marked as English inside the sentence, so a */""}
${/* Dutch voice does not read them as Dutch (WCAG 3.1.2). */""}
const EV_SRV=new Set(),srvSaid=(x)=>{if(typeof x==='string'&&x.trim())EV_SRV.add(x);return x};
const srvMark=(text)=>{if(L.lang==='en'||typeof text!=='string')return text;const m=[...EV_SRV].filter((x)=>text.includes(x)).sort((a,b)=>b.length-a.length)[0];if(!m)return text;
  const i=text.indexOf(m),s=evEl('span','',m);s.lang='en';return [text.slice(0,i),s,text.slice(i+m.length)].filter(Boolean)};
${/* Read again each time the card is drawn, never kept: the account on file may have changed since. */""}
async function signTerms(p){const [v]=await Promise.all([engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id)+'/terms'),me().catch(()=>null)]),h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v.canonical));
  if([...new Uint8Array(h)].map((x)=>x.toString(16).padStart(2,'0')).join('')!==p.terms_sha256)throw new Error('not these terms');return {terms:JSON.parse(v.canonical),file:v.payee_on_file}}
${/* A request nobody signed in its time holds its invoices until the engine looks again (POST /v1/engine/sync). The page that */""}
${/* shows one (ps) asks for that itself, when its time has passed while the page still shows it (live), and only for somebody */""}
${/* whose role may ask. A clock that runs ahead asks too early, and an answer can stay away: so again a minute later while the */""}
${/* request still waits, three times at most for each request (ASKED: how often, and not before when), however often it is drawn. */""}
${/* after(): read again, once it no longer waits; until then nothing is said. */""}
const ASKED=new Map(),mayFree=()=>!!ME&&!ME.demo&&(ME.scopes||[]).includes('admin');
async function ranOut(ps,live,after){
  try{await me()}catch(e){return}
  const left=()=>ps.filter((p)=>p&&p.status==='PENDING_APPROVAL'&&Date.parse(p.expires_at)>0&&(ASKED.get(p.id)||{n:0}).n<3),due=(p)=>{const a=ASKED.get(p.id);return a?a.next:Date.parse(p.expires_at)};
  if(!mayFree()||!left().length||!live())return;
  const over=left().filter((p)=>due(p)<=Date.now());
  if(over.length){
    for(const p of over)ASKED.set(p.id,{n:(ASKED.get(p.id)||{n:0}).n+1,next:Date.now()+60000});
    ${/* In the background: it neither keeps the session open nor asks for a passkey. */""}
    const free=await api('/v1/engine/sync',{method:'POST',bg:true,stepped:true}).then(()=>Promise.all(over.map((p)=>api('/v1/engine/proposals/'+encodeURIComponent(p.id),{bg:true}).then((r)=>r.proposal.status!=='PENDING_APPROVAL',()=>false))),()=>[]);
    over.forEach((p,i)=>{if(free[i])ASKED.set(p.id,{n:3})});
    if(free.includes(true)){engineStale();if(live())await after()}}
  const next=left();if(next.length&&live())setTimeout(()=>ranOut(ps,live,after),Math.max(1000,Math.min(864e5,...next.map((p)=>due(p)-Date.now()+(ASKED.has(p.id)?0:1000)))))}
${/* The first stop of the Tab key: past the menu, to the page's title. */""}
{const a=document.getElementById('skip');a.textContent=sayw(L.lang,'skip');a.onclick=(e)=>{e.preventDefault();const v=document.getElementById('view');evFocus([...v.querySelectorAll('h1,h2')].find(evSeen)||v)}}
`;

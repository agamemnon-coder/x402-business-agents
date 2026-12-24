// An invoice held because another supplier's invoice has the same number and total (22 Dec 2026): the payment's page shows
// both side by side, from the engine's own view (src/engine/host.ts InvoiceView.same_invoice), and an owner decides:
// reject the copy, or release both as real. The payee's page (./consoleSuppliers.ts) asks the payee's bank again
// (docs/security/fraud-defense.md "6. The same invoice under another supplier"). Everyone else reads it.
//
// - Two steps, each on its own tap. First the person says why, and the server answers one confirmation for this one act
//   (POST /v1/engine/hold-actions/challenge) with the engine's words and, for a rejection, the exact invoices it sets
//   free. Only then a second button asks for the passkey. Going back, another act or another page ends the prompt, and a
//   prompt that was cancelled or replaced sends nothing.
// - The page works out the SHA-256 of the exact statement itself (the act, this company, the invoice or payee, what it is
//   bound to, the text) and signs only when the server's is the same one: the list shown is the list signed. A list with
//   an invoice this card does not show is never offered for signing.
// - A refusal is shown in the engine's words, and the invoice is read again before the page says that nothing changed. An
//   answer that was lost is never guessed: the page says so and shows what the engine has now.
// - Nothing here pays or signs a payment. The bank's answer releases nothing by itself. What an invoice says is shown as
//   text, never as markup.

export const HOLD_WORDS = {
  en: {
    h: "Two invoices with the same number and total", lede: "One may be a copy, under another name and account. Compare them before anything is paid. If you are not sure, call both suppliers on a number you already had.",
    this_one: "This invoice", other_one: "The other one", supplier: "Supplier", number: "Number", total: "Total", dated: "Dated", came: "Came in", account: "Pays to", on_file: "On file", status: "Now", ends: "Account ending {n}", none: "No account read",
    same: "The same account", differs: "Another account: ending {n}", unknown: "Not a supplier you know yet",
    reject: "Reject this copy", release: "Release: not a copy", ask: "Ask the bank again", ask_first: "Ask the bank", bank_at: "Whose account is it?", owner: "An owner decides this, with their passkey.", filed: "Filed for signing. It stays held until you decide.", over: "Nothing to decide on this one.",
    reject_s: "The rejected invoice is never paid. Say why; it is kept with the invoice.", reject_f: "Why you reject {name}",
    release_s: "Both are real, from two suppliers. Say how you checked; it is kept with both.", release_f: "How you checked both suppliers (10 characters or more)",
    ask_s: "Type the account from your own contract, not from an invoice. Purser keeps only its last four characters.", ask_f: "The full account number (IBAN)",
    via: "You logged in with an account. Your passkey is asked once first, to let you in. That decides nothing.",
    next: "Continue", back: "Go back", cancel: "Cancel", e_short: "Write a little more.", e_iban: "Type the whole account number.",
    go_reject: "Reject with Face ID", go_release: "Release with Face ID", go_ask_bank: "Ask with Face ID", go_clear_check: "Record with Face ID", go_throw_file: "Throw it away with Face ID", go_clear_hold: "Carry on with Face ID", go_release_debit: "Pay it ourselves with Face ID", yours: "You wrote", yours_iban: "The account you typed",
    frees_1: "This sets free 1 held invoice", frees_n: "This sets free {n} held invoices", frees_0: "This sets no held invoice free.", lines_1: "You sign for this line", lines_n: "You sign for these {n} lines",
    e_statement: "The server asked to confirm something else than what you chose. Nothing was signed.", e_unseen: "This would also set free {ids}, which is not on this page. Nothing was signed. Reload the page and compare it first.", e_unseen_there: "This would also set free {ids}, which has the same number and total as {id} but is not on this page. Nothing was signed. Decide it on the page of {id}: every invoice it sets free is there.", open: "Open {id}", pair: "You record that these two are both real", e_off: "This cannot be decided here yet. The invoice stays held, and nothing is paid.", e_start: "The server did not answer. Nothing was decided.",
    cancelled: "Face ID was cancelled. Nothing was sent.", unchanged: "Nothing changed.",
    lost: "The answer did not arrive, so it is not known whether this went through.", lost_unread: "It could not be read again either. Reload this page before you try once more.",
    now: "{id} now reads: {status}.", still: "{id} is still held with {other}.", freed: "{id} is no longer held with {other}.",
    d_reject: "{id} is rejected. It is never paid.", d_release: "Recorded: {id} and {other} are both real.",
    b_match: "Yes, the account is in this name.", b_close_match: "Nearly. The bank has it as {name}.", b_no_match: "No, the account is not in this name.", b_not_possible: "The bank could not say.", b_none: "The bank has not been asked.", b_last: "The last answer on record is from {when}: {answer}",
  },
  nl: {
    h: "Twee facturen met hetzelfde nummer en totaal", lede: "Een ervan kan een kopie zijn, onder een andere naam en rekening. Vergelijk ze voordat er iets betaald wordt. Twijfel je, bel dan beide leveranciers op een nummer dat je al had.",
    this_one: "Deze factuur", other_one: "De andere", supplier: "Leverancier", number: "Nummer", total: "Totaal", dated: "Datum", came: "Ontvangen", account: "Betalen op", on_file: "In je administratie", status: "Nu", ends: "Rekening eindigt op {n}", none: "Geen rekening gelezen",
    same: "Dezelfde rekening", differs: "Andere rekening: eindigt op {n}", unknown: "Nog geen bekende leverancier",
    reject: "Wijs deze kopie af", release: "Geef vrij: geen kopie", ask: "Vraag de bank opnieuw", ask_first: "Vraag de bank", bank_at: "Van wie is de rekening?", owner: "Een eigenaar beslist dit, met zijn passkey.", filed: "Klaargezet om te tekenen. Hij blijft vastgehouden tot je beslist.", over: "Over deze valt niets te beslissen.",
    reject_s: "De afgewezen factuur wordt nooit betaald. Zeg waarom; dat blijft bij de factuur bewaard.", reject_f: "Waarom je {name} afwijst",
    release_s: "Geef alleen vrij als beide facturen echt zijn, van twee leveranciers. Schrijf op hoe je dat controleerde; dat blijft bij beide bewaard.", release_f: "Hoe je beide leveranciers controleerde (10 tekens of meer)",
    ask_s: "Typ het rekeningnummer uit je eigen contract, niet dat van een factuur. Purser bewaart alleen de laatste vier tekens.", ask_f: "Het hele rekeningnummer (IBAN)",
    via: "Je bent ingelogd met een account. Daarom vraagt Purser eerst één keer je passkey om in te loggen. Daarmee beslis je nog niets.",
    next: "Verder", back: "Terug", cancel: "Annuleren", e_short: "Schrijf iets meer.", e_iban: "Typ het hele rekeningnummer.",
    go_reject: "Wijs af met Face ID", go_release: "Geef vrij met Face ID", go_ask_bank: "Vraag met Face ID", go_clear_check: "Leg vast met Face ID", go_throw_file: "Gooi weg met Face ID", go_clear_hold: "Ga door met Face ID", go_release_debit: "Toch zelf betalen met Face ID", yours: "Je schreef", yours_iban: "De rekening die je typte",
    frees_1: "Dit geeft 1 vastgehouden factuur vrij", frees_n: "Dit geeft {n} vastgehouden facturen vrij", frees_0: "Dit geeft geen vastgehouden factuur vrij.", lines_1: "Je tekent voor deze regel", lines_n: "Je tekent voor deze {n} regels",
    e_statement: "De server vroeg iets anders te bevestigen dan je koos. Er is niets getekend.", e_unseen: "Dit zou ook {ids} vrijgeven, en die staat niet op deze pagina. Er is niets getekend. Laad de pagina opnieuw en vergelijk hem eerst.", e_unseen_there: "Dit zou ook {ids} vrijgeven. Die heeft hetzelfde nummer en totaal als {id}, maar staat niet op deze pagina. Er is niets getekend. Beslis het op de pagina van {id}: daar staat elke factuur die vrijkomt.", open: "Open {id}", pair: "Je legt vast dat deze twee allebei echt zijn", e_off: "Dit kan hier nog niet beslist worden. De factuur blijft vastgehouden en er wordt niets betaald.", e_start: "De server antwoordde niet. Er is niets beslist.",
    cancelled: "Face ID is geannuleerd. Er is niets verstuurd.", unchanged: "Er is niets veranderd.",
    lost: "Het antwoord kwam niet aan, dus het is niet bekend of dit is doorgegaan.", lost_unread: "Opnieuw lezen lukte ook niet. Laad deze pagina opnieuw voordat je het nog eens probeert.",
    now: "{id} staat nu op: {status}.", still: "{id} wordt nog steeds vastgehouden met {other}.", freed: "{id} wordt niet meer vastgehouden met {other}.",
    d_reject: "{id} is afgewezen. Hij wordt nooit betaald.", d_release: "Vastgelegd: {id} en {other} zijn allebei echt.",
    b_match: "Ja, de rekening staat op deze naam.", b_close_match: "Bijna. Bij de bank staat de rekening op naam van {name}.", b_no_match: "Nee, de rekening staat niet op deze naam.", b_not_possible: "De bank kon het niet zeggen.", b_none: "De bank is nog niet gevraagd.", b_last: "Het laatste antwoord is van {when}: {answer}",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const HOLDS_JS = String.raw`
// --- One act that ends a hold (cloud/src/consoleHolds.ts) ---------------------------------------------------------------
const HO_W=` + json(HOLD_WORDS) + String.raw`;
const how=(k,v)=>{let s=HO_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const HO_TAG='purser/hold-action/v1';
const hoSha=async(...parts)=>{const us=parts.map((p)=>typeof p==='string'?new TextEncoder().encode(p):p),u=new Uint8Array(us.reduce((n,x)=>n+x.length,0));let at=0;for(const x of us){u.set(x,at);at+=x.length}return new Uint8Array(await crypto.subtle.digest('SHA-256',u))};
const hoHex=(u)=>Array.from(u,(b)=>b.toString(16).padStart(2,'0')).join('');
/** SHA-256 of the exact statement a confirmation is about (cloud/src/holdActions.ts holdStatementSha256). */
async function holdStatement(s){const text=s.action==='ask_bank'?s.text.replace(/\s+/g,'').toUpperCase():s.text.trim();
  return hoHex(await hoSha(HO_TAG,Uint8Array.of(0),JSON.stringify({action:s.action,company:s.company,other:s.other||null,target:s.target,text_sha256:hoHex(await hoSha(text)),v:1})))}
/** "I checked it, carry on": the hash of the invoice's content and of the very reasons this page lists (src/lib/holdClear.ts holdClearText). */
const holdClearSha=async(c)=>Array.isArray(c.reasons)&&c.reasons.length?hoHex(await hoSha('purser/hold-clear/v1\n'+c.content_sha256+'\n'+JSON.stringify(c.reasons.map((r)=>[r.code,r.detail,r.of])))):'?';
/** What the passkey signs: its own domain, never an approval's or a sign-in's. */
const holdChallenge=(sha,nonce)=>hoSha(HO_TAG,Uint8Array.of(1),Uint8Array.from(sha.match(/../g),(h)=>parseInt(h,16)),fromB64u(nonce));
/** The first step: the server's one confirmation for this act, its words, and what it is bound to. A rejection is bound
 *  to the invoices it sets free, as the server read them: the list answered here is split from the very text signed, and
 *  each of them must be one the person can see (a.shown). For a release the two invoices are the act's own (pair), which
 *  is what is signed; the server's words are not. */
async function holdAsk(a,text){
  if(!hasPasskeys())throw new Error(t('cs.no_passkeys'));
  const reject=a.action==='reject',c=await api('/v1/engine/hold-actions/challenge',{method:'POST',body:Object.assign({action:a.action,target:a.target,text},a.other?{other:a.other}:{})}),company=(await me()).tenant.id;
  const bound=reject?(Array.isArray(c.frees)?c.frees.join(','):'?'):a.action==='clear_check'?(Array.isArray(c.lines)&&c.lines.length?[a.other,...c.lines.map((l)=>l.key)].join(','):'?'):a.action==='clear_hold'?await holdClearSha(c):a.other,sha=await holdStatement({action:a.action,company,target:a.target,other:bound,text});
  if(sha!==c.statement_sha256)throw new Error(how('e_statement'));
  const frees=reject?(bound?bound.split(','):[]):null,unseen=(frees||[]).filter((id)=>!(a.shown||[]).includes(id));
  // The other invoice's own page shows every copy of it; this page's own list is only as old as the page.
  if(unseen.length)throw a.here&&a.here!==a.target?Object.assign(new Error(how('e_unseen_there',{ids:unseen.join(', '),id:a.target})),{open:a.target}):new Error(how('e_unseen',{ids:unseen.join(', ')}));
  return {id:c.challenge_id,sha,nonce:c.nonce,text,reasons:a.action==='clear_hold'?c.reasons:null,says:String((c.says&&c.says[NL?'nl':'en'])||''),frees,lines:a.action==='clear_check'?c.lines:null,pair:a.action==='release_copy'?[a.target,a.other]:null}}
/**
 * One act from its words to its answer, without a screen. a: action, target, other, here (the invoice whose page it is), shown (the invoices the person sees),
 * path (the act's own route), body(text), read() (what the engine has now: a string that changes when the act went
 * through; throws when it cannot be read), live() (whether the person is still on this act). ask(text) is the first step
 * and answers what to show; confirm() asks for the passkey and sends; drop() is the change of mind: it ends an open
 * prompt, and nothing is sent after it. confirm() answers {done}, {stopped: 'cancelled'|'replaced'},
 * {refused, error, same} or {lost, now}.
 */
function holdAct(a){
  let turn=0,open=null,was=null,ctl=null,sent=false;
  const drop=()=>{turn++;open=null;if(ctl)ctl.abort();ctl=null};
  const now=async()=>{try{return await a.read()}catch(e){if(e instanceof Expired)throw e;return null}};
  return {drop,sent:()=>sent,
    async ask(text){drop();const n=turn,h=await holdAsk(a,text),w=await now();if(n!==turn)return null;open=h;was=w;return h},
    async confirm(){
      const h=open,n=turn;if(!h||ctl||sent)return {stopped:'replaced'};
      const c=ctl=new AbortController();let proof=null;
      const here=()=>n===turn&&open===h&&(!a.live||a.live());
      try{const cred=await navigator.credentials.get({signal:c.signal,publicKey:{challenge:await holdChallenge(h.sha,h.nonce),rpId:CFG.rpId,userVerification:'required',timeout:60000}});
        proof={challenge_id:h.id,credential_id:b64u(cred.rawId),assertion:assertionOf(cred)}}
      catch(e){if(!here())return {stopped:'replaced'};ctl=null;if(e&&(e.name==='NotAllowedError'||e.name==='AbortError'))return {stopped:'cancelled'};throw e}
      if(!here())return {stopped:'replaced'};
      // From here on it is sent: one confirmation, one request. It is spent whatever the answer.
      open=null;ctl=null;sent=true;
      try{return {done:await api(a.path,{method:'POST',body:Object.assign(a.body(h.text),proof)})}}
      catch(e){if(e instanceof Expired)throw e;const x=await now();return answerLost(e)?{lost:true,now:x}:{refused:true,error:e,same:x!==null&&x===was}}
      finally{sent=false}}}}
// What an act said, kept over the page's own redraw: shown once, on the page and in the session it belongs to.
let HO_SAID=null;
const hoKeep=(text,tone)=>{HO_SAID={at:location.hash,by:S&&S.token,text,tone}};
function holdSaid(){const x=HO_SAID;HO_SAID=null;const box=el('div','ho-said');box.id='ho-said';box.setAttribute('role','status');if(x&&S&&x.by===S.token&&x.at===location.hash){box.append(note(x.text,x.tone));box.tabIndex=-1;setTimeout(()=>{if(box.isConnected){box.focus({preventScroll:true});box.scrollIntoView({block:'center'})}},60)}else box.hidden=true;return box}
/** The two steps on the page. open(from,a): a is holdAct's, with kind, title, words, label, min, list(id) (a freed
 *  invoice in words), now(x) (what was read after a lost answer, in words), done(r) and moved(). */
function holdForm(){
  const box=el('div','ho-form');box.hidden=true;let act=null,from=null;
  const shut=(back)=>{if(act)act.drop();act=null;box.hidden=true;box.replaceChildren();if(back&&from&&from.isConnected)from.focus()};
  const open=(b,a)=>{if(act&&act.sent())return;shut();from=b;const at=location.hash,mine=act=holdAct(Object.assign({live:()=>box.isConnected&&location.hash===at&&act===mine},a));
    const said=(k)=>{const d=el('div','ho-err',k?[k]:[]);d.setAttribute('role','status');return d};
    const words=(e)=>e&&e.status===404&&/no such route/.test(e.message)?how('e_off'):answerLost(e)?how('e_start'):e.message;
    const first=(text,why)=>{const iban=a.kind==='ask_bank',i=el(iban?'input':'textarea','field');i.id='ho-text';i.autocomplete='off';i.value=text;i.maxLength=iban?42:300;if(iban)i.spellcheck=false;else i.rows=2;
      const err=said(why?note(why,'bad'):null),on=btn(how('next'),'primary'),no=btn(how('cancel'));no.onclick=()=>shut(true);let short=false;
      const enough=()=>i.value.replace(/\s+/g,'').length>=a.min;i.oninput=()=>{if(short&&enough()){short=false;err.replaceChildren()}};
      on.onclick=async()=>{if(!enough()){err.replaceChildren(note(how(iban?'e_iban':'e_short'),'bad'));short=true;i.focus();return}
        on.disabled=i.disabled=true;err.replaceChildren();
        try{const h=await mine.ask(i.value.trim());if(h&&act===mine)second(h)}
        catch(e){if(!(e instanceof Expired)&&act===mine){on.disabled=i.disabled=false;const to=e.open?el('a','btn',how('open',{id:e.open})):null;if(to)to.href='#/invoices/'+encodeURIComponent(e.open);err.replaceChildren(...[note(words(e),'bad'),to].filter(Boolean))}}};
      box.replaceChildren(...[el('h3','',a.title),el('p','fine',a.words),S&&S.via?el('p','fine',how('via')):null,fld(a.label,i),el('div','acts',[on,no]),err].filter(Boolean));box.dataset.step='1';box.hidden=false;if(!why)i.focus()};
    const second=(h)=>{const go=btn(how('go_'+a.kind),'sign','scan-face'),no=btn(how('back')),err=said(),hd=el('h3','',a.title);hd.tabIndex=-1;no.onclick=()=>{if(mine.sent())return;mine.drop();first(h.text)};
      go.onclick=async()=>{go.disabled=true;err.replaceChildren();let r;
        try{r=await mine.confirm()}catch(e){if(!(e instanceof Expired)&&act===mine)first(h.text,e.message);return}
        if(act!==mine||r.stopped==='replaced')return;
        if(r.stopped){go.disabled=false;err.replaceChildren(note(how('cancelled')));return}
        if(r.refused){const w=words(r.error);first(h.text,w+(/[.!?]$/.test(w)?'':'.')+(r.same?' '+how('unchanged'):''));return}
        const x=r.lost?{text:how('lost')+' '+(r.now===null?how('lost_unread'):a.now(r.now)),tone:'warn'}:a.done(r.done);
        shut();if(r.lost&&r.now===null){box.replaceChildren(said(note(x.text,x.tone)));box.hidden=false;return}
        hoKeep(x.text,x.tone);await a.moved()};
      const ids=h.pair||h.frees||h.lines,list=h.reasons?el('div','ho-frees',[el('b','',wyw(h.reasons.length===1?'reasons_1':'reasons_n',{n:h.reasons.length})),el('ul','',h.reasons.map((r)=>el('li','',wyReason(r))))]):!ids?null:ids.length?el('div','ho-frees',[el('b','',how(h.pair?'pair':(h.lines?'lines_':'frees_')+(ids.length===1?'1':'n'),{n:ids.length})),el('ul','',ids.map((id)=>{const l=el('li','',a.list(id));l.dataset.id=h.lines?id.key:id;return l}))]):el('p','ho-frees',how('frees_0'));
      box.replaceChildren(...[hd,el('p','ho-says',h.says),list,el('p','fine',[how(a.kind==='ask_bank'?'yours_iban':'yours')+': ',el('span','ho-mine',h.text)]),el('div','acts',[go,no]),err].filter(Boolean));box.dataset.step='2';hd.focus()};
    first('')};
  return {box,open,shut}}
const HO_NO_REJECT=['waiting_cfo','paid','rejected'];
/** The card: same is the engine's same_invoice; o.owner: a signed-in owner; o.moved(): the read model is read again. Null when nothing else has the number. */
function holdsCard(same,o){
  if(!same||!same.others||!same.others.length)return null;
  const box=el('section','card holds');box.id='same-invoice';const form=holdForm(),all=[same.mine,...same.others],shown=all.map((s)=>s.id);
  const now=async(id)=>{const i=((await api('/v1/engine/invoices',{bg:true})).items||[]).find((x)=>x.id===id);if(!i)throw new Error(id);return JSON.stringify([statusWords(i.status,i.status_words),((i.same_invoice||{}).others||[]).map((x)=>x.id)])};
  const list=(id)=>{const s=all.find((x)=>x.id===id);return s?[el('b','',s.vendor||t('unknown_supplier')),', ',el('span','num',ma(s.currency,s.total)||'–'),', ',id]:id};
  const at=(id)=>'/v1/engine/invoices/'+encodeURIComponent(id);
  const reject=(s)=>{const b=btn(how('reject'),'danger');b.dataset.act='reject';b.dataset.id=s.id;
    b.onclick=()=>form.open(b,{kind:'reject',action:'reject',target:s.id,here:all[0].id,shown,path:at(s.id)+'/rejection',body:(reason)=>({reason}),read:()=>now(s.id),title:how('reject')+': '+(s.vendor||s.id),words:how('reject_s'),label:how('reject_f',{name:s.vendor||s.id}),min:3,list,
      now:(x)=>how('now',{id:s.id,status:JSON.parse(x)[0]}),done:()=>({text:how('d_reject',{id:s.id}),tone:'ok'}),moved:o.moved});return b};
  const release=(x,y)=>{const b=btn(how('release'));b.dataset.act='release';b.dataset.id=y.id;
    b.onclick=()=>form.open(b,{kind:'release',action:'release_copy',target:x.id,other:y.id,path:at(x.id)+'/release-copy',body:(note)=>({other:y.id,note}),read:()=>now(x.id),title:how('release'),words:how('release_s'),label:how('release_f'),min:10,list,
      now:(z)=>how(JSON.parse(z)[1].includes(y.id)?'still':'freed',{id:x.id,other:y.id}),done:()=>({text:how('d_release',{id:x.id,other:y.id}),tone:'ok'}),moved:o.moved});return b};
  const file=(s)=>!s.payee?el('span','ho-warn',how('unknown')):s.payee.iban_last4===s.iban_last4?how('same'):el('span','ho-warn',how('differs',{n:s.payee.iban_last4}));
  const bank=(s)=>{const a=el('a','',how('bank_at'));a.href='#/suppliers/'+encodeURIComponent(s.payee.beneficiary_id);return a};
  const pair=(x,y)=>{const link=(s)=>{const a=el('a','',s.vendor||t('unknown_supplier'));a.href='#/invoices/'+encodeURIComponent(s.id);return a};
    const row=(k,f)=>{const th=el('th','',how(k));th.scope='row';return el('tr','',[th,el('td','',f(x)),el('td','',f(y))])},hd=(k)=>{const h=el('th','',how(k));h.scope='col';return h};
    const acts=(s)=>el('div','ho-acts',[HO_NO_REJECT.includes(s.status)?el('p','fine',how(s.status==='waiting_cfo'?'filed':'over')):reject(s)]);
    return [el('div','scroll',[el('table','ho-t',[el('thead','',[el('tr','',[el('td',''),hd('this_one'),hd('other_one')])]),el('tbody','',[row('supplier',(s)=>s.id===x.id?s.vendor||t('unknown_supplier'):link(s)),row('number',(s)=>s.invoice_no||'–'),row('total',(s)=>el('b','num',ma(s.currency,s.total)||'–')),
      row('dated',(s)=>s.issue_date?nb(day(s.issue_date)):'–'),row('came',(s)=>s.received_at?nb(day(String(s.received_at).slice(0,10))):'–'),row('account',(s)=>s.iban_last4?how('ends',{n:s.iban_last4}):how('none')),row('on_file',(s)=>[file(s),s.payee?el('span','ho-bank',bank(s)):null]),row('status',(s)=>statusWords(s.status,s.status_words)),
      ...(o.owner?[el('tr','ho-last',[el('td',''),el('td','',acts(x)),el('td','',acts(y))])]:[])])])]),o.owner?el('div','acts ho-both',[release(x,y)]):null]};
  box.replaceChildren(...[el('h2','',how('h')),el('p','lead',how('lede')),...same.others.flatMap((s)=>pair(same.mine,s)),o.owner?null:el('p','fine',how('owner')),form.box].filter(Boolean));
  return box}
/** What a payee's bank last said, in one sentence. */
const bankSaid=(p)=>p.bank?how('b_'+(HO_W.en['b_'+p.bank.result]?p.bank.result:'not_possible'),{name:p.bank.matched_name||'–'}):how('b_none');
/** The payee's card (its page is ./consoleSuppliers.ts): what its bank said about the account, and the question again.
 *  p: one of GET /v1/engine/payees; o.on: payee.vop is on; o.owner; o.moved(). */
function payeeBankCard(p,o){
  const box=el('section','card holds');box.id='payee-bank';const form=holdForm(),b=btn(how(p.bank?'ask':'ask_first'));b.dataset.act='ask_bank';
  const find=async()=>{const x=((await api('/v1/engine/payees',{bg:true})).items||[]).find((y)=>y.beneficiary_id===p.beneficiary_id);if(!x)throw new Error(p.beneficiary_id);return x};
  b.onclick=()=>form.open(b,{kind:'ask_bank',action:'ask_bank',target:p.beneficiary_id,path:'/v1/engine/payees/'+encodeURIComponent(p.beneficiary_id)+'/ask-bank',body:(iban)=>({iban}),
    read:async()=>{const x=await find();return JSON.stringify([x.bank?how('b_last',{when:stamp(x.bank.checked_at),answer:bankSaid(x)}):how('b_none'),x.bank&&x.bank.check_id])},title:b.textContent,words:how('ask_s'),label:how('ask_f'),min:15,list:(id)=>id,
    now:(x)=>JSON.parse(x)[0],done:(r)=>({text:bankSaid({bank:r}),tone:r.result==='match'?'ok':r.result==='no_match'?'bad':'warn'}),moved:o.moved});
  box.replaceChildren(...[el('h2','',how('bank_at')),el('p','lead'+(p.no_match?' ho-warn':''),bankSaid(p)),p.bank?el('p','fine',suw('p_when',{when:stamp(p.bank.checked_at)})):null,
    p.no_match?el('p','',suw(o.on?'p_stop':'p_no')):null,p.not_asked?el('p','fine',suw('p_missed',{when:stamp(p.not_asked.checked_at)})):null,
    o.owner?el('div','acts',[b]):el('p','fine',how('owner')),form.box].filter(Boolean));
  return box}
`;

export const HOLDS_CSS = `
.holds { padding: 20px 22px; margin: 0 0 20px; } .holds h2 { margin: 0 0 6px; } .signed-in #view .holds p.lead { max-width: 100ch; margin: 0; } .holds .scroll { margin: 0; } .ho-t { width: 100%; border-collapse: collapse; margin: 10px 0 0; table-layout: fixed; }
.ho-t :is(th, td) { padding: 6px 12px 6px 0 !important; text-align: left; vertical-align: top; border-top: 1px solid var(--border); overflow-wrap: anywhere; } .ho-t thead :is(th, td) { border-top: 0; } .ho-t tr > :first-child { width: 112px; color: var(--muted); }
.ho-warn { color: var(--warn); font-weight: 600; } .ho-acts { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; justify-items: start; } .ho-acts p { margin: 0; } .ho-both { padding-top: 12px; border-top: 1px solid var(--border); }
.ho-form { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--border); max-width: 560px; } .ho-form[hidden] { display: none; } .ho-form .field { width: 100%; } .ho-form .acts { margin-top: 12px; } .ho-form h3 { margin: 0 0 6px; outline: 0; } .ho-says { margin: 0 0 12px; } .ho-err { margin-top: 12px; } .ho-err:empty { display: none; } .ho-err .btn { margin-top: 10px; }
.ho-frees { margin: 0 0 12px; } .ho-frees ul { list-style: none; margin: 6px 0 0; padding: 0; } .ho-frees li { padding: 7px 0; border-top: 1px solid var(--border); overflow-wrap: anywhere; } .ho-frees li:last-child { border-bottom: 1px solid var(--border); } .ho-mine { color: var(--text); overflow-wrap: anywhere; } .ho-bank { display: block; margin-top: 2px; } .ho-said { margin: 0 0 16px; outline: 0; } #payee-bank > .acts { margin-top: 14px; }
@media (max-width: 760px) { .holds { padding: 16px; } .ho-t tr > :first-child { width: 76px; } .ho-t :is(th, td) { padding-right: 8px; } .ho-acts .btn { width: 100%; height: auto !important; min-height: 44px !important; padding: 8px 10px !important; white-space: normal !important; } }
`;

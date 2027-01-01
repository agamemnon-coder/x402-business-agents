// What a person needs while a pilot runs, and could only do with the API (22 Dec 2026, the runbook's gaps):
//   the operator's page   a new start link for a company nobody started (./starterLink.ts), and a pilot's limits with a
//                         reason (POST /v1/admin/tenants/{id}/pilot)
//   the payment's page    Try again for a signed payment of which nothing left (the engine's own retry route, never a
//                         second way to pay), and what happens to one whose answer never came
// Every rule is the API's; the page only shows a button where the API's own answer says it may work.

import { someWords } from "./parts/someWords.js";

export const OPS_WORDS = {
  en: {
    start_none: "Nobody started this company, and no start link works any more.", start_until: "Nobody started this company yet. Its start link works until {day}.",
    start_new: "Make a new start link", start_what: "The older link stops at once. The new one works for 7 days, and only to make the first owner's passkey.",
    start_sure: "Yes, stop the old one and make a new link", start_back: "Not now",
    start_ok: "The new link is ready, and the older one has stopped. You see it once, here.", start_next: "Send it yourself, to a phone number or an address you already had. Not to one from a new e-mail.", copy: "Copy the link",
    start_cut: "Someone had used the older link and linked an account of their own ({who}). That account is unlinked, and their session has ended. If it was not the owner, the older link reached the wrong person.",
    ext_why: "Why more time? Every owner is told.", ext_go: "Extend by 30 days and 100 invoices", e_ext: "Say why in a few words.",
    lim_h: "Limits", lim_now: "{one} a payment, {day} a day, {month} a month, {total} in all, {n} invoices a month", lim_none: "no limit on",
    invoice_max_eur: "A payment, EUR", day_eur: "A day, EUR", month_eur: "A month, EUR", budget_eur: "In all, EUR", invoice_quota: "Invoices a month",
    reason: "Why (needed when a limit goes up)", lim_note: "Test money only. Every owner is told. The reason goes in the company's log and in Purser's, so name no person in it.", save: "Save the limits",
    e_whole: "{field}: a whole number, 1 or more.", e_same: "Nothing changed: these are the limits now.", e_reason: "Say why in a few words: a limit goes up.", saved: "Saved. The owners have been told.",
    by_person: "It was signed with a passkey.", by_code: "Purser's code approved it, within the limit to pay alone. Nobody signed it.",
    again_h: "This payment did not leave", again_b: "Nothing was sent to the bank. Trying again pays exactly the approved terms, once, and every check runs again.", again_why: "Why it stopped: {why}", again_else: "Does the cause stay? Cancel this payment and pay the invoice again: it is then checked and approved again.", again: "Try again", again_who: "An owner can try it again.",
    unchecked_b: "Purser could not check whether this invoice was already paid. Nothing was sent. Try again in a few minutes.", unchecked_still: "Still no answer. Nothing was sent.",
    over_b: "Nothing was paid. Your pilot has ended, so nothing is paid now. Everything stays readable. To go on, open Home and press \"See and choose\".",
    dead_h: "This payment cannot go as it was approved", dead_b: "Nothing was paid. Cancel it, then pay the invoice again: it is then checked and approved again.",
    paid_h: "Another payment for this invoice exists", paid_b: "This one was not sent. The invoice is paid already, a payment of it is on its way, or Purser could not rule that out. Cancel this payment, and do not pay the invoice a second time.",
    stop_h: "Stop: this payment's record is not right", stop_b: "Nothing was paid. What Purser kept is not what was approved, or the approval behind it is missing. Pay and sign nothing for this invoice. Contact Purser first.",
    exp_h: "The time to pay this has passed", exp_b: "Nothing was paid. The invoice can be paid again: it is then checked and approved again.", exp_go: "Make the invoice payable again",
    unk_h: "We do not know yet whether this was paid", unk_b: "The bank gave no answer. Do not pay it another way. Purser looks at the bank again and books exactly this payment if it is there. Nothing is sent again from here.",
    unk_test: "This ran on the test bank inside Purser, and its answer never came. Nobody looks that up by itself. Contact Purser before anything is paid.",
    unk_which: "The answer never came, and this page cannot see which bank it ran on. Do not pay it another way. Open this page again in a few minutes. Does it still say this? Contact Purser.",
    there_h: "Rejected at Airwallex, not paid", there_b: "Somebody rejected, recalled or blocked this transfer in Airwallex. Cancel it there, or resubmit it. Purser sends nothing else for this invoice until Airwallex says it is cancelled.",
    bank_h: "The bank has this payment", bank_b: "It is at the bank. Purser is asking how it ended, and books exactly this payment. Do not pay it by hand. Nothing is sent again from here.",
    mis_h: "The bank answered, and it does not match", mis_b: "The bank has a payment under this payment's number, but not on the approved terms. Nothing more is sent. A person has to look: contact Purser before anything is paid.",
  },
  nl: {
    start_none: "Niemand heeft dit bedrijf gestart, en er werkt geen startlink meer.", start_until: "Niemand heeft dit bedrijf nog gestart. De startlink werkt tot {day}.",
    start_new: "Maak een nieuwe startlink", start_what: "De oude link stopt meteen. De nieuwe werkt 7 dagen, en alleen om de passkey van de eerste eigenaar te maken.",
    start_sure: "Ja, stop de oude en maak een nieuwe link", start_back: "Nu niet",
    start_ok: "De nieuwe link is klaar, en de oude is gestopt. Je ziet hem één keer, hier.", start_next: "Stuur hem zelf, naar een nummer of adres dat je al had. Niet naar een adres uit een nieuwe e-mail.", copy: "Kopieer de link",
    start_cut: "Iemand had de oude link gebruikt en een eigen account gekoppeld ({who}). Dat account is losgekoppeld en de sessie is gestopt. Was het niet de eigenaar, dan kwam de oude link bij de verkeerde terecht.",
    ext_why: "Waarom meer tijd? Elke eigenaar krijgt bericht.", ext_go: "Verleng met 30 dagen en 100 facturen", e_ext: "Zeg in een paar woorden waarom.",
    lim_h: "Limieten", lim_now: "{one} per betaling, {day} per dag, {month} per maand, {total} in totaal, {n} facturen per maand", lim_none: "onbeperkt",
    invoice_max_eur: "Per betaling, EUR", day_eur: "Per dag, EUR", month_eur: "Per maand, EUR", budget_eur: "In totaal, EUR", invoice_quota: "Facturen per maand",
    reason: "Waarom (nodig als een limiet omhoog gaat)", lim_note: "Alleen testgeld. Elke eigenaar krijgt bericht. De reden komt in het logboek van het bedrijf en in dat van Purser, dus noem er geen persoon in.", save: "Bewaar de limieten",
    e_whole: "{field}: een heel getal, 1 of meer.", e_same: "Er is niets veranderd: dit zijn de limieten nu.", e_reason: "Zeg in een paar woorden waarom: er gaat een limiet omhoog.", saved: "Bewaard. De eigenaren hebben bericht gekregen.",
    by_person: "Er is getekend met een passkey.", by_code: "De code van Purser keurde haar goed, binnen de limiet om zelf te betalen. Niemand heeft getekend.",
    again_h: "Deze betaling is niet vertrokken", again_b: "Er is niets naar de bank gestuurd. Opnieuw proberen betaalt precies wat is goedgekeurd, één keer, en elke controle draait opnieuw.", again_why: "Waarom het stopte: {why}", again_else: "Blijft de oorzaak bestaan? Annuleer deze betaling en betaal de factuur opnieuw: ze wordt dan opnieuw gecontroleerd en goedgekeurd.", again: "Probeer opnieuw", again_who: "Een eigenaar kan het opnieuw proberen.",
    unchecked_b: "Purser kon niet nagaan of deze factuur al betaald is. Er is niets verstuurd. Probeer het over een paar minuten opnieuw.", unchecked_still: "Nog steeds geen antwoord. Er is niets verstuurd.",
    over_b: "Er is niets betaald. Je pilot is afgelopen, dus er wordt nu niets betaald. Alles blijft leesbaar. Wil je verder, open dan Start en druk op \"Bekijk en kies\".",
    dead_h: "Deze betaling kan niet zoals ze is goedgekeurd", dead_b: "Er is niets betaald. Annuleer haar en betaal de factuur opnieuw: ze wordt dan opnieuw gecontroleerd en goedgekeurd.",
    paid_h: "Er is al een andere betaling voor deze factuur", paid_b: "Deze is niet verstuurd. De factuur is al betaald, een betaling ervan is onderweg, of Purser kon dat niet uitsluiten. Annuleer deze betaling en betaal de factuur niet nog een keer.",
    stop_h: "Stop: wat van deze betaling is bewaard klopt niet", stop_b: "Er is niets betaald. Wat Purser bewaarde is niet wat is goedgekeurd, of de goedkeuring erachter ontbreekt. Betaal en teken niets voor deze factuur. Neem eerst contact op met Purser.",
    exp_h: "De tijd om dit te betalen is voorbij", exp_b: "Er is niets betaald. De factuur kan opnieuw betaald worden: ze wordt dan opnieuw gecontroleerd en goedgekeurd.", exp_go: "Maak de factuur weer betaalbaar",
    unk_h: "We weten nog niet of dit betaald is", unk_b: "De bank gaf geen antwoord. Betaal het niet op een andere manier. Purser kijkt opnieuw bij de bank en boekt precies deze betaling als ze daar staat. Vanaf hier wordt niets opnieuw gestuurd.",
    unk_test: "Dit liep via de testbank binnen Purser, en het antwoord kwam nooit. Niemand zoekt dat vanzelf op. Neem contact op met Purser voordat er iets wordt betaald.",
    unk_which: "Het antwoord kwam nooit, en deze pagina ziet niet bij welke bank het liep. Betaal het niet op een andere manier. Open deze pagina over een paar minuten opnieuw. Staat dit er dan nog? Neem contact op met Purser.",
    there_h: "Afgewezen bij Airwallex, niet betaald", there_b: "Iemand heeft deze overboeking in Airwallex afgewezen, teruggehaald of geblokkeerd. Annuleer haar daar, of dien haar opnieuw in. Purser stuurt voor deze factuur niets anders tot Airwallex zegt dat ze is geannuleerd.",
    bank_h: "De bank heeft deze betaling", bank_b: "Ze is bij de bank. Purser vraagt na hoe het afliep en boekt precies deze betaling. Betaal het niet met de hand. Vanaf hier wordt niets opnieuw gestuurd.",
    mis_h: "De bank antwoordde, en het klopt niet", mis_b: "De bank heeft een betaling onder het nummer van deze betaling, maar niet op de goedgekeurde voorwaarden. Er wordt niets meer verstuurd. Een mens moet kijken: neem contact op met Purser voordat er iets wordt betaald.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const OPS_JS = String.raw`
${/* --- While a pilot runs (cloud/src/consolePilotOps.ts) ------------------------------------------------------------------- */""}
const OPS_W=` + json(someWords(OPS_WORDS, (k) => k === "unchecked_b" || k === "over_b")) + String.raw`,ops=(k)=>OPS_W[NL?'nl':'en'][k];
const OP_W=` + json(OPS_WORDS) + String.raw`;
const opw=(k,v)=>{let s=OP_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const OP_LIM=['invoice_max_eur','day_eur','month_eur','budget_eur','invoice_quota'];
${/** The limits request from what was typed: only what changed, and a reason once something goes up; or {error}. Pure. */""}
function opsLimits(now,f){const body={};let up=false;
  for(const k of OP_LIM){const raw=String(f[k]??'').trim();if(k==='invoice_quota'&&raw===''&&now[k]===null)continue;
    if(!/^\d{1,9}$/.test(raw)||Number(raw)<1)return {error:opw('e_whole',{field:opw(k)}),field:k};
    const v=Number(raw),was=now[k]??Infinity;if(v===now[k])continue;body[k]=v;if(v>was)up=true}
  if(!Object.keys(body).length)return {error:opw('e_same')};
  const why=String(f.reason||'').trim();if(up&&why.length<3)return {error:opw('e_reason'),field:'reason'};
  if(why.length>=3)body.reason=why;return {body}}
${/** A pilot's window in the operator's list, and more of it: the API needs a reason, so the page asks one first. */""}
function opsPilot(c,call){const P=c.pilot,w=el('span','sub pfpilot',t(P.ended?'cs.pf.pilot_ended':'cs.pf.pilot_runs',{end:String(P.ends_at).slice(0,10),u:P.used,l:P.invoice_limit})),x=btn(t('cs.pf.pilot_extend')),out=el('span','op-ext');
  x.classList.add('sm');x.id='op-extend-'+c.slug;out.setAttribute('role','status');
  x.onclick=()=>{x.hidden=true;const why=el('input','field'),go=btn(opw('ext_go'),'primary'),no=el('button','linkish',opw('start_back')),said=el('span','op-out');no.type='button';why.maxLength=300;why.autocomplete='off';why.id='op-ext-why-'+c.slug;
    const shut=()=>{out.replaceChildren();x.hidden=false;x.focus()};no.onclick=shut;
    go.onclick=async()=>{const reason=why.value.trim();if(reason.length<3){said.replaceChildren(note(opw('e_ext'),'bad'));why.focus();return}
      go.disabled=true;said.replaceChildren();try{const r=await call('/v1/admin/tenants/'+encodeURIComponent(c.id)+'/pilot/window',{days:30,invoices:100,reason}),n=r.window;if(r.waiting){said.replaceChildren(opsAsked(r.waiting));return}if(c.limits){c.limits.invoice_quota=r.invoice_quota;if(c.quotaSaid)c.quotaSaid()}
        w.textContent=t(n.ended?'cs.pf.pilot_ended':'cs.pf.pilot_runs',{end:String(n.ends_at).slice(0,10),u:n.used,l:n.invoice_limit});shut()}
      catch(e){said.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message,'bad'));go.disabled=false}};
    out.replaceChildren(el('label','op-f',[el('span','',opw('ext_why')),why]),el('span','op-acts',[go,no]),said);why.focus()};
  return el('span','pfpilot-w',[w,x,out])}
${/** What waits its day or for a second admin, the emergencies nobody looked back on yet, and ended pilots nobody could be told of: the server's own lines (./platformActs.ts waitLines). */""}
const opsSay=(x)=>x.say[L.lang].replace('{at}',stamp(x.starts_at||x.at)),opsAsked=(w)=>note(opsSay(w),'ok');
function opsWaits(j,call,redraw){if(!j.waits.length)return null;const say=(b)=>b[L.lang],box=el('div','card panel');box.id='op-waits';
  for(const x of j.waits){if(x.h){box.append(el('h2','',say(x.h)));continue}const n=el('textarea','field'),said=el('span');
    box.append(el('p','',opsSay(x)),...(x.note?[el('label','op-f wide',[say(x.note),n])]:[]),el('span','op-acts',(x.do||[]).map((d)=>{const b=btn(say(d.b));
      b.onclick=async()=>{b.disabled=true;try{await call(d.path,x.note?{note:n.value}:{});await redraw()}catch(e){said.replaceChildren(note(e.message,'bad'));b.disabled=false}};return b})),said)}
  return box}
${/** A company's row on the operator's page: its start link while nobody started it, and a pilot's limits. call(path,body): the admin's call with its step-up. */""}
function opsRow(c,call){const kids=[],at='/v1/admin/tenants/'+encodeURIComponent(c.id);
  if(c.start&&!c.closed){const said=el('p','',c.start.link_until?opw('start_until',{day:stamp(c.start.link_until)}):opw('start_none')),out=el('div','op-out');out.setAttribute('role','status');
    const ask=btn(opw('start_new'));ask.id='op-start-'+c.slug;
    ask.onclick=()=>{ask.hidden=true;const yes=btn(opw('start_sure'),'primary'),no=el('button','linkish',opw('start_back'));no.type='button';no.onclick=()=>{out.replaceChildren();ask.hidden=false;ask.focus()};
      yes.onclick=async()=>{yes.disabled=true;try{const j=await call(at+'/starter-link',{});
          ${/* As when the company was made: address and key ride in the fragment, which a browser never sends; kept nowhere. */""}
          const link=CFG.origin+'/#/start?c='+encodeURIComponent(j.tenant.slug)+'&k='+encodeURIComponent(j.api_key),code=el('code','idc',link),cp=btn(opw('copy'),'primary','copy');code.id='op-link-'+c.slug;
          cp.onclick=()=>{navigator.clipboard&&navigator.clipboard.writeText(link)};said.textContent=opw('start_until',{day:stamp(j.expires_at)});
          out.replaceChildren(note(opw('start_ok'),'ok'),...(j.unlinked&&j.unlinked.length?[note(opw('start_cut',{who:j.unlinked.map((p)=>({google:'Google',microsoft:'Microsoft',github:'GitHub',apple:'Apple'})[p]||p).join(', ')}),'warn')]:[]),el('div','op-link',[code,cp]),el('p','fine',opw('start_next')))}
        catch(e){out.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message,'bad'));ask.hidden=false}};
      out.replaceChildren(el('p','fine',opw('start_what')),el('div','op-acts',[yes,no]));yes.focus()};
    kids.push(el('div','op-start',[said,ask,out]))}
  if(c.limits){let now=c.limits;const F={},euro=(v)=>'€'+Number(v).toLocaleString(NL?'nl-NL':'en-GB');
    const line=el('span','sub',''),say=()=>{line.textContent=opw('lim_now',{one:euro(now.invoice_max_eur),day:euro(now.day_eur),month:euro(now.month_eur),total:euro(now.budget_eur),n:now.invoice_quota??opw('lim_none')})};say();
    ${/* The extension above raises the invoices a month too: said here at once, and in its field. */""}
    c.quotaSaid=()=>{now={...now,invoice_quota:c.limits.invoice_quota};say();F.invoice_quota.value=now.invoice_quota===null?'':String(now.invoice_quota)};
    const add=(k,o)=>{const i=el('input','field');i.id='op-'+k.split('_').join('-')+'-'+c.slug;i.autocomplete='off';Object.assign(i,o||{});F[k]=i;return el('label','op-f'+(k==='reason'?' wide':''),[el('span','',opw(k)),i])};
    const save=btn(opw('save'),'primary'),out=el('div','op-out');out.setAttribute('role','status');
    const grid=el('div','op-g',[...OP_LIM.map((k)=>add(k,{inputMode:'numeric',value:now[k]===null?'':String(now[k])})),add('reason',{maxLength:300})]);
    save.onclick=async()=>{const f={};for(const k in F)f[k]=F[k].value;const r=opsLimits(now,f);if(r.error){out.replaceChildren(note(r.error,'bad'));if(r.field)F[r.field].focus();return}
      save.disabled=true;out.replaceChildren();try{const w=(await call(at+'/pilot',r.body)).waiting;if(w){out.replaceChildren(opsAsked(w));return}now={...now};for(const k of OP_LIM)if(k in r.body)now[k]=r.body[k];say();F.reason.value='';out.replaceChildren(note(opw('saved'),'ok'))}
      catch(e){out.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message,'bad'))}finally{save.disabled=false}};
    const d=el('details','op-lim',[el('summary','',[el('b','',opw('lim_h')),' ',line]),grid,el('p','fine',opw('lim_note')),el('div','op-acts',[save]),out]);d.id='op-limits-'+c.slug;kids.push(d)}
  if(!kids.length)return null;
  const td=el('td','op-cell',kids);td.colSpan=5;return el('tr','op-row',[td])}
${/** What to say, and what to offer, for an approved payment that did not go through (ProposalView.again, src/engine/host.ts):
 *  heading, words, who approved, why, action. "Pay it again" is said only for a check that a new payment can pass: a refusal
 *  this page does not know, or one that may be a tamper, says stop. bank: from the payment's own record; null: not known. over: the pilot's last day is over. Pure. */""}
const OP_ANEW=['payee_changed','payee_no_match','quote','paused_since'],OP_OTHER=['already_paid','payout_underway','filed_at_own_bank','paid_before_restore'];
const opsOver=(eng)=>!!(eng&&eng.pilot_ends_at&&!(Date.parse(eng.pilot_ends_at)>Date.now()));
const opsAgain=(a,write,bank,over)=>{const s=a&&a.state,why=a&&a.why?opw('again_why',{why:typeof nx==='function'?nx(a.why):a.why}):null,by=a&&a.by?opw(a.by==='code'?'by_code':'by_person'):null;
  ${/* After a pilot's last day nothing is paid (cloud/src/pilotWindow.ts pilotOver): no second try and nothing to make payable. */""}
  if(over&&['not_started','stopped','expired'].includes(s))return {h:opw(s==='expired'?'exp_h':'again_h'),b:opw('over_b'),by:s==='expired'?null:by,why:null,tone:'warn',go:null,who:null};
  ${/* The look-up for another payment gave no answer: nothing was found, so the same signed payment may be tried again later, and nobody pays it another way. */""}
  if(s==='stopped'&&a.check==='payment_unchecked')return {h:opw('again_h'),b:opw('unchecked_b'),by,${/* Which batch at the bank could not be read, why, and what a person can do: the engine's own sentence. */""}
    why:/ could not be read in full/.test(a.why||'')?why:null,tone:'warn',go:write?'retry':null,who:write?null:opw('again_who')};
  if(s==='not_started'||s==='stopped')return {h:opw('again_h'),b:opw('again_b'),by,why,tone:'warn',go:write?'retry':null,who:write?s==='stopped'?opw('again_else'):null:opw('again_who')};
  if(s==='dead'){const k=OP_OTHER.includes(a.check)?'paid':OP_ANEW.includes(a.check)?'dead':'stop';return {h:opw(k+'_h'),b:opw(k+'_b'),by:null,why,tone:'bad',go:null,who:null}}
  if(s==='expired')return {h:opw('exp_h'),b:opw('exp_b'),by:null,why:null,tone:'warn',go:write?'free':null,who:null};
  if(s==='unknown')return {h:opw('unk_h'),b:opw(bank==='airwallex'?'unk_b':bank==='simulated'?'unk_test':'unk_which'),by:null,why:null,tone:'warn',go:null,who:null};
  if(s==='refused_there')return {h:opw('there_h'),b:opw('there_b'),by:null,why:null,tone:'warn',go:null,who:null};
  if(s==='at_bank')return {h:opw('bank_h'),b:opw('bank_b'),by:null,why:null,tone:'warn',go:null,who:null};
  if(s==='mismatch')return {h:opw('mis_h'),b:opw('mis_b'),by:null,why:null,tone:'bad',go:null,who:null};
  return null};
${/** The block on the payment's page. look(proposal,bank,eng) draws it, or hides it. o.write: may try again (admin); o.fresh(): the page read again. */""}
function payAgain(o){const box=el('section','card panel op-again');box.id='pay-again';box.hidden=true;
  const look=(p,bank,eng)=>{const v=opsAgain(p&&p.again,o.write,bank,opsOver(eng));box.hidden=!v;if(!v){box.replaceChildren();return}
    const said=el('div','op-out');said.setAttribute('role','status');let b=null;
    if(v.go){b=btn(opw(v.go==='retry'?'again':'exp_go'),'primary');b.id='pay-again-go';
      b.onclick=async()=>{b.disabled=true;said.replaceChildren();try{
        if(v.go==='free'){await engineCall('/v1/engine/sync',{method:'POST'});await o.fresh();return}
        ${/* never_left: the server refuses it when the bank may have the payment after all, whatever this page still shows. */""}
        const r=await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id)+'/retry',{method:'POST',body:{never_left:true}}),err=r.settled&&r.settled.error;
        if(!err){await o.fresh();return}
        const q=(await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id))).proposal;look(q,bank,await engineStatus());if(!box.hidden)box.append(q.again.check==='payment_unchecked'?note(opw('unchecked_still'),'warn'):note(err,'bad'));else await o.fresh()}
        catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}}}
    box.replaceChildren(...[el('h2','',v.h),el('p',v.tone==='bad'?'op-bad':'',(v.by?v.by+' ':'')+v.b),v.why?el('p','fine',v.why):null,v.who?el('p','fine',v.who):null,b?el('div','op-acts',[b]):null,said].filter(Boolean))};
  box.look=look;return box}
`;

export const OPS_CSS = `
.pft tr.op-row td { border-top: 0; padding-top: 0; } .op-cell > * + * { margin-top: 12px; } .op-start { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; } .op-start > p { margin: 0; flex: 0 1 auto; } .op-out { flex-basis: 100%; min-width: 0; } .op-out:empty { display: none; } .op-out p { margin: 0 0 8px; }
.op-acts { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; } .op-link { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 8px 0; } .op-link code { flex: 1 1 260px; min-width: 0; overflow-wrap: anywhere; word-break: break-all; white-space: normal; }
.op-lim summary { cursor: pointer; padding: 6px 0; } .op-lim summary .sub { display: inline; font-weight: 400; } .op-lim .op-acts { margin: 12px 0; } .op-lim .op-out p { margin: 0; } .op-g { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 12px 0; } .op-f { display: grid; gap: 5px; font-size: 14px; } .op-f.wide { grid-column: 1 / -1; } .op-f .field { width: 100%; min-width: 0; }
.op-ext { flex-basis: 100%; display: grid; gap: 8px; } .op-ext:empty { display: none; } .op-ext .op-out p { margin: 0; }
.op-again > * { margin: 0; } .op-again > * + * { margin-top: 12px; } .op-again .op-bad { font-weight: 600; } .op-again .op-out:empty { display: none; }
@media (max-width: 760px) { .pft tr.op-row { padding-top: 0; border-top: 0; } }
`;

// What a person needs while a pilot runs, and could only do with the API (22 Dec 2026, the runbook's gaps):
//   the operator's page   a new start link for a company nobody started (./starterLink.ts), and a pilot's limits with a
//                         reason (POST /v1/admin/tenants/{id}/pilot)
//   the payment's page    Try again for a signed payment of which nothing left (the engine's own retry route, never a
//                         second way to pay), and what happens to one whose answer never came
// Every rule is the API's; the page only shows a button where the API's own answer says it may work.

export const OPS_WORDS = {
  en: {
    start_none: "Nobody started this company, and no start link works any more.", start_until: "Nobody started this company yet. Its start link works until {day}.",
    start_new: "Make a new start link", start_what: "The older link stops at once. The new one works for 7 days, and only to make the first owner's passkey.",
    start_sure: "Yes, stop the old one and make a new link", start_back: "Not now",
    start_ok: "The new link is ready, and the older one has stopped. You see it once, here.", start_next: "Send it yourself, to a phone number or an address you already had. Not to one from a new e-mail.", copy: "Copy the link",
    lim_h: "Limits", lim_now: "{one} a payment, {day} a day, {month} a month, {total} in all, {n} invoices a month", lim_none: "no limit on",
    invoice_max_eur: "A payment, EUR", day_eur: "A day, EUR", month_eur: "A month, EUR", budget_eur: "In all, EUR", invoice_quota: "Invoices a month",
    reason: "Why (needed when a limit goes up)", lim_note: "Test money only. Every owner is told. The reason goes in the company's log and in Purser's, so name no person in it.", save: "Save the limits",
    e_whole: "{field}: a whole number, 1 or more.", e_same: "Nothing changed: these are the limits now.", e_reason: "Say why in a few words: a limit goes up.", saved: "Saved. The owners have been told.",
    again_h: "This payment did not leave", again_b: "The CFO signed it, and nothing was sent to the bank. Trying again pays exactly the signed terms, once, and every check runs again.", again_why: "Why it stopped: {why}", again_else: "Does the cause stay? Cancel this payment and pay the invoice again, with a new signature.", again: "Try again", again_who: "An owner can try it again.",
    dead_h: "This payment cannot go as it was signed", dead_b: "Nothing was paid. Cancel it, then pay the invoice again: that needs a new signature.",
    exp_h: "The time to pay this has passed", exp_b: "Nothing was paid. The invoice can be paid again, with a new signature.", exp_go: "Make the invoice payable again",
    unk_h: "We do not know yet whether this was paid", unk_b: "The bank gave no answer. Do not pay it another way. Purser looks at the bank again and books exactly this payment if it is there. Nothing is sent again from here.",
    unk_test: "This ran on the test bank inside Purser, and its answer never came. Nobody looks that up by itself. Contact Purser before anything is paid.",
    unk_person: "What the bank shows does not match what was signed, so a person has to look. Contact Purser before anything is paid.",
  },
  nl: {
    start_none: "Niemand heeft dit bedrijf gestart, en er werkt geen startlink meer.", start_until: "Niemand heeft dit bedrijf nog gestart. De startlink werkt tot {day}.",
    start_new: "Maak een nieuwe startlink", start_what: "De oude link stopt meteen. De nieuwe werkt 7 dagen, en alleen om de passkey van de eerste eigenaar te maken.",
    start_sure: "Ja, stop de oude en maak een nieuwe link", start_back: "Nu niet",
    start_ok: "De nieuwe link is klaar, en de oude is gestopt. Je ziet hem één keer, hier.", start_next: "Stuur hem zelf, naar een nummer of adres dat je al had. Niet naar een adres uit een nieuwe e-mail.", copy: "Kopieer de link",
    lim_h: "Limieten", lim_now: "{one} per betaling, {day} per dag, {month} per maand, {total} in totaal, {n} facturen per maand", lim_none: "onbeperkt",
    invoice_max_eur: "Per betaling, EUR", day_eur: "Per dag, EUR", month_eur: "Per maand, EUR", budget_eur: "In totaal, EUR", invoice_quota: "Facturen per maand",
    reason: "Waarom (nodig als een limiet omhoog gaat)", lim_note: "Alleen testgeld. Elke eigenaar krijgt bericht. De reden komt in het logboek van het bedrijf en in dat van Purser, dus noem er geen persoon in.", save: "Bewaar de limieten",
    e_whole: "{field}: een heel getal, 1 of meer.", e_same: "Er is niets veranderd: dit zijn de limieten nu.", e_reason: "Zeg in een paar woorden waarom: er gaat een limiet omhoog.", saved: "Bewaard. De eigenaren hebben bericht gekregen.",
    again_h: "Deze betaling is niet vertrokken", again_b: "De CFO heeft getekend, en er is niets naar de bank gestuurd. Opnieuw proberen betaalt precies wat is getekend, één keer, en elke controle draait opnieuw.", again_why: "Waarom het stopte: {why}", again_else: "Blijft de oorzaak bestaan? Annuleer deze betaling en betaal de factuur opnieuw, met een nieuwe handtekening.", again: "Probeer opnieuw", again_who: "Een eigenaar kan het opnieuw proberen.",
    dead_h: "Deze betaling kan niet zoals ze is getekend", dead_b: "Er is niets betaald. Annuleer haar en betaal de factuur opnieuw: daar is een nieuwe handtekening voor nodig.",
    exp_h: "De tijd om dit te betalen is voorbij", exp_b: "Er is niets betaald. De factuur kan opnieuw betaald worden, met een nieuwe handtekening.", exp_go: "Maak de factuur weer betaalbaar",
    unk_h: "We weten nog niet of dit betaald is", unk_b: "De bank gaf geen antwoord. Betaal het niet op een andere manier. Purser kijkt opnieuw bij de bank en boekt precies deze betaling als ze daar staat. Vanaf hier wordt niets opnieuw gestuurd.",
    unk_test: "Dit liep via de testbank binnen Purser, en het antwoord kwam nooit. Niemand zoekt dat vanzelf op. Neem contact op met Purser voordat er iets wordt betaald.",
    unk_person: "Wat de bank toont klopt niet met wat is getekend, dus een mens moet kijken. Neem contact op met Purser voordat er iets wordt betaald.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const OPS_JS = String.raw`
// --- While a pilot runs (cloud/src/consolePilotOps.ts) -------------------------------------------------------------------
const OP_W=` + json(OPS_WORDS) + String.raw`;
const opw=(k,v)=>{let s=OP_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const OP_LIM=['invoice_max_eur','day_eur','month_eur','budget_eur','invoice_quota'];
/** The limits request from what was typed: only what changed, and a reason once something goes up; or {error}. Pure. */
function opsLimits(now,f){const body={};let up=false;
  for(const k of OP_LIM){const raw=String(f[k]??'').trim();if(k==='invoice_quota'&&raw===''&&now[k]===null)continue;
    if(!/^\d{1,9}$/.test(raw)||Number(raw)<1)return {error:opw('e_whole',{field:opw(k)}),field:k};
    const v=Number(raw),was=now[k]??Infinity;if(v===now[k])continue;body[k]=v;if(v>was)up=true}
  if(!Object.keys(body).length)return {error:opw('e_same')};
  const why=String(f.reason||'').trim();if(up&&why.length<3)return {error:opw('e_reason'),field:'reason'};
  if(why.length>=3)body.reason=why;return {body}}
/** A company's row on the operator's page: its start link while nobody started it, and a pilot's limits. call(path,body): the admin's call with its step-up. */
function opsRow(c,call){const kids=[],at='/v1/admin/tenants/'+encodeURIComponent(c.id);
  if(c.start&&!c.closed){const said=el('p','',c.start.link_until?opw('start_until',{day:stamp(c.start.link_until)}):opw('start_none')),out=el('div','op-out');out.setAttribute('role','status');
    const ask=btn(opw('start_new'));ask.id='op-start-'+c.slug;
    ask.onclick=()=>{ask.hidden=true;const yes=btn(opw('start_sure'),'primary'),no=el('button','linkish',opw('start_back'));no.type='button';no.onclick=()=>{out.replaceChildren();ask.hidden=false;ask.focus()};
      yes.onclick=async()=>{yes.disabled=true;try{const j=await call(at+'/starter-link',{});
          // As when the company was made: address and key ride in the fragment, which a browser never sends; kept nowhere.
          const link=CFG.origin+'/#/start?c='+encodeURIComponent(j.tenant.slug)+'&k='+encodeURIComponent(j.api_key),code=el('code','idc',link),cp=btn(opw('copy'),'primary','copy');code.id='op-link-'+c.slug;
          cp.onclick=()=>{navigator.clipboard&&navigator.clipboard.writeText(link)};said.textContent=opw('start_until',{day:stamp(j.expires_at)});
          out.replaceChildren(note(opw('start_ok'),'ok'),el('div','op-link',[code,cp]),el('p','fine',opw('start_next')))}
        catch(e){out.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message,'bad'));ask.hidden=false}};
      out.replaceChildren(el('p','fine',opw('start_what')),el('div','op-acts',[yes,no]));yes.focus()};
    kids.push(el('div','op-start',[said,ask,out]))}
  if(c.limits){let now=c.limits;const F={},euro=(v)=>'€'+Number(v).toLocaleString(NL?'nl-NL':'en-GB');
    const line=el('span','sub',''),say=()=>{line.textContent=opw('lim_now',{one:euro(now.invoice_max_eur),day:euro(now.day_eur),month:euro(now.month_eur),total:euro(now.budget_eur),n:now.invoice_quota??opw('lim_none')})};say();
    const add=(k,o)=>{const i=el('input','field');i.id='op-'+k.split('_').join('-')+'-'+c.slug;i.autocomplete='off';Object.assign(i,o||{});F[k]=i;return el('label','op-f'+(k==='reason'?' wide':''),[el('span','',opw(k)),i])};
    const save=btn(opw('save'),'primary'),out=el('div','op-out');out.setAttribute('role','status');
    const grid=el('div','op-g',[...OP_LIM.map((k)=>add(k,{inputMode:'numeric',value:now[k]===null?'':String(now[k])})),add('reason',{maxLength:300})]);
    save.onclick=async()=>{const f={};for(const k in F)f[k]=F[k].value;const r=opsLimits(now,f);if(r.error){out.replaceChildren(note(r.error,'bad'));if(r.field)F[r.field].focus();return}
      save.disabled=true;out.replaceChildren();try{await call(at+'/pilot',r.body);now={...now};for(const k of OP_LIM)if(k in r.body)now[k]=r.body[k];say();F.reason.value='';out.replaceChildren(note(opw('saved'),'ok'))}
      catch(e){out.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message,'bad'))}finally{save.disabled=false}};
    const d=el('details','op-lim',[el('summary','',[el('b','',opw('lim_h')),' ',line]),grid,el('p','fine',opw('lim_note')),el('div','op-acts',[save]),out]);d.id='op-limits-'+c.slug;kids.push(d)}
  if(!kids.length)return null;
  const td=el('td','op-cell',kids);td.colSpan=5;return el('tr','op-row',[td])}
/** What to say, and what to offer, for a signed payment that did not go through (ProposalView.again, src/engine/host.ts): [heading, words, why, action]. Pure. */
const opsAgain=(a,write,bank)=>{const s=a&&a.state,why=a&&a.why?opw('again_why',{why:a.why}):null;
  if(s==='not_started'||s==='stopped')return {h:opw('again_h'),b:opw('again_b'),why,tone:'warn',go:write?'retry':null,who:write?s==='stopped'?opw('again_else'):null:opw('again_who')};
  if(s==='dead')return {h:opw('dead_h'),b:opw('dead_b'),why,tone:'bad',go:null,who:null};
  if(s==='expired')return {h:opw('exp_h'),b:opw('exp_b'),why:null,tone:'warn',go:write?'free':null,who:null};
  if(s==='unknown'||s==='mismatch')return {h:opw('unk_h'),b:opw(s!=='unknown'?'unk_person':bank==='airwallex'?'unk_b':'unk_test'),why:null,tone:s==='unknown'?'warn':'bad',go:null,who:null};
  return null};
/** The block on the payment's page. look(proposal,bank) draws it, or hides it. o.write: may try again (admin); o.fresh(): the page read again. */
function payAgain(o){const box=el('section','card panel op-again');box.id='pay-again';box.hidden=true;
  const look=(p,bank)=>{const v=opsAgain(p&&p.again,o.write,bank);box.hidden=!v;if(!v){box.replaceChildren();return}
    const said=el('div','op-out');said.setAttribute('role','status');let b=null;
    if(v.go){b=btn(opw(v.go==='retry'?'again':'exp_go'),'primary');b.id='pay-again-go';
      b.onclick=async()=>{b.disabled=true;said.replaceChildren();try{
        if(v.go==='free'){await engineCall('/v1/engine/sync',{method:'POST'});await o.fresh();return}
        // never_left: the server refuses it when the bank may have the payment after all, whatever this page still shows.
        const r=await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id)+'/retry',{method:'POST',body:{never_left:true}}),err=r.settled&&r.settled.error;
        if(!err){await o.fresh();return}
        const q=(await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id))).proposal;look(q,bank);if(!box.hidden)box.append(note(err,'bad'));else await o.fresh()}
        catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}}}
    box.replaceChildren(...[el('h2','',v.h),el('p',v.tone==='bad'?'op-bad':'',v.b),v.why?el('p','fine',v.why):null,v.who?el('p','fine',v.who):null,b?el('div','op-acts',[b]):null,said].filter(Boolean))};
  box.look=look;return box}
`;

export const OPS_CSS = `
.pft tr.op-row td { border-top: 0; padding-top: 0; } .op-cell > * + * { margin-top: 12px; } .op-start { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; } .op-start > p { margin: 0; flex: 0 1 auto; } .op-out { flex-basis: 100%; min-width: 0; } .op-out:empty { display: none; } .op-out p { margin: 0 0 8px; }
.op-acts { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; } .op-link { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 8px 0; } .op-link code { flex: 1 1 260px; min-width: 0; overflow-wrap: anywhere; word-break: break-all; white-space: normal; }
.op-lim summary { cursor: pointer; padding: 6px 0; } .op-lim summary .sub { display: inline; font-weight: 400; } .op-lim .op-acts { margin: 12px 0; } .op-lim .op-out p { margin: 0; } .op-g { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 12px 0; } .op-f { display: grid; gap: 5px; font-size: 14px; } .op-f.wide { grid-column: 1 / -1; } .op-f .field { width: 100%; min-width: 0; }
.op-again > * { margin: 0; } .op-again > * + * { margin-top: 12px; } .op-again .op-bad { font-weight: 600; } .op-again .op-out:empty { display: none; }
@media (max-width: 760px) { .pft tr.op-row { padding-top: 0; border-top: 0; } }
`;

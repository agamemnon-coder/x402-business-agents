// "Paid by itself" in the console (1 Jan 2027; docs/security/payment-controls.md "5. Paid by itself"): one row on the Security
// settings page (./securitySettingsView.ts) and one sentence on the invoice's own page (./consoleUi.ts).
//
//   ssSelf(...)     the rule in plain words with what is used of today; "Set up" or "Change" opens three fields, and what makes
//                   it less strict goes to the CFO's signature like every other rule; "Switch off" counts at once
//   selfPaySaid(..) who paid it ("Paid by itself, within the rule you signed on 3 January"), or why it waits, in one sentence
//
// It shows what the API answers and decides nothing. Elements only through el(), text as text. English and Dutch here.
import type { SelfPayWhy } from "../../src/engine/selfPay.js";

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const SELF_PAY_WORDS = {
  en: {
    lab: "Paid by itself", h: "Invoices that come by mail", p: "From a supplier you paid before: paid at once, and nobody has to press Pay. At any doubt it waits for you.", off: "Off: somebody presses Pay for every invoice.",
    on: "Up to {each} for one invoice, {n} a day and {day} a day.", used: "Signed on {at}. Today {k} of {n}, together {sum}.", used0: "Signed on {at}. None yet today.",
    dead: "It stands still: no valid signature is behind this rule any more. Set it up again and sign it.", nolimit: "Nothing is paid by itself yet: first say up to which amount Purser may pay without a signature. That is under Limits for agents and cards.", low: "Above {amt} you still sign: that is your limit for paying without a signature.",
    set: "Set up", change: "Change", stop: "Switch off", go: "Save", each: "Most for one invoice, in euros", n: "Most invoices a day", day: "Most in one day, in euros",
    err: "For one invoice 1 to 10,000 euros, 1 to 50 invoices a day, and for a day at least the amount of one and at most 100,000.",
  },
  nl: {
    lab: "Vanzelf betaald", h: "Facturen die per mail komen", p: "Van een leverancier die je al eerder betaalde: meteen betaald, en niemand hoeft op Betaal te drukken. Bij elke twijfel wacht hij op jou.", off: "Uit: bij elke factuur drukt iemand op Betaal.",
    on: "Tot {each} per factuur, {n} per dag en {day} per dag.", used: "Getekend op {at}. Vandaag {k} van de {n}, samen {sum}.", used0: "Getekend op {at}. Vandaag nog geen.",
    dead: "Het staat stil: achter deze regel staat geen geldige handtekening meer. Stel hem opnieuw in en teken hem.", nolimit: "Er wordt nog niets vanzelf betaald: zeg eerst tot welk bedrag Purser zonder handtekening mag betalen. Dat staat bij Limieten voor agents en kaarten.", low: "Boven {amt} teken je nog steeds: dat is je limiet voor betalen zonder handtekening.",
    set: "Instellen", change: "Wijzig", stop: "Zet uit", go: "Opslaan", each: "Hoogstens per factuur, in euro's", n: "Hoogstens zoveel facturen per dag", day: "Hoogstens op één dag, in euro's",
    err: "Per factuur 1 tot 10.000 euro, 1 tot 50 facturen per dag, en per dag minstens het bedrag van één factuur en hoogstens 100.000.",
  },
} as const;

type Why = Record<SelfPayWhy | "started" | "no" | "paid_you" | "paid_cfo", string>;
export const SELF_PAID_WORDS: { en: Why; nl: Why } = {
  en: {
    no: "Not paid by itself.", paid_you: "Paid by itself, within the rule you signed on {at}.", paid_cfo: "Paid by itself, within the rule your CFO signed on {at}.",
    started: "Purser started this payment and did not hear how it ended. See what its status says before you pay it.",
    source: "It did not come in by mail.", sender: "The mail server could not confirm who sent the mail.", sender_new: "From this address you have not paid an invoice of this supplier before.", supplier: "The supplier or its account is not on file like this, or still waits for a call.",
    finding: "One of the checks asks a person to look first.", over_limit: "It is more than Purser may pay without a signature.", day_cap: "The most for that day was reached.", same_bill: "It may be the same bill as another one, or be paid already.", stopped: "Payments stood still at that moment.",
    several_in_mail: "The mail brought more than this one invoice.", not_payable: "It was no ordinary invoice in euros that was ready to pay.", not_known: "Purser could not tell for sure, so it did not pay.", off: "The rule was off at that moment.", not_signed: "The rule had no valid signature at that moment.",
  },
  nl: {
    no: "Niet vanzelf betaald.", paid_you: "Vanzelf betaald, binnen de regel die jij op {at} tekende.", paid_cfo: "Vanzelf betaald, binnen de regel die je CFO op {at} tekende.",
    started: "Purser begon deze betaling en hoorde niet hoe het afliep. Kijk wat de status zegt voor je betaalt.",
    source: "Hij kwam niet per mail binnen.", sender: "De mailserver kon niet bevestigen wie de mail stuurde.", sender_new: "Vanaf dit adres betaalde je nog niet eerder een factuur van deze leverancier.", supplier: "De leverancier of zijn rekening staat niet zo bij je vast, of wacht nog op een telefoontje.",
    finding: "Een van de controles vraagt dat er eerst iemand kijkt.", over_limit: "Het is meer dan Purser zonder handtekening mag betalen.", day_cap: "Het meeste voor die dag was bereikt.", same_bill: "Dit kan dezelfde factuur zijn als een andere, of al betaald zijn.", stopped: "Betalingen stonden op dat moment stil.",
    several_in_mail: "In de mail zat meer dan deze ene factuur.", not_payable: "Het was geen gewone factuur in euro's die klaarstond.", not_known: "Purser wist het niet zeker, dus betaalde hij niet.", off: "De regel stond op dat moment uit.", not_signed: "De regel had op dat moment geen geldige handtekening.",
  },
};

export const SELF_PAY_JS = String.raw`
${/* --- Paid by itself (./selfPayView.ts) ------------------------------------------------------------------------------- */""}
const SP_W=` + json(SELF_PAY_WORDS) + String.raw`;
function ssSelf(area,eng,V,may,m){const s=(area.groups.find((g)=>g.id==='self_pay')||{settings:[]}).settings[0];if(!s)return null;
  const w=(k,v)=>{let x=SP_W[NL?'nl':'en'][k];for(const [a,b] of Object.entries(v||{}))x=x.split('{'+a+'}').join(String(b));return x},eur=(c)=>ma('EUR',(c/100).toFixed(2)),round=(a)=>ma('EUR',a).replace(/[.,]00$/,'');
  let S=area.self_pay||{},now=s.value;const set=btn('',''),off=btn(w('stop'),''),row=ssRow(w('h'),'\u00a0',[set,off],{id:'ss-self',off:w('off')}),desc=row.querySelector('.set-rd'),used=el('span','sp-used'),hint=el('p','sp-hint'),box=el('form','ss-form');
  box.hidden=true;box.noValidate=true;row.append(hint,box);
  const parts=()=>/^EUR (\S+) each, (\d+) a day, EUR (\S+) a day$/.exec(now),signed=(at)=>new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',year:'numeric'}).format(new Date(at));
  const say=()=>{const r=parts(),lim=V['ap.alone_eur'],top=lim?Number(lim):eng&&eng.practice_limit?Number(eng.practice_limit.amount):0;set.textContent=w(r?'change':'set');set.hidden=off.hidden=!may;if(!r)off.hidden=true;
    desc.replaceChildren(r?w('on',{each:round(r[1]),n:r[2],day:round(r[3])}):w('p'),used);row.classList.toggle('on',!!r);
    used.textContent=r&&S.signed?w(S.today?'used':'used0',{at:signed(S.signed),k:S.today,n:r[2],sum:eur(S.today_cents||0)}):'';
    hint.textContent=!r?(S.unsigned?w('dead'):''):!top?w('nolimit'):top<Number(r[1])?w('low',{amt:round(top.toFixed(2))}):'';hint.hidden=!hint.textContent;row.say(!r&&!S.unsigned)};
  const send=async(to,b)=>{b.disabled=true;row.said();
    try{const r=await api('/v1/engine/policy/security',{method:'POST',body:{changes:[{key:s.key,to}]}});box.hidden=true;
      if(r.proposal){const a=el('a','btn primary',ssw('sign_b'));a.href='/approve/'+encodeURIComponent(r.proposal.id);row.said(note(ssw('sign'),'warn'),m.scopes.includes('approve')||m.approves?el('div','row2',[a]):note(ssw('sign_cfo'),'info'))}
      else{now=V[s.key]=to;if(!to)S={};row.said(note(ssw('done'),'ok'))}}
    catch(e){if(e instanceof Expired)throw e;row.said(note(e.message||String(e),'bad'))}finally{b.disabled=false;say()}};
  off.onclick=()=>send('',off);
  set.onclick=()=>{const r=parts()||['','250.00','5','1000.00'],f=[1,2,3].map((k)=>{const i=el('input','field');i.type='text';i.inputMode=k===2?'numeric':'decimal';i.autocomplete='off';i.maxLength=10;i.value=NL?r[k].replace('.',','):r[k];return i}),go=btn(w('go'),'primary'),no=btn(ssw('cancel'),'');go.type='submit';
    no.onclick=()=>{box.hidden=true;set.hidden=false;off.hidden=!parts();set.focus()};
    box.onsubmit=(e)=>{e.preventDefault();const v=f.map((i)=>i.value.trim().replace(',','.')),am=(x)=>/^\d{1,6}(\.\d{2})?$/.test(x)?Number(x).toFixed(2):'',a=am(v[0]),d=am(v[2]),n=/^\d{1,2}$/.test(v[1])?Number(v[1]):0;
      if(!a||!d||n<1||n>50||Number(a)<1||Number(a)>1e4||Number(d)<Number(a)||Number(d)>1e5){row.said(note(w('err'),'bad'));f[!a||Number(a)<1||Number(a)>1e4?0:n<1||n>50?1:2].focus();return}send('EUR '+a+' each, '+n+' a day, EUR '+d+' a day',go)};
    box.replaceChildren(fld(w('each'),f[0]),fld(w('n'),f[1]),fld(w('day'),f[2]),el('div','row2',[go,no]));row.said();box.hidden=false;set.hidden=off.hidden=true;f[0].focus()};
  say();return el('div','sp-self',[el('div','lab',[el('h2','',w('lab'))]),settingsCard([row],{cls:'ss-card'})])}
`;

export const SELF_PAID_JS = String.raw`
const SP_I=` + json(SELF_PAID_WORDS) + String.raw`;
${/* On the invoice's own page (./consoleUi.ts). One that a check holds says why on top of the page already. */""}
function selfPaySaid(x,status,signs){const W=SP_I[NL?'nl':'en'];if(!x)return null;
  if(x.self_paid){const d=new Date(x.self_paid.signed_at),y=d.getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{};
    return el('p','sp-line',W[signs?'paid_you':'paid_cfo'].split('{at}').join(nb(new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',...y}).format(d))))}
  const r=x.self_pay;if(!r||!['ready','waiting_cfo'].includes(status))return null;
  return el('p','sp-line',[el('b','',W.no),' ',W[r.outcome==='started'?'started':r.why]||W.not_known])}
`;

export const SELF_PAY_CSS = `
.signed-in #view .sp-self { max-width: 760px; margin-top: 28px; }
:root:root body.signed-in #view .sp-self > .ss-card { padding: 4px 0; } :root:root body.signed-in #view .sp-self #ss-self { margin: 0; }
.signed-in #view #ss-self .set-rc { display: flex; flex-wrap: wrap; gap: 8px; } .signed-in #view #ss-self.on .set-rd { font-size: 18px; font-weight: 600; line-height: 1.4; color: var(--text); }
.signed-in #view #ss-self .sp-used { display: block; margin-top: 4px; font-size: 16px; font-weight: 400; } .signed-in #view #ss-self .sp-used:empty { display: none; }
:root:root body.signed-in #view #ss-self > p { font-size: 16px; line-height: 1.5; } :root:root body #view #ss-self .sp-hint { color: var(--warn); font-weight: 560; }
@media (min-width: 700px) { .signed-in #view #ss-self .ss-form { grid-template-columns: repeat(3, 1fr); align-items: end; max-width: none; } #ss-self .ss-form .row2 { grid-column: 1 / -1; } }
`;
export const SELF_PAID_CSS = `
.signed-in #view .sp-line { margin: 8px 0 0; max-width: 62ch; font-size: 16px; line-height: 1.5; }
`;

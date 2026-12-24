// "Something went wrong" (24 Dec 2026): the calm way through a payment that was wrong, and the company's register of them.
//   #/wrong/{payment}   what was wrong, in one choice; an open case of this payment opens instead
//   #/cases/{id}        five steps: stop, the bank, two mails, the evidence, close
//   #/cases             the register, and the question to an owner when a cause came back
// It shows what the routes answer (./wrongCases.ts). It approves, pays, lifts and sends nothing: stopping goes through the
// case's own route or the stop every page has, the mails are drafts, and what a person did is what that person says here.
// Texts of a supplier or a person are text.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const CASES_WORDS = {
  en: {
    h: "Something went wrong", lede: "First say what is wrong. Nothing is stopped, sent or paid by this.", open_b: "Open a case", note_l: "What happened? (you may leave this empty)", pick: "Choose what is wrong first.", test: "Test money",
    k_amount: "Wrong amount", k_amount_p: "Too much or too little was paid.", k_account: "Wrong account", k_account_p: "The money went to an account it should not go to.", k_twice: "Paid twice", k_twice_p: "The same bill was paid before.", k_not_owed: "Should not have been paid", k_not_owed_p: "The bill was not yours, not right, or not agreed.", k_fraud: "Fraud", k_fraud_p: "Someone tricked you or a supplier.",
    back_pay: "Back to the payment", back_reg: "All cases", opened: "Opened by {who} on {at}", closed_on: "Closed by {who} on {at}",
    s1: "Stop", s1_p: "So that no more goes wrong. Starting again needs an owner.", s1_sup: "Stop this supplier", s1_all: "Stop all payments", s1_sup_on: "Payments to {who} are stopped.", s1_all_on: "All payments are stopped.", s1_off: "Payments to {who} are not stopped.", s1_nk: "Purser cannot see now whether payments are stopped.", s1_no: "This supplier cannot be stopped alone. Stop all payments instead.", s1_ask: "Only an owner or whoever signs can stop all payments. Ask them now if this supplier is not enough.",
    s2: "Ask the bank", r_not_sent: "Our records say this payment did not go out. Ask {bank} to confirm that.", r_cancel_first: "It may not have been sent yet. Ask {bank} to cancel it now. If it is gone, ask for the money back.", r_recall: "Ask {bank} for a recall because it was paid twice.", r_request: "Ask {bank} to request the money back from the receiving bank.", r_fraud: "Call {bank} now and say it is fraud. Report it to the police too.", bank_own: "your own bank", bank_awx: "Airwallex",
    until: "You can ask until {day}. Do it today: the sooner, the better the chance.", until_no: "We know no last day for this kind of transfer. Ask today.", answer: "The receiving bank has {n} banking days to answer. It can say no.", noprom: "Nobody can promise that the money comes back.", fraud_note: "Whether this counts as fraud is for the bank to say. If it does not, the bank can still ask for the money back.", src: "From the rules of the banks, read on {day}:",
    s3: "Send two mails", s3_p: "Purser wrote them. You read them, change them and send them yourself.", to_bank: "To the bank", to_supplier: "To the supplier", copy: "Copy", copied: "Copied", mail_dl: "Open in your mail program", sup_warn: "Use an address or number you already trusted. Not the one on this invoice.", mail_lang: "Language of the mails", en: "English", nl: "Dutch",
    s4: "Keep the evidence", s4_p: "This is the record of the payment as it stood when you opened this case. It is attached to the mail to the bank.", s4_b: "Download the evidence", s4_who: "See who decided this", sha: "SHA-256",
    s5: "Close the case", s5_p: "The case stays open until you say how it ended. After that nobody can change it.", outcome: "How did it end?", o_all_back: "All the money came back", o_part_back: "Part of the money came back", o_not_back: "The money did not come back", o_not_wrong: "Nothing was wrong after all",
    cause: "What was the cause?", c_reading: "The invoice was read wrong", c_check: "A check missed it", c_limit: "The limit was too high", c_person: "A person made a mistake", c_supplier: "The supplier", c_bank: "The bank", cost: "What did it cost in the end, in {cur}?", changed: "What did you change so that it cannot happen again?", found: "What did you find out?", close_b: "Close the case", choose: "Choose",
    did: "What you did", did_h: "So far", st_opened: "Case opened", st_supplier_stopped: "Supplier stopped", st_bank_asked: "Bank asked", st_bank_answered: "Bank answered", st_supplier_asked: "Supplier asked", st_supplier_answered: "Supplier answered", st_money_back: "Money came back", st_note: "Note", st_closed: "Case closed", st_repeat_answered: "Answer about the cause", add: "Add", add_note: "A few words, a name, a reference",
    reg: "What went wrong", reg_lede: "Every payment that was wrong: why, what it cost, and what changed since.", reg_0: "No payment has been reported as wrong.", reg_0p: "The button \"Something went wrong\" is on every payment.", r_open: "Open", r_cost: "cost {amt}", r_change: "Changed: {x}", more: "The newest 200 are shown.", fig: "{open} open, {closed} closed", spent: "together {amt}", csv: "Download the list",
    q_h: "This came back: {cause}", q_p: "It was the cause {n} times, last on {day}. Is what you changed enough?", q_l: "What will you change now?", q_b: "Answer", q_owner: "An owner has to answer this.", q_go: "Look at it",
  },
  nl: {
    h: "Er ging iets mis", lede: "Zeg eerst wat er fout is. Hiermee wordt niets gestopt, verstuurd of betaald.", open_b: "Zaak openen", note_l: "Wat is er gebeurd? (mag leeg blijven)", pick: "Kies eerst wat er fout is.", test: "Testgeld",
    k_amount: "Verkeerd bedrag", k_amount_p: "Er is te veel of te weinig betaald.", k_account: "Verkeerde rekening", k_account_p: "Het geld ging naar een rekening waar het niet heen moest.", k_twice: "Dubbel betaald", k_twice_p: "Dezelfde rekening was al betaald.", k_not_owed: "Had niet betaald mogen worden", k_not_owed_p: "De rekening was niet van jou, klopte niet of was niet afgesproken.", k_fraud: "Fraude", k_fraud_p: "Iemand heeft jou of een leverancier misleid.",
    back_pay: "Terug naar de betaling", back_reg: "Alle zaken", opened: "Geopend door {who} op {at}", closed_on: "Gesloten door {who} op {at}",
    s1: "Stop", s1_p: "Zodat er niet meer misgaat. Weer aanzetten kan alleen een eigenaar.", s1_sup: "Stop deze leverancier", s1_all: "Stop alle betalingen", s1_sup_on: "Betalingen aan {who} staan stil.", s1_all_on: "Alle betalingen staan stil.", s1_off: "Betalingen aan {who} staan niet stil.", s1_nk: "Purser kan nu niet zien of betalingen stilstaan.", s1_no: "Deze leverancier kan niet apart worden gestopt. Stop dan alle betalingen.", s1_ask: "Alleen een eigenaar of wie tekent kan alle betalingen stoppen. Vraag het nu als deze leverancier niet genoeg is.",
    s2: "Vraag de bank", r_not_sent: "Volgens onze gegevens is deze betaling niet uitgegaan. Vraag {bank} om dat te bevestigen.", r_cancel_first: "Misschien is ze nog niet verstuurd. Vraag {bank} om haar nu te annuleren. Is ze al weg, vraag dan het geld terug.", r_recall: "Vraag {bank} om een recall, omdat er dubbel is betaald.", r_request: "Vraag {bank} om het geld terug te vragen bij de ontvangende bank.", r_fraud: "Bel nu {bank} en zeg dat het fraude is. Doe ook aangifte bij de politie.", bank_own: "je eigen bank", bank_awx: "Airwallex",
    until: "Je kunt dit vragen tot en met {day}. Doe het vandaag: hoe eerder, hoe groter de kans.", until_no: "Voor dit soort overboeking kennen we geen laatste dag. Vraag het vandaag.", answer: "De ontvangende bank heeft {n} bankwerkdagen om te antwoorden. Ze mag nee zeggen.", noprom: "Niemand kan beloven dat het geld terugkomt.", fraud_note: "Of dit als fraude telt, bepaalt de bank. Zo niet, dan kan de bank het geld nog steeds terugvragen.", src: "Uit de regels van de banken, gelezen op {day}:",
    s3: "Stuur twee mails", s3_p: "Purser schreef ze. Jij leest ze, past ze aan en verstuurt ze zelf.", to_bank: "Aan de bank", to_supplier: "Aan de leverancier", copy: "Kopiëren", copied: "Gekopieerd", mail_dl: "Openen in je mailprogramma", sup_warn: "Gebruik een adres of nummer dat je al vertrouwde. Niet dat van deze factuur.", mail_lang: "Taal van de mails", en: "Engels", nl: "Nederlands",
    s4: "Bewaar het bewijs", s4_p: "Dit is de vastlegging van de betaling zoals die was toen je deze zaak opende. Ze zit als bijlage bij de mail aan de bank.", s4_b: "Bewijs downloaden", s4_who: "Bekijk wie dit besliste", sha: "SHA-256",
    s5: "Sluit de zaak", s5_p: "De zaak blijft open tot jij zegt hoe het afliep. Daarna kan niemand haar meer veranderen.", outcome: "Hoe liep het af?", o_all_back: "Al het geld kwam terug", o_part_back: "Een deel van het geld kwam terug", o_not_back: "Het geld kwam niet terug", o_not_wrong: "Er was toch niets fout",
    cause: "Wat was de oorzaak?", c_reading: "De factuur was verkeerd gelezen", c_check: "Een controle zag het niet", c_limit: "De limiet was te hoog", c_person: "Iemand maakte een fout", c_supplier: "De leverancier", c_bank: "De bank", cost: "Wat kostte het uiteindelijk, in {cur}?", changed: "Wat heb je veranderd zodat het niet nog eens kan gebeuren?", found: "Wat bleek er aan de hand?", close_b: "Zaak sluiten", choose: "Kies",
    did: "Wat je deed", did_h: "Tot nu toe", st_opened: "Zaak geopend", st_supplier_stopped: "Leverancier gestopt", st_bank_asked: "Bank gevraagd", st_bank_answered: "Bank antwoordde", st_supplier_asked: "Leverancier gevraagd", st_supplier_answered: "Leverancier antwoordde", st_money_back: "Geld kwam terug", st_note: "Notitie", st_closed: "Zaak gesloten", st_repeat_answered: "Antwoord over de oorzaak", add: "Toevoegen", add_note: "Een paar woorden, een naam, een kenmerk",
    reg: "Wat er misging", reg_lede: "Elke betaling die fout was: waarom, wat het kostte en wat er sindsdien veranderde.", reg_0: "Er is geen betaling als fout gemeld.", reg_0p: "De knop \"Er ging iets mis\" staat bij elke betaling.", r_open: "Open", r_cost: "kostte {amt}", r_change: "Veranderd: {x}", more: "De nieuwste 200 staan hier.", fig: "{open} open, {closed} gesloten", spent: "samen {amt}", csv: "Lijst downloaden",
    q_h: "Dit kwam terug: {cause}", q_p: "Dit was {n} keer de oorzaak, het laatst op {day}. Is wat je veranderde genoeg?", q_l: "Wat ga je nu veranderen?", q_b: "Antwoorden", q_owner: "Een eigenaar moet dit beantwoorden.", q_go: "Bekijk het",
  },
} as const;

export const CASES_JS = String.raw`
// --- Something went wrong, and the register (24 Dec 2026; ./consoleCases.ts) -------------------------------------------
const CZW=` + json(CASES_WORDS) + String.raw`;
const czw=(k,v)=>vxw(CZW,k,v);
const CZ_KINDS=['amount','account','twice','not_owed','fraud'],CZ_OUT=['all_back','part_back','not_back','not_wrong'],CZ_CAUSES=['reading','check','limit','person','supplier','bank'];
const CZ_DID=['bank_asked','bank_answered','supplier_asked','supplier_answered','money_back','note'];
const czMay=(m)=>m.kind==='session'&&!m.demo&&(m.role==='owner'||(m.scopes||[]).includes('approve')||(m.scopes||[]).includes('ap'));
const czStops=(m)=>m.kind==='session'&&!m.demo&&(m.role==='owner'||(m.scopes||[]).includes('approve'));
const czSees=(m)=>m.kind==='session'&&!m.demo&&(m.role==='owner'||(m.scopes||[]).includes('read'));
const czSay=()=>{const s=el('div','');s.setAttribute('role','status');s.setAttribute('aria-live','polite');return s};
/** One press: off while it runs, what went wrong said beside it. */
const czRun=(b,s,f)=>{b.onclick=async()=>{if(b.disabled)return;b.disabled=true;s.replaceChildren();try{await f()}catch(e){if(!(e instanceof Expired))s.replaceChildren(note(e.message||String(e),'bad'))}finally{b.disabled=false}}};
const czSel=(list,words)=>{const s=el('select','');const o=el('option','',czw('choose'));o.value='';s.append(o);for(const k of list){const x=el('option','',words(k));x.value=k;s.append(x)}return s};
const czArea=(rows,max)=>{const a=el('textarea','');a.rows=rows;a.maxLength=max||2000;return a};
const czBack=(href,words)=>{const a=el('a','back',[ic('arrow-left'),' '+words]);a.href=href;return a};
const czPay=(p,payee)=>el('p','dc-pay',[el('b','',ma(p.currency,p.amount)),' '+payee,el('span','dc-test',czw('test'))]);

// The first screen: what is wrong. A payment with an open case goes straight to it.
async function wrongView(id){const onPage=running();
  title(czw('h'));const m=await me(),had=await api('/v1/cases?payment='+encodeURIComponent(id));if(!onPage())return;
  const open=had.items.find((c)=>c.status==='open');if(open){location.replace('#/cases/'+encodeURIComponent(open.id));return}
  const s=czSay(),go=btn(czw('open_b'),'primary');go.id='cz-open';
  const list=el('fieldset','cz-kinds',[el('legend','vh',czw('h')),...CZ_KINDS.map((k)=>{const i=el('input','');i.type='radio';i.name='cz-kind';i.value=k;return el('label','cz-kind',[i,el('span','',[el('b','',czw('k_'+k)),el('span','',czw('k_'+k+'_p'))])])})]);
  const say=czArea(3);
  czRun(go,s,async()=>{const k=list.querySelector('input:checked');if(!k){s.replaceChildren(note(czw('pick'),'info'));return}
    const body={payment:id,kind:k.value};if(say.value.trim())body.note=say.value.trim();const r=await api('/v1/cases',{method:'POST',body});location.replace('#/cases/'+encodeURIComponent(r.case.id))});
  view().replaceChildren(czBack('#/invoices/'+encodeURIComponent(id),czw('back_pay')),el('div','cz',[head(czw('h'),czw('lede')),...(czMay(m)?[list,fld(czw('note_l'),say),el('div','row2',[go]),s]:[note(czw('q_owner'),'info')])]))}

const czStep=(n,h,kids)=>{const c=el('section','cz-step',[el('h2','',[el('span','cz-n',String(n)),h]),el('div','cz-in',kids)]);c.id='cz-s'+n;return c};
async function caseView(id){const onPage=running();
  title(czw('h'));const m=await me(),D=await api('/v1/cases/'+encodeURIComponent(id));if(!onPage())return;
  const c=D.case,may=czMay(m)&&c.status==='open',path='/v1/cases/'+encodeURIComponent(id),again=()=>caseView(id),B=D.bank,who=c.payee||czw('back_pay');
  const kids=[];
  // 1. Stop. What stands is the engine's word; no answer is said as no answer.
  {const s=czSay(),st=D.stopped,b=btn(czw('s1_sup')),all=btn(czw('s1_all')),acts=[];b.id='cz-stop';all.id='cz-stop-all';
    czRun(b,s,async()=>{await api(path+'/stop-supplier',{method:'POST',body:{}});engineStale();await again()});all.onclick=()=>openStop();
    if(c.status==='open'){if(czSees(m)&&st.supplier!==true&&D.can_stop_supplier){b.classList.add('primary');acts.push(b)}if(czStops(m)&&st.all!==true)acts.push(all)}
    kids.push(czStep(1,czw('s1'),[el('p','',st.supplier===true?czw('s1_sup_on',{who}):st.supplier===null?czw('s1_nk'):czw('s1_off',{who})),st.all===true?el('p','',czw('s1_all_on')):null,el('p','',czw('s1_p')),
      !D.can_stop_supplier?el('p','',czw('s1_no')):null,c.status==='open'&&!czStops(m)?el('p','',czw('s1_ask')):null,acts.length?el('div','row2',acts):null,s]))}
  // 2. The bank: what the rules allow, until when, and where that comes from.
  {const bank=czw(B.where==='own_bank'?'bank_own':'bank_awx');
    kids.push(czStep(2,czw('s2'),[el('p','cz-do',czw('r_'+B.route,{bank})),B.route==='not_sent'?null:el('p','',B.until?czw('until',{day:day(B.until)}):czw('until_no')),B.route==='fraud'?el('p','',czw('fraud_note')):null,
      B.answer_days?el('p','',czw('answer',{n:B.answer_days})):null,B.route==='not_sent'?null:el('p','',czw('noprom')),
      B.sources.length?el('div','cz-src',[el('p','',czw('src',{day:day(B.read_on)})),el('ul','plain',B.sources.map((x)=>{const a=el('a','',x.title);a.href=x.url;a.target='_blank';a.rel='noopener noreferrer';return el('li','',a)}))]):null]))}
  // 3. Two drafts. Purser sends neither.
  {const lang=el('select','');for(const l of ['nl','en']){const o=el('option','',czw(l));o.value=l;if((l==='nl')===!!NL)o.selected=true;lang.append(o)}
    const box=el('div','cz-mails'),mail=(to)=>{const d=D.drafts[lang.value][to],s=czSay(),cp=btn(czw('copy')),dlb=btn(czw('mail_dl'));cp.dataset.to=to;
      cp.onclick=async()=>{try{await navigator.clipboard.writeText(d.subject+'\n\n'+d.body);cp.textContent=czw('copied')}catch(e){s.replaceChildren(note(e.message,'bad'))}};
      czRun(dlb,s,()=>download(path+'/mail?to='+to+'&lang='+lang.value,'purser-'+to+'.eml'));
      return el('details','cz-mail',[el('summary','',[el('b','',czw('to_'+to)),ic('chevron-down')]),to==='supplier'?el('p','',czw('sup_warn')):null,el('p','cz-subj',d.subject),el('div','cz-body',d.body),el('div','row2',[cp,dlb]),s])};
    const draw=()=>box.replaceChildren(mail('bank'),mail('supplier'));lang.onchange=draw;draw();
    kids.push(czStep(3,czw('s3'),[el('p','',czw('s3_p')),fld(czw('mail_lang'),lang),box]))}
  // 4. The evidence, as it stood when the case was opened.
  {const s=czSay(),b=btn(czw('s4_b'),'','download');b.id='cz-ev';czRun(b,s,()=>download(path+'/evidence',D.evidence));const w=el('a','btn',czw('s4_who'));w.href='#/decided/'+encodeURIComponent(c.proposal_id);
    kids.push(czStep(4,czw('s4'),[el('p','',czw('s4_p')),el('p','cz-sha',[czw('sha')+' ',el('code','',c.evidence_sha256)]),el('div','row2',[b,w]),s]))}
  // 5. Close, once and for good; or how it ended.
  if(c.status==='closed')kids.push(czStep(5,czw('s5'),[el('p','cz-do',czw('o_'+c.outcome)),c.cause?el('p','',czw('c_'+c.cause)+(c.cost!==null?', '+czw('r_cost',{amt:ma(c.currency,c.cost)}):'')+'.'):null,el('p','',c.changed),el('p','',czw('closed_on',{who:c.closed_by||'',at:stamp(c.closed_at)}))]));
  else if(may){const s=czSay(),o=czSel(CZ_OUT,(k)=>czw('o_'+k)),cause=czSel(CZ_CAUSES,(k)=>czw('c_'+k)),cost=el('input',''),ch=czArea(3),b=btn(czw('close_b'));b.id='cz-close';cost.inputMode='decimal';cost.placeholder='0.00';cost.autocomplete='off';o.id='cz-out';cause.id='cz-cause';cost.id='cz-cost';ch.id='cz-changed';
    const real=el('div','cz-real',[fld(czw('cause'),cause),fld(czw('cost',{cur:c.currency}),cost)]),chl=fld(czw('changed'),ch);
    o.onchange=()=>{const no=o.value==='not_wrong';real.hidden=no;chl.querySelector('label').textContent=czw(no?'found':'changed')};
    czRun(b,s,async()=>{const body=o.value==='not_wrong'?{outcome:o.value,changed:ch.value}:{outcome:o.value,cause:cause.value,cost:cost.value.trim().replace(',','.'),changed:ch.value};await api(path+'/close',{method:'POST',body});await again()});
    kids.push(czStep(5,czw('s5'),[el('p','',czw('s5_p')),fld(czw('outcome'),o),real,chl,el('div','row2',[b]),s]))}
  // What was done so far, and the line a person adds.
  const hist=el('section','cz-hist',[el('h2','',czw('did_h')),el('ul','plain',D.steps.map((x)=>el('li','',[el('b','',czw('st_'+x.step)),' '+stamp(x.at)+', '+(x.by||''),x.note?el('p','',x.note):null])))]);
  if(may){const s=czSay(),k=czSel(CZ_DID,(x)=>czw('st_'+x)),n=el('input',''),b=btn(czw('add'));n.maxLength=2000;n.placeholder=czw('add_note');n.setAttribute('aria-label',czw('add_note'));k.id='cz-did';b.id='cz-add';
    czRun(b,s,async()=>{const body={step:k.value};if(n.value.trim())body.note=n.value.trim();await api(path+'/steps',{method:'POST',body});await again()});hist.append(el('div','cz-add',[fld(czw('did'),k),n,b]),s)}
  if(!onPage())return;const top=head(czw('k_'+c.kind),czw('opened',{who:c.opened_by||'',at:stamp(c.opened_at)}));
  view().replaceChildren(czBack('#/cases',czw('back_reg')),el('div','cz',[top,czPay(c,who),c.note?el('p','cz-note',c.note):null,...kids,hist].filter(Boolean)))}

/** The question when a cause came back: it stands until an owner answers it. */
function repeatAsk(q,m,again){const s=czSay(),a=czArea(2),b=btn(czw('q_b'),'primary'),own=m.kind==='session'&&m.role==='owner'&&!m.demo;
  czRun(b,s,async()=>{await api('/v1/cases/repeats',{method:'POST',body:{cause:q.cause,answer:a.value}});await again()});
  return el('section','cz-q',[el('h2','',czw('q_h',{cause:czw('c_'+q.cause)})),el('p','',czw('q_p',{n:q.times,day:day(q.last_at)})),...(own?[fld(czw('q_l'),a),el('div','row2',[b]),s]:[el('p','',czw('q_owner'))])])}
async function casesView(){const onPage=running();
  title(czw('reg'));const m=await me(),R=await api('/v1/cases');if(!onPage())return;
  const closed=R.items.filter((c)=>c.status==='closed'),sums={};for(const c of closed)if(c.cost!==null)sums[c.currency]=(sums[c.currency]||0)+toCents(c.cost);
  const cost=Object.entries(sums).map(([k,n])=>ma(k,(n/100).toFixed(2))).join(', ');
  const csv=btn(czw('csv'),'','download');csv.onclick=()=>{const K=['id','proposal_id','invoice_id','payee','currency','amount','kind','status','opened_at','closed_at','outcome','cause','cost','changed','evidence_sha256'];
    saveFile(new Blob([[K.join(','),...R.items.map((r)=>K.map((k)=>rgCell(r[k])).join(','))].join('\r\n')+'\r\n'],{type:'text/csv;charset=utf-8'}),'purser-cases.csv')};
  const rows=R.items.map((c)=>{const a=el('a','row-s',[el('div','',[el('b','',c.payee||c.proposal_id),el('span','cz-m',[czw('k_'+c.kind),c.cause?czw('c_'+c.cause):null,day(c.opened_at)].filter(Boolean).join(', ')),c.changed?el('span','cz-m',czw('r_change',{x:c.changed})):null]),
    el('span','cz-r',[el('b','',ma(c.currency,c.amount)),el('span','',c.status==='open'?czw('r_open'):c.cost!==null?czw('r_cost',{amt:ma(c.currency,c.cost)}):czw('o_'+c.outcome))])]);a.href='#/cases/'+encodeURIComponent(c.id);return a});
  view().replaceChildren(el('div','cz',[head(czw('reg'),czw('reg_lede'),R.items.length?[csv]:null),...R.repeats.map((q)=>repeatAsk(q,m,casesView)),
    ...(R.items.length?[el('p','cz-fig',[czw('fig',{open:R.open,closed:closed.length})+(cost?', '+czw('spent',{amt:cost}):'')+'.',el('span','dc-test',czw('test'))]),el('div','card rows',rows),R.more?el('p','',czw('more')):null]:[el('p','cz-do',czw('reg_0')),el('p','',czw('reg_0p'))])].filter(Boolean)))}
/** On an owner's Today: the question, in one line, only while it stands. Drawn after the page, so a slow answer holds nothing up. */
function repeatLine(m){const box=el('div','');box.hidden=true;if(!CFG.engine||m.kind!=='session'||m.role!=='owner'||m.demo)return box;
  api('/v1/cases',{bg:true}).then((r)=>{if(!r.repeats||!r.repeats.length)return;box.id='td-repeat';box.className='card rows';box.append(...r.repeats.map((q)=>{const a=el('a','btn',czw('q_go'));a.href='#/cases';
    return el('div','row-s',[el('div','',[el('b','',czw('q_h',{cause:czw('c_'+q.cause)})),el('span','cz-m',czw('q_p',{n:q.times,day:day(q.last_at)}))]),a])}));box.hidden=false}).catch(()=>{/* Today says what it knows; the register has the question too */});return box}
/** The month's line in the report (./monthlyDigest.ts cases); null when there was nothing. */
function casesMonth(c){if(!c)return null;const cost=Object.entries(c.cost).map(([k,v])=>ma(k,v)).join(', '),causes=Object.entries(c.causes).map(([k,n])=>czw('c_'+k)+' ('+n+')').join(', ');
  const a=el('a','',czw('reg'));a.href='#/cases';return el('p','rec-state',[a,': '+czw('fig',{open:c.open_now,closed:c.closed})+(cost?', '+czw('r_cost',{amt:cost}):'')+(causes?'. '+causes:'')+'.'])}
`;

export const CASES_CSS = `
.cz { max-width: 820px; } .cz p, .cz li { font-size: 16px; line-height: 1.5; } .cz p { margin: 0 0 10px; } .cz .cz-do { font-size: 18px; }
.cz-kinds { border: 0; padding: 0; margin: 0 0 20px; } .cz-kind { display: flex; gap: 14px; align-items: flex-start; padding: 14px 0; border-top: 1px solid var(--border); cursor: pointer; font-weight: 400; } .cz-kind:first-of-type { border-top: 0; } .cz-kind input { width: 20px; height: 20px; margin: 3px 0 0; flex: none; accent-color: var(--text); } .cz-kind b { display: block; font-size: 16px; } .cz-kind span span { font-size: 16px; font-weight: 400 !important; } #td-repeat { margin: 0 0 16px; }
.cz-step, .cz-hist, .cz-q { border-top: 1px solid var(--border); padding: 24px 0; } .cz-step h2, .cz-hist h2, .cz-q h2 { font-size: 18px; margin: 0 0 12px; display: flex; gap: 12px; align-items: baseline; } .cz-n { min-width: 24px; } .cz-in { padding-left: 36px; }
.cz textarea, .cz select, .cz input:not([type=radio]) { width: 100%; max-width: 560px; } .cz label:not(.cz-kind) { display: block; font-size: 16px; margin: 0 0 6px; } .cz-in > div, .cz-real > div { margin: 0 0 14px; }
.cz-mail { border-top: 1px solid var(--border); padding: 12px 0; } .cz-mail summary { display: flex; align-items: center; justify-content: space-between; font-size: 16px; min-height: 44px; cursor: pointer; } .cz-mail[open] summary .ic { transform: rotate(180deg); } .cz-subj { font-weight: 600; margin-top: 10px !important; } .cz-body { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 16px; line-height: 1.5; background: var(--sunken); border-radius: 9px; padding: 14px 16px; margin: 0 0 12px; }
.cz-sha code { overflow-wrap: anywhere; font-size: 14px; color: var(--text); } .cz-src p, .cz-src li { font-size: 14px; } .cz ul { list-style: none; margin: 0 0 12px; padding: 0; } .cz-hist li { padding: 8px 0; overflow-wrap: anywhere; } .cz-hist li p { margin: 4px 0 0; white-space: pre-wrap; } .cz-note { white-space: pre-wrap; overflow-wrap: anywhere; }
.cz-add { display: grid; gap: 10px; max-width: 560px; justify-items: start; } .cz-add > * { width: 100%; } .cz-add > .btn { width: auto; }
.cz-m { display: block; font-size: 14px; color: var(--text); overflow-wrap: anywhere; } .cz-r { text-align: right; } .cz-r span { font-size: 14px; } .cz-fig { margin: 0 0 14px; }
@media (max-width: 760px) { .cz-in { padding-left: 0; } .cz .row2 .btn { width: 100%; justify-content: center; } }
`;

// Two parts. For a company: the words beside its mail address, and on its pages, while its own invoices are not taken in
// yet (agMail, agGate; GET /v1/me own_invoices). For the platform: the signed pilot agreement on its companies page (22 Dec 2026; cloud/src/pilotAgreement.ts,
// docs/pilot/agreement-gate.md): per company whether one is recorded, and a small form that records it. It judges
// nothing: the API takes it only from a person signed in with their own passkey, asked for it again. What is typed is
// sent once, to POST /v1/admin/tenants/{id}/agreement, and kept nowhere in the page.

export const AGREEMENT_WORDS = {
  en: {
    has: "Agreement {version}, signed {day}", none: "No agreement recorded: its own invoices are refused", record: "Record the agreement", replace: "Record another", cancel: "Cancel",
    version: "Version on the text, e.g. 0.2", language: "Language of the text", signed_on: "Day it was signed", signatory_name: "Who signed", signatory_role: "Their role",
    leak_name: "Whom to call about a data leak", leak_email: "Their e-mail address", leak_phone: "Their phone number, with country code",
    lc_show: "Whom to call about a data leak", lc_none: "nobody on record", lc_closed: "closed",
    confirm: "I have the signed agreement.", save: "Record",
    e_missing: "Fill in: {field}.", e_confirm: "Tick that you have the signed agreement.", e_person: "Sign out and sign in again with Face ID: only a person records an agreement, never a key.",
    g_why_agreement_missing: "Purser first records your signed agreement: send it to your contact at Purser.",
    has_draft: "Agreement {version}, signed on {day}: its text is not final, so its own invoices stay out",
    withdraw: "Withdraw", wd_ask: "Withdraw the agreement of {name}? Its own new invoices are refused from then on. Nothing is deleted.", wd_yes: "Withdraw it", wd_done: "Agreement {version} withdrawn on {day}: its own new invoices are refused",
    g_why_agreement_withdrawn: "The record of your pilot agreement was withdrawn: ask your contact at Purser.",
    g_why_agreement_draft: "Purser first finishes the text of the pilot agreement and asks you to sign it. The text on record is a draft or has open points.",
    g_why_leak_contact_missing: "Purser first records whom to call at your company about a data leak: give your contact at Purser a name, an e-mail address and a phone number.",
    g_why_subprocessor_agreement_missing: "Purser first records its agreement with each service that handles your data. You need to do nothing.",
    sp_show: "Purser's agreements with its services", sp_all: "All {n} that an invoice can reach are on record.", sp_left: "{n} missing: no company's own invoices come in.", sp_has: "with {who}, agreed on {day}, read by {read}", sp_none: "not on record", sp_gone: "withdrawn on {day}", sp_opt: "only where it is switched on", sp_free: "no invoice reaches it",
    counterparty: "Company named in the agreement", document: "Document: title and version, or link", agreed_on: "Day it was agreed", read_by: "Who read it", sp_confirm: "This agreement is in place and was read.", e_sp_confirm: "Tick that the agreement is in place and was read.",
    sp_wd_ask: "Withdraw the agreement with {name}? No company's own invoices come in until a new one is recorded.", sp_wd_free: "Withdraw the agreement with {name}? No invoice reaches it, so invoices keep coming in.",
    g_why_other: "Purser first completes its own records. Ask your contact at Purser.",
    g_why_transfer_record_missing: "Purser first finishes its own record of a service it uses. You need to do nothing.",
    g_tick: "You hand in an invoice of your own yourself, with a tick. By mail it cannot come in yet. {why}", g_page: "Your own invoices cannot come in yet. {why}", g_after: "They show here once they can come in.", g_addr: " Your address for invoices: ",
    g_mail: "This address takes no invoices yet: mail to it goes back to the sender. {why} Give it to suppliers after that.",
  },
  nl: {
    has: "Overeenkomst {version}, getekend op {day}", none: "Geen overeenkomst vastgelegd: eigen facturen worden geweigerd", record: "Leg de overeenkomst vast", replace: "Leg een andere vast", cancel: "Annuleer",
    version: "Versie op de tekst, bijv. 0.2", language: "Taal van de tekst", signed_on: "Dag van tekenen", signatory_name: "Wie er tekende", signatory_role: "Functie",
    leak_name: "Wie te bellen bij een datalek", leak_email: "Hun e-mailadres", leak_phone: "Hun telefoonnummer, met landcode",
    lc_show: "Wie te bellen bij een datalek", lc_none: "niemand vastgelegd", lc_closed: "gesloten",
    confirm: "Ik heb de getekende overeenkomst.", save: "Leg vast",
    e_missing: "Vul in: {field}.", e_confirm: "Vink aan dat je de getekende overeenkomst hebt.", e_person: "Log uit en log weer in met Face ID: alleen een mens legt een overeenkomst vast, nooit een sleutel.",
    g_why_agreement_missing: "Purser legt eerst je getekende overeenkomst vast: stuur die naar je contactpersoon bij Purser.",
    has_draft: "Overeenkomst {version}, getekend op {day}: de tekst is niet definitief, dus eigen facturen blijven buiten",
    withdraw: "Trek in", wd_ask: "De overeenkomst van {name} intrekken? Eigen nieuwe facturen worden daarna geweigerd. Er wordt niets verwijderd.", wd_yes: "Trek in", wd_done: "Overeenkomst {version} ingetrokken op {day}: eigen nieuwe facturen worden geweigerd",
    g_why_agreement_withdrawn: "De vastlegging van je pilotovereenkomst is ingetrokken: vraag je contactpersoon bij Purser.",
    g_why_agreement_draft: "Purser maakt eerst de tekst van de pilotovereenkomst af en vraagt je die te tekenen. De tekst die is vastgelegd is een concept of heeft open punten.",
    g_why_leak_contact_missing: "Purser legt eerst vast wie het bij jouw bedrijf moet bellen bij een datalek: geef je contactpersoon bij Purser een naam, een e-mailadres en een telefoonnummer.",
    g_why_subprocessor_agreement_missing: "Purser legt eerst zijn overeenkomst vast met elke dienst die je gegevens verwerkt. Jij hoeft niets te doen.",
    sp_show: "Pursers overeenkomsten met zijn diensten", sp_all: "Alle {n} waar een factuur kan komen, zijn vastgelegd.", sp_left: "{n} ontbreken: van geen enkel bedrijf komen eigen facturen binnen.", sp_has: "met {who}, afgesproken op {day}, gelezen door {read}", sp_none: "niet vastgelegd", sp_gone: "ingetrokken op {day}", sp_opt: "alleen waar het aanstaat", sp_free: "er komt geen factuur",
    counterparty: "Bedrijf dat in de overeenkomst staat", document: "Document: titel en versie, of link", agreed_on: "Dag van de afspraak", read_by: "Wie het las", sp_confirm: "Deze overeenkomst is er en is gelezen.", e_sp_confirm: "Vink aan dat de overeenkomst er is en is gelezen.",
    sp_wd_ask: "De overeenkomst met {name} intrekken? Van geen enkel bedrijf komen eigen facturen binnen tot er een nieuwe is vastgelegd.", sp_wd_free: "De overeenkomst met {name} intrekken? Er komt geen factuur, dus facturen blijven binnenkomen.",
    g_why_other: "Purser maakt eerst de eigen vastlegging af. Vraag je contactpersoon bij Purser.",
    g_why_transfer_record_missing: "Purser maakt eerst de eigen vastlegging af van een dienst die het gebruikt. Jij hoeft niets te doen.",
    g_tick: "Een eigen factuur lever je zelf in, met een vink. Per mail kan het nog niet. {why}", g_page: "Je eigen facturen kunnen nog niet binnenkomen. {why}", g_after: "Ze staan hier zodra ze binnen kunnen komen.", g_addr: " Je adres voor facturen: ",
    g_mail: "Dit adres neemt nog geen facturen aan: mail gaat terug naar de afzender. {why} Geef het daarna pas aan leveranciers.",
  },
} as const;

/** Words of the list of copies elsewhere, apart from the ones above: only the platform page needs them. */
export const COPIES_WORDS = {
  en: { show: "Copies elsewhere to have erased", none: "Nothing to ask now.", by: "by {day}", late: "too late, was due {day}", proof: "Where the answer is, without a name", erased: "Erased", none_found: "Nothing found there", kept_by_law: "Kept because the law says so" },
  nl: { show: "Kopieën elders die gewist moeten worden", none: "Nu niets te vragen.", by: "uiterlijk {day}", late: "te laat, moest op {day}", proof: "Waar het antwoord staat, zonder naam", erased: "Gewist", none_found: "Daar niets gevonden", kept_by_law: "Bewaard omdat de wet het zegt" },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const AGREEMENT_JS = String.raw`
${/* --- A company's signed agreement on the platform page (cloud/src/consoleAgreement.ts) --------------------------------- */""}
const AG_W=` + json(AGREEMENT_WORDS) + String.raw`;
const agw=(k,v)=>{let s=AG_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/** Whether the company's own invoices are still refused (GET /v1/me own_invoices), and that in words: g_page or g_mail. */ ""}
const agClosed=(m)=>!!m&&(m.own_invoices!=null&&m.own_invoices!=='open');
${/** Whether an owner's tick lets an upload in all the same (./ownReadConsent.ts), and the way there: mail and the rest stay out. */ ""}
const agTick=(m)=>!!(m&&m.own_read&&m.own_read.state!=='closed'),agHand=()=>{const a=el('a','btn',[ic('file-text'),NL?'Lever een factuur in':'Hand in an invoice']);a.id='own-hand';a.href='#/own';return el('p','',a)};
const agGate=(m,k)=>agw(k==='g_page'&&agTick(m)?'g_tick':k,{why:agw(AG_W.en['g_why_'+m.own_invoices]?'g_why_'+m.own_invoices:'g_why_other')});
${/** The company's mail address: for suppliers when invoices are taken in, and otherwise with the reason why not yet. */ ""}
const agMail=(m,cls)=>{const line=(w)=>el('p','inbox'+(cls?' '+cls:''),[ic('mail'),w,el('b','mono',m.inbox)]);
  return agClosed(m)?el('div','',[line(agw('g_addr')),note(agGate(m,'g_mail'),'warn')]):line(t('cs.mail_to'))};
${/** The request from what was typed, or {error,field}: the shape only; the API judges the rest. Pure. */ ""}
function agreementBody(f){const out={};for(const k of ['version','language','signed_on','signatory_name','signatory_role','leak_name','leak_email','leak_phone']){const v=String(f[k]||'').trim();if(!v)return {error:agw('e_missing',{field:agw(k)}),field:k};if(k.startsWith('leak_'))(out.leak_contact=out.leak_contact||{})[k.slice(5)]=v;else out[k]=v}
  if(f.confirmed!==true)return {error:agw('e_confirm'),field:'confirmed'};out.confirmed=true;return {body:out}}
${/** The company's line and its form. send(path,body) is the page's own call: it asks for the admin's passkey when the API does. */ ""}
function agreementCell(c,send){if(c.closed||/^t_(demo|try_)/.test(c.id))return null;
  const box=el('div','agr'),draw=(a)=>{const open=el('button','linkish',agw(a?'replace':'record'));open.type='button';open.onclick=()=>form(a);
    const gone=a&&(a.withdrawn_on||String(a.withdrawn_at||'').slice(0,10));
    const wd=a&&!gone?el('button','linkish',agw('withdraw')):null;if(wd){wd.type='button';wd.onclick=()=>ask(a)}
    box.replaceChildren(...[el('span','sub'+(a&&!gone&&!a.draft?'':' warn'),!a?agw('none'):gone?agw('wd_done',{version:a.version,day:gone}):agw(a.draft?'has_draft':'has',{version:a.version,day:a.signed_on})),open,wd].filter(Boolean))};
  const ask=(a)=>{const said=el('div','');said.setAttribute('role','status');const yes=btn(agw('wd_yes'),'primary r sm','x'),no=el('button','linkish',agw('cancel'));no.type='button';no.onclick=()=>draw(a);
    yes.onclick=async()=>{yes.disabled=true;said.replaceChildren();try{const j=await send('/v1/admin/tenants/'+encodeURIComponent(c.id)+'/agreement/withdraw',{confirmed:true});draw(j.agreement)}
      catch(e){said.replaceChildren(note(e&&e.code==='agreement_person'?agw('e_person'):e.message,'bad'))}finally{yes.disabled=false}};
    box.replaceChildren(el('p','fine',agw('wd_ask',{name:c.name})),el('div','row2',[yes,no]),said);yes.focus()};
  const form=(a)=>{const F={},add=(k,type)=>{const i=el('input','field');i.type=type||'text';i.id='pf-agr-'+k+'-'+c.slug;i.autocomplete='off';F[k]=i;return el('label','agr-f',[el('span','',agw(k)),i])};
    const lang=el('select','field');lang.id='pf-agr-language-'+c.slug;F.language=lang;for(const [v,w] of [['',''],['en','English'],['nl','Nederlands']]){const o=el('option','',w);o.value=v;lang.append(o)}
    const ok=el('input','');ok.type='checkbox';ok.id='pf-agr-confirmed-'+c.slug;F.confirmed=ok;const said=el('div','');said.setAttribute('role','status');
    const save=btn(agw('save'),'primary r sm','check'),no=el('button','linkish',agw('cancel'));no.type='button';no.onclick=()=>draw(a);
    save.onclick=async()=>{const r=agreementBody({version:F.version.value,language:F.language.value,signed_on:F.signed_on.value,signatory_name:F.signatory_name.value,signatory_role:F.signatory_role.value,leak_name:F.leak_name.value,leak_email:F.leak_email.value,leak_phone:F.leak_phone.value,confirmed:ok.checked});
      if(r.error){said.replaceChildren(note(r.error,'bad'));F[r.field].focus();return}save.disabled=true;said.replaceChildren();
      try{const j=await send('/v1/admin/tenants/'+encodeURIComponent(c.id)+'/agreement',r.body);draw(j.agreement)}
      catch(e){said.replaceChildren(note(e&&e.code==='agreement_person'?agw('e_person'):e.message,'bad'))}finally{save.disabled=false}};
    box.replaceChildren(el('div','agr-g',[add('version'),el('label','agr-f',[el('span','',agw('language')),lang]),add('signed_on','date'),add('signatory_name'),add('signatory_role'),add('leak_name'),add('leak_email','email'),add('leak_phone','tel')]),el('label','fine agr-ok',[ok,' ',agw('confirm')]),el('div','row2',[save,no]),said);F.version.focus()};
  draw(c.agreement);return box}
${/** The request from what was typed for one service's agreement, or {error,field}. Pure. */ ""}
function subprocessorBody(f){const out={};for(const k of ['counterparty','document','agreed_on','read_by']){const v=String(f[k]||'').trim();if(!v)return {error:agw('e_missing',{field:agw(k)}),field:k};out[k]=v}
  if(f.confirmed!==true)return {error:agw('e_sp_confirm'),field:'confirmed'};out.confirmed=true;return {body:out}}
${/** Purser's own agreement with each service its data processing agreement names: what is on record, and a small form for each. */ ""}
function subprocessorsBox(send){const box=el('div','agr'),b=btn(agw('sp_show'),'','shield-check'),out=el('div','');const P='/v1/admin/subprocessor-agreements';
  const bad=(said,e)=>said.replaceChildren(note(e&&e.code==='agreement_person'?agw('e_person'):e.message,'bad'));
  const load=async()=>{const j=await send(P),n=j.items.filter((x)=>x.needed).length;out.replaceChildren(note(j.missing?agw('sp_left',{n:j.missing}):agw('sp_all',{n}),j.missing?'warn':'ok'),el('ul','',j.items.map((x)=>row(x))))};
  const row=(x)=>{const li=el('li',''),a=x.agreement,live=a&&!a.withdrawn_at,show=()=>{
      const rec=el('button','linkish',agw(live?'replace':'record'));rec.type='button';rec.setAttribute('aria-label',agw(live?'replace':'record')+': '+x.name);rec.onclick=form;const wd=live?el('button','linkish',agw('withdraw')):null;if(wd){wd.type='button';wd.setAttribute('aria-label',agw('withdraw')+': '+x.name);wd.onclick=ask}
      li.replaceChildren(...[el('b','',x.name),x.needed?'':' ('+agw(x.in_annex?'sp_free':'sp_opt')+')',': ',live?agw('sp_has',{who:a.counterparty,day:a.agreed_on,read:a.read_by}):a?agw('sp_gone',{day:a.withdrawn_at.slice(0,10)}):agw('sp_none'),' ',rec,wd?' ':null,wd].filter((k)=>k!=null&&k!==''))};
    const act=(label,run)=>{const said=el('div','');said.setAttribute('role','status');const yes=btn(label,'primary r sm','check'),no=el('button','linkish',agw('cancel'));no.type='button';no.onclick=show;
      yes.onclick=async()=>{yes.disabled=true;said.replaceChildren();try{if(await run(said)!==false)await load()}catch(e){bad(said,e)}finally{yes.disabled=false}};return [el('div','row2',[yes,no]),said]};
    const ask=()=>li.replaceChildren(el('p','fine',agw(x.in_annex&&!x.needed?'sp_wd_free':'sp_wd_ask',{name:x.name})),...act(agw('wd_yes'),()=>send(P+'/'+encodeURIComponent(x.id)+'/withdraw',{confirmed:true})));
    const form=()=>{const F={},add=(k,type)=>{const i=el('input','field');i.type=type||'text';i.id='pf-sp-'+k+'-'+x.id;i.autocomplete='off';F[k]=i;return el('label','agr-f',[el('span','',agw(k)),i])},ok=el('input','');ok.type='checkbox';ok.id='pf-sp-confirmed-'+x.id;F.confirmed=ok;
      li.replaceChildren(el('b','',x.name),el('div','agr-g',[add('counterparty'),add('document'),add('agreed_on','date'),add('read_by')]),el('label','fine agr-ok',[ok,' ',agw('sp_confirm')]),...act(agw('save'),(said)=>{
        const r=subprocessorBody({counterparty:F.counterparty.value,document:F.document.value,agreed_on:F.agreed_on.value,read_by:F.read_by.value,confirmed:ok.checked});if(r.error){said.replaceChildren(note(r.error,'bad'));F[r.field].focus();return false}
        return send(P+'/'+encodeURIComponent(x.id),r.body)}));F.counterparty.focus()};
    show();return li};
  b.onclick=async()=>{b.disabled=true;try{await load()}catch(e){bad(out,e)}finally{b.disabled=false}};box.append(b,out);return box}
${/** What is still to ask of other services after an erasure (GET /v1/admin/copies-elsewhere): each closed with what came of it and where the answer is. */ ""}
const CE_W=` + json(COPIES_WORDS) + String.raw`;const cew=(k)=>CE_W[NL?'nl':'en'][k];
function copiesBox(send){const box=el('div','agr'),b=btn(cew('show')),out=el('div',''),P='/v1/admin/copies-elsewhere';out.setAttribute('role','status');
  const load=async()=>{const j=await send(P+(NL?'?lang=nl':''));out.replaceChildren(j.items.length?el('ul','',j.items.map(row)):note(cew('none'),'ok'))};
  const row=(x)=>{const li=el('li',''),i=el('input','field'),said=el('div','');i.id='pf-ce-'+x.id;i.maxLength=300;
    li.append(el('b','',x.place),' ('+[x.company,x.person,cew(x.late?'late':'by').replace('{day}',x.due_on)].filter(Boolean).join(', ')+'): '+x.what,el('label','agr-f',[el('span','',cew('proof')),i]),
      el('div','row2',['erased','none_found','kept_by_law'].map((k)=>{const y=btn(cew(k),'sm');y.onclick=async()=>{y.disabled=true;try{await send(P+'/'+encodeURIComponent(x.id),{outcome:k,proof:i.value,confirmed:true});await load()}catch(e){said.replaceChildren(note(e.message,'bad'));y.disabled=false}};return y})),said);return li};
  b.onclick=async()=>{b.disabled=true;try{await load()}catch(e){out.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}};box.append(b,out);return box}
${/** For an incident: whom to call at each company (GET /v1/admin/leak-contacts), asked for with the admin's passkey when pressed; it stays on this page only. */ ""}
function leakContactsBox(send){const box=el('div','agr'),b=btn(agw('lc_show'),'','users'),out=el('div','');out.setAttribute('role','status');
  b.onclick=async()=>{b.disabled=true;out.replaceChildren();try{const j=await send('/v1/admin/leak-contacts');
      out.append(el('ul','',j.items.map((x)=>{const k=x.contact,head=[el('b','',x.name),x.closed?' ('+agw('lc_closed')+')':'',': '];if(!k)return el('li','',[...head,agw('lc_none')]);
        const m=el('a','',k.email);m.href='mailto:'+encodeURIComponent(k.email).replace('%40','@');const p=el('a','',k.phone);p.href='tel:'+k.phone.replace(/[^+0-9]/g,'');return el('li','',[...head,k.name,', ',m,', ',p])})))}
    catch(e){out.append(note(e.message,'bad'))}finally{b.disabled=false}};
  box.append(b,out);return box}
`;

export const AGREEMENT_CSS = `
.agr { margin-top: 4px; min-width: 0; } .agr > .sub { margin-right: 8px; } .agr .sub.warn { color: var(--warn, inherit); }
.agr-g { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin: 8px 0; } .agr-f { display: grid; gap: 4px; font-size: 13px; } .agr-f .field { width: 100%; min-width: 0; } .agr-ok { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; }
`;

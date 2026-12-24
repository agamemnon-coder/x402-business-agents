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
    withdraw: "Withdraw", wd_ask: "Withdraw the agreement of {name}? Its own new invoices are refused from then on. Nothing is deleted.", wd_yes: "Withdraw it", wd_done: "Agreement {version} withdrawn on {day}: its own new invoices are refused",
    g_why_agreement_withdrawn: "The record of your pilot agreement was withdrawn: ask your contact at Purser.",
    g_why_agreement_draft: "Purser first finishes the text of the pilot agreement and asks you to sign it. The text on record is a draft or has open points.",
    g_why_leak_contact_missing: "Purser first records whom to call at your company about a data leak: give your contact at Purser a name, an e-mail address and a phone number.",
    g_why_other: "Purser first completes its own records. Ask your contact at Purser.",
    g_why_transfer_record_missing: "Purser first finishes its own record of a service it uses. You need to do nothing.",
    g_page: "Your own invoices cannot come in yet. {why}", g_after: "They show here once they can come in.", g_addr: " Your address for invoices: ",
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
    withdraw: "Trek in", wd_ask: "De overeenkomst van {name} intrekken? Eigen nieuwe facturen worden daarna geweigerd. Er wordt niets verwijderd.", wd_yes: "Trek in", wd_done: "Overeenkomst {version} ingetrokken op {day}: eigen nieuwe facturen worden geweigerd",
    g_why_agreement_withdrawn: "De vastlegging van je pilotovereenkomst is ingetrokken: vraag je contactpersoon bij Purser.",
    g_why_agreement_draft: "Purser maakt eerst de tekst van de pilotovereenkomst af en vraagt je die te tekenen. De tekst die is vastgelegd is een concept of heeft open punten.",
    g_why_leak_contact_missing: "Purser legt eerst vast wie het bij jouw bedrijf moet bellen bij een datalek: geef je contactpersoon bij Purser een naam, een e-mailadres en een telefoonnummer.",
    g_why_other: "Purser maakt eerst de eigen vastlegging af. Vraag je contactpersoon bij Purser.",
    g_why_transfer_record_missing: "Purser maakt eerst de eigen vastlegging af van een dienst die het gebruikt. Jij hoeft niets te doen.",
    g_page: "Je eigen facturen kunnen nog niet binnenkomen. {why}", g_after: "Ze staan hier zodra ze binnen kunnen komen.", g_addr: " Je adres voor facturen: ",
    g_mail: "Dit adres neemt nog geen facturen aan: mail gaat terug naar de afzender. {why} Geef het daarna pas aan leveranciers.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const AGREEMENT_JS = String.raw`
// --- A company's signed agreement on the platform page (cloud/src/consoleAgreement.ts) ---------------------------------
const AG_W=` + json(AGREEMENT_WORDS) + String.raw`;
const agw=(k,v)=>{let s=AG_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
/** Whether the company's own invoices are still refused (GET /v1/me own_invoices), and that in words: g_page or g_mail. */
const agClosed=(m)=>!!m&&(m.own_invoices!=null&&m.own_invoices!=='open');
const agGate=(m,k)=>agw(k,{why:agw(AG_W.en['g_why_'+m.own_invoices]?'g_why_'+m.own_invoices:'g_why_other')});
/** The company's mail address: for suppliers when invoices are taken in, and otherwise with the reason why not yet. */
const agMail=(m,cls)=>{const line=(w)=>el('p','inbox'+(cls?' '+cls:''),[ic('mail'),w,el('b','mono',m.inbox)]);
  return agClosed(m)?el('div','',[line(agw('g_addr')),note(agGate(m,'g_mail'),'warn')]):line(t('cs.mail_to'))};
/** The request from what was typed, or {error,field}: the shape only; the API judges the rest. Pure. */
function agreementBody(f){const out={};for(const k of ['version','language','signed_on','signatory_name','signatory_role','leak_name','leak_email','leak_phone']){const v=String(f[k]||'').trim();if(!v)return {error:agw('e_missing',{field:agw(k)}),field:k};if(k.startsWith('leak_'))(out.leak_contact=out.leak_contact||{})[k.slice(5)]=v;else out[k]=v}
  if(f.confirmed!==true)return {error:agw('e_confirm'),field:'confirmed'};out.confirmed=true;return {body:out}}
/** The company's line and its form. send(path,body) is the page's own call: it asks for the admin's passkey when the API does. */
function agreementCell(c,send){if(c.closed||/^t_(demo|try_)/.test(c.id))return null;
  const box=el('div','agr'),draw=(a)=>{const open=el('button','linkish',agw(a?'replace':'record'));open.type='button';open.onclick=()=>form(a);
    const gone=a&&(a.withdrawn_on||String(a.withdrawn_at||'').slice(0,10));
    const wd=a&&!gone?el('button','linkish',agw('withdraw')):null;if(wd){wd.type='button';wd.onclick=()=>ask(a)}
    box.replaceChildren(...[el('span','sub'+(a&&!gone?'':' warn'),!a?agw('none'):gone?agw('wd_done',{version:a.version,day:gone}):agw('has',{version:a.version,day:a.signed_on})),open,wd].filter(Boolean))};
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
/** For an incident: whom to call at each company (GET /v1/admin/leak-contacts), asked for with the admin's passkey when pressed; it stays on this page only. */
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

// The signed pilot agreement on the platform's companies page (22 Dec 2026; cloud/src/pilotAgreement.ts,
// docs/pilot/agreement-gate.md): per company whether one is recorded, and a small form that records it. It judges
// nothing: the API takes it only from a person signed in with their own passkey, asked for it again. What is typed is
// sent once, to POST /v1/admin/tenants/{id}/agreement, and kept nowhere in the page.

export const AGREEMENT_WORDS = {
  en: {
    has: "Agreement {version}, signed {day}", none: "No agreement recorded: its own invoices are refused", record: "Record the agreement", replace: "Record another", cancel: "Cancel",
    version: "Version on the text, e.g. 1.0", signed_on: "Day it was signed", signatory_name: "Who signed", signatory_role: "Their role",
    confirm: "I have the signed agreement.", save: "Record",
    e_missing: "Fill in: {field}.", e_confirm: "Tick that you have the signed agreement.", e_person: "Sign out and sign in again with Face ID: only a person records an agreement, never a key.",
  },
  nl: {
    has: "Overeenkomst {version}, getekend op {day}", none: "Geen overeenkomst vastgelegd: eigen facturen worden geweigerd", record: "Leg de overeenkomst vast", replace: "Leg een andere vast", cancel: "Annuleer",
    version: "Versie op de tekst, bijv. 1.0", signed_on: "Dag van tekenen", signatory_name: "Wie er tekende", signatory_role: "Functie",
    confirm: "Ik heb de getekende overeenkomst.", save: "Leg vast",
    e_missing: "Vul in: {field}.", e_confirm: "Vink aan dat je de getekende overeenkomst hebt.", e_person: "Log uit en log weer in met Face ID: alleen een mens legt een overeenkomst vast, nooit een sleutel.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const AGREEMENT_JS = String.raw`
// --- A company's signed agreement on the platform page (cloud/src/consoleAgreement.ts) ---------------------------------
const AG_W=` + json(AGREEMENT_WORDS) + String.raw`;
const agw=(k,v)=>{let s=AG_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
/** The request from what was typed, or {error,field}: the shape only; the API judges the rest. Pure. */
function agreementBody(f){const out={};for(const k of ['version','signed_on','signatory_name','signatory_role']){const v=String(f[k]||'').trim();if(!v)return {error:agw('e_missing',{field:agw(k)}),field:k};out[k]=v}
  if(f.confirmed!==true)return {error:agw('e_confirm'),field:'confirmed'};out.confirmed=true;return {body:out}}
/** The company's line and its form. send(path,body) is the page's own call: it asks for the admin's passkey when the API does. */
function agreementCell(c,send){if(c.closed||/^t_(demo|try_)/.test(c.id))return null;
  const box=el('div','agr'),draw=(a)=>{const open=el('button','linkish',agw(a?'replace':'record'));open.type='button';open.onclick=()=>form(a);
    box.replaceChildren(el('span','sub'+(a?'':' warn'),a?agw('has',{version:a.version,day:a.signed_on}):agw('none')),open)};
  const form=(a)=>{const F={},add=(k,type)=>{const i=el('input','field');i.type=type||'text';i.id='pf-agr-'+k+'-'+c.slug;i.autocomplete='off';F[k]=i;return el('label','agr-f',[el('span','',agw(k)),i])};
    const ok=el('input','');ok.type='checkbox';ok.id='pf-agr-confirmed-'+c.slug;F.confirmed=ok;const said=el('div','');said.setAttribute('role','status');
    const save=btn(agw('save'),'primary r sm','check'),no=el('button','linkish',agw('cancel'));no.type='button';no.onclick=()=>draw(a);
    save.onclick=async()=>{const r=agreementBody({version:F.version.value,signed_on:F.signed_on.value,signatory_name:F.signatory_name.value,signatory_role:F.signatory_role.value,confirmed:ok.checked});
      if(r.error){said.replaceChildren(note(r.error,'bad'));F[r.field].focus();return}save.disabled=true;said.replaceChildren();
      try{const j=await send('/v1/admin/tenants/'+encodeURIComponent(c.id)+'/agreement',r.body);draw(j.agreement)}
      catch(e){said.replaceChildren(note(e&&e.code==='agreement_person'?agw('e_person'):e.message,'bad'))}finally{save.disabled=false}};
    box.replaceChildren(el('div','agr-g',[add('version'),add('signed_on','date'),add('signatory_name'),add('signatory_role')]),el('label','fine agr-ok',[ok,' ',agw('confirm')]),el('div','row2',[save,no]),said);F.version.focus()};
  draw(c.agreement);return box}
`;

export const AGREEMENT_CSS = `
.agr { margin-top: 4px; min-width: 0; } .agr > .sub { margin-right: 8px; } .agr .sub.warn { color: var(--warn, inherit); }
.agr-g { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin: 8px 0; } .agr-f { display: grid; gap: 4px; font-size: 13px; } .agr-f .field { width: 100%; min-width: 0; } .agr-ok { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; }
`;

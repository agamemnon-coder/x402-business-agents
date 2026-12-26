// The business identity check in the admin's "Make the company" form (22 Dec 2026): a pilot company is made only with one
// (cloud/src/pilotKyb.ts; docs/pilot/kyb.md), so the form asks for it, in the order the owner works: the register, the
// screening on their own machine, their word for it. It weakens nothing: the page checks no more than what it needs to
// ask the right questions, the API refuses as before, and the checkbox starts empty and is never sent unticked.
//
// The screening is made where the list is (npm run sanctions:screen), so the form gives the command for exactly the two
// names typed, and takes what it prints. What is typed here is sent once, to POST /v1/admin/tenants, and kept nowhere.

export const KYB_WORDS = {
  en: {
    h: "Who the company is", lede: "A pilot starts only after this check. Purser keeps your record of it to the end of the seventh year after, and only the domain of the e-mail address.",
    company_name: "Company name in the register", registration_number: "Registration number", country: "Country, two letters", signatory_name: "Who signs for the company", signatory_email: "Their work e-mail", company_domain: "The company's domain",
    screen_h: "Screen both names on your own machine, on a list of at most seven days old. Paste what it prints.", screen_wait: "Fill in the company and who signs: the command to screen them appears here.", copy: "Copy the command", screening: "The screening, as it was printed",
    potential_hit_review: "Why this is not the listed party (20 characters or more)", domain_mismatch_reason: "Why the e-mail is not at the company's domain (10 characters or more)",
    confirm: "I read the register, I know who signs, and I read the screening.",
    e_missing: "Fill in: {field}.", e_json: "The screening is not what the command prints. Paste all of it, from the first { to the last }.", e_confirm: "Tick that you checked it.", e_review: "The screening found a name that looks alike. Say why this is not the listed party.",
  },
  nl: {
    h: "Wie het bedrijf is", lede: "Een pilot begint pas na deze controle. Purser bewaart je vastlegging tot het eind van het zevende jaar erna, en van het e-mailadres alleen het domein.",
    company_name: "Bedrijfsnaam in het register", registration_number: "Registratienummer", country: "Land, twee letters", signatory_name: "Wie voor het bedrijf tekent", signatory_email: "Zijn of haar zakelijke e-mail", company_domain: "Het domein van het bedrijf",
    screen_h: "Screen beide namen op je eigen computer, met een lijst van hoogstens zeven dagen oud. Plak wat het toont.", screen_wait: "Vul het bedrijf en de tekenbevoegde in: dan staat hier het commando om ze te screenen.", copy: "Kopieer het commando", screening: "De screening, zoals getoond",
    potential_hit_review: "Waarom dit niet de partij op de lijst is (20 tekens of meer)", domain_mismatch_reason: "Waarom de e-mail niet van het domein van het bedrijf is (10 tekens of meer)",
    confirm: "Ik heb het register gelezen, ik weet wie tekent en ik heb de screening gelezen.",
    e_missing: "Vul in: {field}.", e_json: "De screening is niet wat het commando toont. Plak alles, van de eerste { tot de laatste }.", e_confirm: "Vink aan dat je het gecontroleerd hebt.", e_review: "De screening vond een naam die erop lijkt. Zeg waarom dit niet de partij op de lijst is.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const KYB_JS = String.raw`
${/* --- The business identity check of a new pilot company (cloud/src/consoleKyb.ts) --------------------------------------- */""}
const KY_W=` + json(KYB_WORDS) + String.raw`;
const kyw=(k,v)=>{let s=KY_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/** One word of a shell command, whatever is in it: single quotes, and a quote inside closes, escapes and opens again. */ ""}
const shWord=(s)=>"'"+String(s).replace(/[\u0000-\u001f\u007f]/g,' ').trim().split("'").join("'\\''")+"'";
const kybCommand=(company,signatory)=>'npm run sanctions:screen -- --company '+shWord(company)+' --signatory '+shWord(signatory);
${/** The request's kyb from what was typed, or {error,field}: the shape only. Whether it is good enough is the API's to say. Pure. */ ""}
function kybBody(f){const out={};
  for(const k of ['company_name','registration_number','country','signatory_name','signatory_email','company_domain']){const v=String(f[k]||'').trim();if(!v)return {error:kyw('e_missing',{field:kyw(k)}),field:k};out[k]=k==='country'?v.toUpperCase():v}
  let s=null;const raw=String(f.screening||'').trim();if(!raw)return {error:kyw('e_missing',{field:kyw('screening')}),field:'screening'};
  ${/* npm prints two lines of its own above the JSON; what stands outside the braces is left out. */""}
  try{s=JSON.parse(raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1))}catch(e){}
  if(!s||typeof s!=='object'||typeof s.result!=='string')return {error:kyw('e_json'),field:'screening'};out.screening=s;
  for(const k of ['potential_hit_review','domain_mismatch_reason']){const v=String(f[k]||'').trim();if(v)out[k]=v}
  if(s.result==='potential'&&!out.potential_hit_review)return {error:kyw('e_review'),field:'potential_hit_review'};
  if(f.confirmed!==true)return {error:kyw('e_confirm'),field:'confirmed'};
  out.confirmed=true;return {body:out}}
const KY_ORDER=['company_name','registration_number','country','signatory_name','signatory_email','company_domain','screening','potential_hit_review','confirmed'];
${/** Whether one field is right now, whatever the others are: kybBody names the first that is not. Pure. */ ""}
const kybRight=(f,k)=>{const r=kybBody(f);return !r.error||KY_ORDER.indexOf(r.field)>KY_ORDER.indexOf(k)};
${/** The fields; read() gives kybBody's answer, refused(code) opens the question a refusal asks for. right(): the field the
 *  last answer named is right now, so what was said about it goes. */ ""}
function kybForm(name,right){const F={},W={};let wrong=null;
  const add=(k,tag,o)=>{const i=el(tag||'input','field');i.id='pf-kyb-'+k.split('_').join('-');i.autocomplete='off';Object.assign(i,o||{});const l=el('label','ky-f',[el('span','',kyw(k)),i]);F[k]=i;W[k]=l;return l};
  const cmd=el('code','cmd'),cp=btn(kyw('copy'),'r','copy'),line=el('div','ky-cmd',[cmd,cp]),wait=el('p','fine',kyw('screen_wait'));cp.onclick=()=>{navigator.clipboard&&navigator.clipboard.writeText(cmd.textContent)};
  const ok=el('input','');ok.type='checkbox';ok.id='pf-kyb-confirmed';F.confirmed=ok;
  const box=el('fieldset','ky',[el('legend','',kyw('h')),el('p','fine',kyw('lede')),
    el('div','ky-g',[add('company_name'),add('registration_number'),add('country','input',{maxLength:2,placeholder:'NL'}),add('company_domain','input',{placeholder:'acme.nl',spellcheck:false}),add('signatory_name'),add('signatory_email','input',{type:'email',spellcheck:false})]),
    add('domain_mismatch_reason'),el('p','ky-s',kyw('screen_h')),wait,line,add('screening','textarea',{rows:5,spellcheck:false}),add('potential_hit_review','textarea',{rows:2}),el('label','fine ky-ok',[ok,' ',kyw('confirm')])]);
  box.id='pf-kyb';W.domain_mismatch_reason.hidden=W.potential_hit_review.hidden=true;let own=false;
  ${/* The register's name starts as the name typed above, until someone types another here. */""}
  const follow=()=>{if(!own)F.company_name.value=name.value;draw()};
  const draw=()=>{const c=F.company_name.value.trim(),s=F.signatory_name.value.trim(),on=!!(c&&s);line.hidden=!on;wait.hidden=on;if(on)cmd.textContent=kybCommand(c,s);
    let r='';try{r=JSON.parse(F.screening.value.slice(F.screening.value.indexOf('{'),F.screening.value.lastIndexOf('}')+1)).result}catch(e){}if(r==='potential')W.potential_hit_review.hidden=false};
  name.addEventListener('input',follow);F.company_name.addEventListener('input',()=>{own=true});box.addEventListener('input',draw);follow();
  const typed=()=>{const f={};for(const k in F)f[k]=k==='confirmed'?F[k].checked:F[k].value;return f};
  const look=()=>{if(wrong&&kybRight(typed(),wrong)){wrong=null;if(right)right()}};box.addEventListener('input',look);box.addEventListener('change',look);name.addEventListener('input',look);
  const at=(k)=>{if(W[k])W[k].hidden=false;if(F[k])F[k].focus()};
  return {box,read:()=>{const r=kybBody(typed());wrong=r.error?r.field:null;if(r.error)at(r.field);return r},
    refused:(code)=>{const k={kyb_domain_mismatch:'domain_mismatch_reason',kyb_review_missing:'potential_hit_review',kyb_screening:'screening',kyb_country:'country'}[code];if(k)at(k)}}}
`;

export const KYB_CSS = `
.ky { margin: 18px 0 14px; padding: 16px; border: 1px solid var(--border); border-radius: 10px; min-width: 0; } .ky[hidden], .ky-f[hidden], .ky-cmd[hidden] { display: none; }
.ky legend { padding: 0 6px; font-weight: 600; } .ky-g { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin: 12px 0; }
.ky-f { display: grid; gap: 5px; margin: 0 0 12px; font-size: 14px; } .ky-g .ky-f { margin: 0; } .ky-f .field { width: 100%; min-width: 0; } .ky-f textarea { font-size: 14px; }
.ky-s { margin: 16px 0 8px; } .ky-cmd { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 0 0 12px; } .ky-cmd .cmd { flex: 1 1 260px; min-width: 0; overflow-wrap: anywhere; white-space: normal; } .ky-ok { display: flex; align-items: flex-start; gap: 8px; }
`;

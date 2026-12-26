// E-mails that became no invoice, on the Invoices page and as one line on Home (24 Dec 2026; ./mailLeft.ts). Each says who
// sent it, its subject and why there is no invoice, with "Upload the file" and "Not an invoice". It stays until a person
// says which. What a mail says is text here: its links are shown to read, never to press, and nothing of it is kept.

export const MAIL_WORDS = {
  en: {
    h1: "One mail brought no invoice", hn: "{n} mails brought no invoice", home_b: "Look", up: "Upload the file", no: "Not an invoice", more: "{n} more", links: "Links in the mail. Purser does not open them.", none_from: "Unknown sender", none_subject: "No subject",
    s_partly: "The invoice came in. One file did not.", s_partly_n: "The invoice came in. {n} files did not.", s_waiting: "Still on its way in. Purser tries again.", file: "{name}: {why}",
    w_no_file: "There is no invoice file in it.", w_not_pdf: "The file is not a PDF.", w_too_large: "The file is too large.", w_photo: "The photo cannot be read.", w_not_invoice: "The file is not an e-invoice Purser reads.", w_email: "The invoice sits in another mail inside it.", w_unsafe: "The file was refused by the virus scan.", w_too_many: "There were too many files in it.",
    w_other: "The file could not be read.", w_quota: "Your pilot's number of invoices was used up.", w_gone: "The mail is not there any more. Ask the sender to send it again.", w_failed: "Purser could not read this mail.",
    got: "{id} came in.", not_got: "No invoice was found in that file.",
  },
  nl: {
    h1: "Eén mail bracht geen factuur", hn: "{n} mails brachten geen factuur", home_b: "Bekijk", up: "Upload het bestand", no: "Geen factuur", more: "Nog {n}", links: "Links in de mail. Purser opent ze niet.", none_from: "Onbekende afzender", none_subject: "Geen onderwerp",
    s_partly: "De factuur is binnen. Eén bestand niet.", s_partly_n: "De factuur is binnen. {n} bestanden niet.", s_waiting: "Nog onderweg. Purser probeert het opnieuw.", file: "{name}: {why}",
    w_no_file: "Er zit geen factuurbestand in.", w_not_pdf: "Het bestand is geen pdf.", w_too_large: "Het bestand is te groot.", w_photo: "De foto is niet te lezen.", w_not_invoice: "Het bestand is geen e-factuur die Purser leest.", w_email: "De factuur zit in een andere mail die erin zit.", w_unsafe: "Het bestand is geweigerd door de virusscan.", w_too_many: "Er zaten te veel bestanden in.",
    w_other: "Het bestand was niet te lezen.", w_quota: "Het aantal facturen van je pilot was op.", w_gone: "De mail is er niet meer. Vraag de afzender hem opnieuw te sturen.", w_failed: "Purser kon deze mail niet lezen.",
    got: "{id} is binnen.", not_got: "In dat bestand is geen factuur gevonden.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const MAIL_LEFT_JS = String.raw`
${/* --- E-mails that became no invoice (cloud/src/consoleMailLeft.ts) -------------------------------------------------------- */""}
const ML_W=` + json(MAIL_WORDS) + String.raw`;
const mlw=(k,v)=>{let s=ML_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const mlWhy=(w)=>ML_W.en['w_'+w]?mlw('w_'+w):mlw('w_other');
${/** Whether this person is shown them: signed in with their own passkey (a pilot key's first look reads none of it, and asking would stand in the log as refused), and the company's own invoices are taken in. */ ""}
const mlMay=(m)=>!!(m&&m.kind==='session'&&!m.demo&&!m.via&&!(S&&S.via)&&m.inbox&&!agClosed(m)&&(m.scopes.includes('ap')||m.scopes.includes('admin')));
${/** What stands under a mail's subject: the state in words. Pure. */ ""}
const mlSays=(x)=>x.state==='waiting'?mlw('s_waiting'):x.state==='partly'?mlw(x.files_left===1?'s_partly':'s_partly_n',{n:x.files_left}):mlWhy(x.why);
const mlHead=(n)=>mlw(n===1?'h1':'hn',{n});
const mlRead=async(m)=>mlMay(m)?((await api('/v1/mail/no-invoice',{bg:true})).items||[]):[];
${/** Home: one line while there are any. Filled when the answer is there; nothing when it cannot be read. */ ""}
function mailHome(m){const box=el('div','');box.hidden=true;mlRead(m).then((xs)=>{if(!xs.length)return;const a=el('a','btn',mlw('home_b'));a.href='#/invoices?at=mail';
  a.classList.add('ml-go');box.id='td-mail';box.append(el('div','card rows',[el('div','row-s',[tdMark('mail'),el('div','',[el('b','',mlHead(xs.length))]),a])]));box.hidden=false}).catch(()=>{});return box}
${/** The Invoices page: each mail with its reason and the two ways on. o.filed(): the list of invoices is read again. */ ""}
function mailCard(m,o){
  const box=el('section','card panel ml');box.id='mail-left';box.hidden=true;const said=el('div','');said.setAttribute('role','status');let most=5;
  const settle=(x,as)=>api('/v1/mail/'+encodeURIComponent(x.id)+'/settle',{method:'POST',body:{as}});
  const row=(x)=>{
    const who=el('span','ml-w',''),sub=el('b','','…'),more=el('div','ml-m'),li=el('li','',[el('div','ml-t',[el('div','',[sub,who]),el('span','sub',dday(String(x.received_at).slice(0,10)))]),el('p','',mlSays(x)),more]);li.dataset.state=x.state;
    api('/v1/mail/'+encodeURIComponent(x.id)+'/summary',{bg:true}).then((s)=>{sub.textContent=s.subject||mlw('none_subject');who.textContent=s.from||mlw('none_from');
      if(x.state!=='partly'&&x.state!=='waiting')li.querySelector('p').textContent=mlWhy(s.why);
      const fs=s.files.filter((f)=>!f.filed);
      ${/* The files say why, one by one: not the same words twice. */""}
      if(fs.some((f)=>f.why)&&x.state!=='partly'&&x.state!=='waiting')li.querySelector('p').remove();
      if(fs.length)more.append(el('ul','ml-f',fs.map((f)=>el('li','',f.why?mlw('file',{name:f.name,why:mlWhy(f.why)}):f.name))));
      if(!s.files.length&&s.links.length)more.append(el('p','',mlw('links')),el('ul','ml-l',s.links.map((u)=>el('li','mono',u))))
    }).catch((e)=>{sub.textContent=mlw('none_subject');if(!(e instanceof Expired))more.append(el('p','',e.message))});
    if(x.state==='waiting')return li;
    const err=el('div','');err.setAttribute('role','status');const file=el('input','');file.type='file';file.hidden=true;file.accept='application/pdf,image/jpeg,image/png,application/xml,text/xml,.pdf,.jpg,.jpeg,.png,.xml';
    const up=btn(mlw('up'),'','file-text'),no=btn(mlw('no'));up.dataset.act='mail_upload';no.dataset.act='mail_not_invoice';up.onclick=()=>file.click();
    const run=async(f)=>{up.disabled=no.disabled=true;err.replaceChildren();try{await f()}catch(e){if(!(e instanceof Expired))err.replaceChildren(note(e.message,'bad'))}finally{up.disabled=no.disabled=false}};
    ${/* The mail leaves the list only when an invoice came of the file. */""}
    file.onchange=()=>{const f=(file.files||[])[0];file.value='';if(!f)return;run(async()=>{const mime=fileType(f),bad=!mime?t('cs.eng.wrong_type'):f.size>ENG_MAX?t('cs.eng.too_big'):!f.size?t('cs.eng.unreadable'):'';if(bad)throw new Error(bad);
      const r=await engineCall('/v1/engine/documents',{method:'POST',body:{filename:String(f.name||'').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,200)||'upload',mime,base64:await readBase64(f)}});
      if(!r.invoice||!r.invoice.id)throw new Error(mlw('not_got'));await settle(x,'uploaded');engineStale();said.replaceChildren(note(mlw('got',{id:r.invoice.id}),'ok'));await o.filed();await draw()})};
    no.onclick=()=>run(async()=>{await settle(x,'not_invoice');await draw()});
    li.append(el('div','acts',[up,no,file]),err);return li};
  async function draw(){const xs=await mlRead(m);if(!box.isConnected&&!box.hidden)return;box.hidden=!xs.length&&!said.firstChild;
    const rest=xs.length-most,b=rest>0?btn(mlw('more',{n:rest})):null;if(b)b.onclick=()=>{most+=20;draw().catch(()=>{})};
    box.replaceChildren(...[xs.length?el('h2','',mlHead(xs.length)):null,xs.length?el('ul','ml-x',xs.slice(0,most).map(row)):null,b,said].filter(Boolean))}
  return {el:box,draw:()=>draw().catch(()=>{})}}
`;

export const MAIL_LEFT_CSS = `
.ml, #td-mail { margin-top: 20px; } .ml h2 { margin: 0 0 4px; } .ml ul { list-style: none; margin: 0; padding: 0; } .ml-x > li { padding: 16px 0; border-top: 1px solid var(--border); } .ml-x > li:first-child { border-top: 0; } .ml-x > li:last-child { padding-bottom: 0; }
.ml-go { margin-left: auto; } .ml-t { display: flex; justify-content: space-between; gap: 16px; } .ml-t > div { min-width: 0; } .ml-t b { display: block; font-size: 16px; overflow-wrap: anywhere; } .ml-t > .sub { flex: none; } .ml-w { overflow-wrap: anywhere; } .signed-in #view .ml p { margin: 6px 0 0; }
.ml-m li { margin-top: 4px; overflow-wrap: anywhere; } .ml-l li { font-size: 13px; } .ml .acts { margin-top: 12px; } @media (max-width: 760px) { .ml .acts .btn { flex: 1 1 auto; min-height: 44px; } }
`;

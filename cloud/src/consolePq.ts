// Purser Cloud's Post-quantum page (#/pq, 12 Dec 2026; GET /v1/pq and GET /v1/pq/keys in ./pqStatus.ts): for this
// company, what is protected against a future quantum computer and how, from its own records: the sign-in passkeys,
// the approval signatures and their post-quantum leg, the runner's sync channel, the data keys at rest, the exports and
// archive, the webhooks, the engine's audit checkpoints and the security-event checkpoints. Each one hybrid (a
// classical and a post-quantum algorithm, both needed), partly hybrid, classical, not set up here, or refused. Nothing
// on the page changes a key or approves anything; its one button downloads the company's public keys to pin.
//
// The script goes into the console at __UI__ (cloud/src/console.ts) after ./consoleShadow.ts, whose shared parts it
// uses (vxw) and ./consoleStill.ts for its rows, and the console's helpers: el, head, title, view, api, btn, note, stateBox, stamp,
// saveFile, riseIn, Expired, NL. Every value from the API is set as text; nothing sets a style attribute (strict CSP).

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const PQ_WORDS = {
  en: {
    h: "Log-in and keys", lede: "What signs and protects your company, and whether it also holds against a quantum computer.",
    hybrid: "Two keys", partial: "Partly two keys", classical: "One key", off: "Not set up", broken: "Refused",
    how: "How it is protected now", tech: "The details",
    s_hybrid: "Two keys protect this: the usual one and a post-quantum one.", s_partial: "Two keys protect a part of this, one key the rest.", s_classical: "One key protects this: the usual one.", s_off: "Not in use here yet.", s_broken: "A check failed. Ask Purser to look at it.",
    sign_in: "Sign-in passkeys", approvals: "Approval signatures", sync: "Runner sync channel", data_keys: "Data keys at rest", exports: "Exports and archive",
    webhooks: "Webhooks", audit_checkpoints: "Audit checkpoints", security_checkpoints: "Security-event checkpoints",
    keys_h: "Keys to pin", keys_lede: "Your public keys, to check what Purser Cloud signs for you without trusting the file that carries the signature.",
    k_export: "Export manifests", k_cp: "Security-event checkpoints", k_hook: "Webhook header (ML-DSA-65)", none_key: "not set up here",
    dl: "Download public keys", dl_done: "Saved: pin these with npm run verify-cloud-export -- <manifest> --keys <file>.", n: "{n} on record",
    fine: "Nothing here is quantum-proof. AES-256 and HMAC-SHA256 are not threatened by a known quantum attack; the signatures and key exchanges are what a quantum computer would break, and hybrid ones hold while either half does. Test money only.",
    since_h: "In use since", key_id: "Key id", leg_two: "Two keys: the usual one and a post-quantum one, both needed.", leg_one: "One key: the usual one.",
    w_sign_in: "How people get in", w_approvals: "What the CFO signs", w_sync: "How the runner talks to this cloud", w_data_keys: "What locks your stored data", w_exports: "What proves an export is ours",
    w_webhooks: "What proves a message is ours", w_audit_checkpoints: "What keeps the audit log honest", w_security_checkpoints: "What keeps the security log honest",
  },
  nl: {
    h: "Inloggen en sleutels", lede: "Wat ondertekent en beschermt voor je bedrijf, en of het ook standhoudt tegen een quantumcomputer.",
    hybrid: "Twee sleutels", partial: "Deels twee sleutels", classical: "Eén sleutel", off: "Niet ingesteld", broken: "Geweigerd",
    how: "Hoe het nu beschermd is", tech: "De details (in het Engels)",
    s_hybrid: "Twee sleutels beschermen dit: de gewone en een post-quantumsleutel.", s_partial: "Een deel is beschermd met twee sleutels, de rest met één.", s_classical: "Eén sleutel beschermt dit: de gewone.", s_off: "Hier nog niet in gebruik.", s_broken: "Een controle mislukte. Vraag Purser ernaar te kijken.",
    sign_in: "Passkeys om in te loggen", approvals: "Handtekeningen voor goedkeuring", sync: "Synckanaal van de runner", data_keys: "Gegevenssleutels in opslag", exports: "Exports en archief",
    webhooks: "Webhooks", audit_checkpoints: "Auditcheckpoints", security_checkpoints: "Checkpoints van het beveiligingslog",
    keys_h: "Sleutels om vast te pinnen", keys_lede: "Je publieke sleutels, om te controleren wat Purser Cloud voor jou tekent zonder het bestand met de handtekening te vertrouwen.",
    k_export: "Exportmanifesten", k_cp: "Checkpoints van het beveiligingslog", k_hook: "Webhookheader (ML-DSA-65)", none_key: "hier niet ingesteld",
    dl: "Publieke sleutels downloaden", dl_done: "Opgeslagen: pin ze met npm run verify-cloud-export -- <manifest> --keys <bestand>.", n: "{n} vastgelegd",
    fine: "Niets hier is quantumbestendig in absolute zin. AES-256 en HMAC-SHA256 worden niet bedreigd door een bekende quantumaanval; handtekeningen en sleuteluitwisseling zijn wat een quantumcomputer zou breken, en hybride houden stand zolang een van beide helften dat doet. Alleen testgeld.",
    since_h: "In gebruik sinds", key_id: "Sleutel-id", leg_two: "Twee sleutels: de gewone en een post-quantum, allebei nodig.", leg_one: "Eén sleutel: de gewone.",
    w_sign_in: "Hoe mensen binnenkomen", w_approvals: "Wat de CFO tekent", w_sync: "Hoe de runner met deze cloud praat", w_data_keys: "Wat je opgeslagen gegevens afsluit", w_exports: "Wat bewijst dat een export van ons is",
    w_webhooks: "Wat bewijst dat een bericht van ons is", w_audit_checkpoints: "Wat het auditlog eerlijk houdt", w_security_checkpoints: "Wat het beveiligingslog eerlijk houdt",
  },
} as const;

export const PQ_JS = String.raw`
${/* --- Post-quantum (12 Dec 2026) -------------------------------------------------------------------------------------- */""}
const PQW=` + json(PQ_WORDS) + String.raw`;
const pqw=(k,v)=>vxw(PQW,k,v);
async function pqView(){const onPage=running();
  title(pqw('h'));
  const D=await api('/v1/pq');
  ${/* 24 Dec 2026: two rings a row, the usual key and the post-quantum one, closed when it is in use; what stands behind it */""}
  ${/* (the records it was read from, the key's id) folds out of the row. */""}
  const two=(st)=>pcEl('svg',{class:'pq-two',viewBox:'0 0 44 28','aria-hidden':'true',focusable:'false'},[pcEl('circle',{cx:15,cy:14,r:10,class:st==='off'||st==='broken'?'no':'a'}),pcEl('circle',{cx:29,cy:14,r:10,class:st==='hybrid'?'b':st==='partial'?'b part':'no'})]);
  const rowOf=(r)=>{const facts=el('dl','');const fact=(k,v)=>facts.append(el('dt','',k),el('dd','',v));
    const tech=el('span','',r.now);tech.lang='en';fact(pqw('how'),pqw('s_'+r.state));fact(pqw('tech'),tech);if(r.count!=null&&r.count>0)fact(pqw(r.id),pqw('n',{n:r.count}));if(r.since)fact(pqw('since_h'),stamp(r.since));if(r.key_id)fact(pqw('key_id'),el('code','',r.key_id));
    return el('li','',el('details','',[el('summary','',[two(r.state),el('span','rw',[el('b','',pqw(r.id)),el('span','',pqw('w_'+r.id))]),el('span','re',el('span',{hybrid:'ok',broken:'bad'}[r.state]||(r.state==='off'?'quiet':''),pqw(r.state))),ic('chevron-down')]),facts]))};
  const inUse=D.rows.filter((r)=>r.state!=='off'),notYet=D.rows.filter((r)=>r.state==='off');
  const legend=el('p','pq-key',[el('span','',[two('hybrid'),pqw('leg_two')]),el('span','',[two('classical'),pqw('leg_one')])]);
  const said=el('p','vx-fine');said.setAttribute('role','status');
  const dl=btn(pqw('dl'),'','download');
  let K=null;
  const keyLine=(label,id)=>el('div','vx-fig',[el('span','vx-l',label),id?(()=>{const c=el('code','vx-hash',id);c.title=id;return c})():el('span','vx-s',pqw('none_key'))]);
  const keys=el('div','vx-figs vx-small');
  const drawKeys=()=>keys.replaceChildren(keyLine(pqw('k_export'),K&&K.export_manifest?K.export_manifest.key_id:null),keyLine(pqw('k_cp'),K&&K.security_checkpoint?K.security_checkpoint.key_id:null),keyLine(pqw('k_hook'),K&&K.webhook?K.webhook.kid:null));
  try{K=await api('/v1/pq/keys')}catch(e){if(e instanceof Expired)throw e}
  drawKeys();const any=!!(K&&(K.export_manifest||K.security_checkpoint||K.webhook));
  dl.onclick=async()=>{dl.disabled=true;try{K=K||await api('/v1/pq/keys');saveFile(new Blob([JSON.stringify(K,null,2)],{type:'application/json'}),'purser-public-keys.json');said.textContent=pqw('dl_done')}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{dl.disabled=false}};
  if(!onPage())return;view().replaceChildren(el('div','vx',[head(pqw('h'),pqw('lede')),
    legend,inUse.length?el('ul','rows',inUse.map(rowOf)):null,
    notYet.length?el('h2','rows-h',pqw('off')):null,notYet.length?el('ul','rows',notYet.map(rowOf)):null,
    any?el('section','pq-pub',[el('h2','rows-h',pqw('keys_h')),el('p','vx-fine',pqw('keys_lede')),keys,el('div','row2',[dl]),said]):null,
    el('p','vx-fine',pqw('fine'))]));
  riseIn();
}
`;

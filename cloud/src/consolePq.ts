// Purser Cloud's Post-quantum page (#/pq, 12 Dec 2026; GET /v1/pq and GET /v1/pq/keys in ./pqStatus.ts): for this
// company, what is protected against a future quantum computer and how, from its own records: the sign-in passkeys,
// the approval signatures and their post-quantum leg, the runner's sync channel, the data keys at rest, the exports and
// archive, the webhooks, the engine's audit checkpoints and the security-event checkpoints. Each one hybrid (a
// classical and a post-quantum algorithm, both needed), partly hybrid, classical, not set up here, or refused. Nothing
// on the page changes a key or approves anything; its one button downloads the company's public keys to pin.
//
// The script goes into the console at __UI__ (cloud/src/console.ts) after ./consoleShadow.ts, whose shared parts it
// uses (vxw, vxFig, vxPill, vxBar), and the console's helpers: el, head, title, view, api, btn, note, stateBox, stamp,
// saveFile, riseIn, Expired, NL. Every value from the API is set as text; nothing sets a style attribute (strict CSP).

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const PQ_WORDS = {
  en: {
    h: "Face ID and keys", lede: "Every key that signs or protects something for your company, and how it stands against a future quantum computer. Hybrid means a classical and a post-quantum algorithm, both needed to forge or open it.",
    hybrid: "Hybrid", partial: "Partly hybrid", classical: "Classical", off: "Not set up", broken: "Refused",
    what: "What", how: "How it is protected now", state: "State", record: "Read from",
    sign_in: "Sign-in passkeys", approvals: "Approval signatures", sync: "Runner sync channel", data_keys: "Data keys at rest", exports: "Exports and archive",
    webhooks: "Webhooks", audit_checkpoints: "Audit checkpoints", security_checkpoints: "Security-event checkpoints",
    keys_h: "Keys to pin", keys_lede: "Your public keys, to check what Purser Cloud signs for you without trusting the file that carries the signature.",
    k_export: "Export manifests", k_cp: "Security-event checkpoints", k_hook: "Webhook header (ML-DSA-65)", none_key: "not set up here",
    dl: "Download public keys", dl_done: "Saved: pin these with npm run verify-cloud-export -- <manifest> --keys <file>.", since: "since {d}", n: "{n} on record",
    bar: "Hybrid {h}, partly {p}, classical {c}, not set up {o}, refused {b}",
    fine: "Nothing here is quantum-proof. AES-256 and HMAC-SHA256 are not threatened by a known quantum attack; the signatures and key exchanges are what a quantum computer would break, and hybrid ones hold while either half does. Test money only.",
  },
  nl: {
    h: "Face ID en sleutels", lede: "Elke sleutel die iets ondertekent of beschermt voor je bedrijf, en hoe die staat tegen een toekomstige quantumcomputer. Hybride betekent een klassiek en een post-quantum algoritme, allebei nodig om het te vervalsen of te openen.",
    hybrid: "Hybride", partial: "Deels hybride", classical: "Klassiek", off: "Niet ingesteld", broken: "Geweigerd",
    what: "Wat", how: "Hoe het nu beschermd is", state: "Staat", record: "Gelezen uit",
    sign_in: "Passkeys om in te loggen", approvals: "Handtekeningen voor goedkeuring", sync: "Synckanaal van de runner", data_keys: "Gegevenssleutels in opslag", exports: "Exports en archief",
    webhooks: "Webhooks", audit_checkpoints: "Auditcheckpoints", security_checkpoints: "Checkpoints beveiligingsgebeurtenissen",
    keys_h: "Sleutels om vast te pinnen", keys_lede: "Je publieke sleutels, om te controleren wat Purser Cloud voor jou tekent zonder het bestand met de handtekening te vertrouwen.",
    k_export: "Exportmanifesten", k_cp: "Checkpoints beveiligingsgebeurtenissen", k_hook: "Webhookheader (ML-DSA-65)", none_key: "hier niet ingesteld",
    dl: "Publieke sleutels downloaden", dl_done: "Opgeslagen: pin ze met npm run verify-cloud-export -- <manifest> --keys <bestand>.", since: "sinds {d}", n: "{n} vastgelegd",
    bar: "Hybride {h}, deels {p}, klassiek {c}, niet ingesteld {o}, geweigerd {b}",
    fine: "Niets hier is quantumbestendig in absolute zin. AES-256 en HMAC-SHA256 worden niet bedreigd door een bekende quantumaanval; handtekeningen en sleuteluitwisseling zijn wat een quantumcomputer zou breken, en hybride houden stand zolang een van beide helften dat doet. Alleen testgeld.",
  },
} as const;

export const PQ_JS = String.raw`
// --- Post-quantum (12 Dec 2026) --------------------------------------------------------------------------------------
const PQW=` + json(PQ_WORDS) + String.raw`;
const pqw=(k,v)=>vxw(PQW,k,v);
const pqTone={hybrid:'ok',partial:'warn',classical:'',off:'',broken:'warn'};
async function pqView(){const onPage=running();
  title(pqw('h'));
  const D=await api('/v1/pq');const C=D.counts;
  const figs=el('div','vx-figs',[vxFig(pqw('hybrid'),C.hybrid),vxFig(pqw('partial'),C.partial),vxFig(pqw('classical'),C.classical),vxFig(pqw('off'),C.off+C.broken,C.broken?pqw('broken')+' '+C.broken:null)]);
  const bar=vxBar([[C.hybrid,'ok'],[C.partial,'warn'],[C.broken,'warn'],[C.classical,'quiet'],[C.off,'quiet']],pqw('bar',{h:C.hybrid,p:C.partial,c:C.classical,o:C.off,b:C.broken}));
  const body=el('tbody','',D.rows.map((r)=>el('tr','',[
    el('td','',[el('span','',pqw(r.id)),r.count!=null&&r.count>0?el('span','vx-sub',pqw('n',{n:r.count})):null]),
    el('td','',[el('span','',r.now),r.since?el('span','vx-sub',pqw('since',{d:stamp(r.since)})):null]),
    el('td','',[vxPill(pqw(r.state),pqTone[r.state]||'')]),
    el('td','',[el('span','vx-sub',r.from),r.key_id?(()=>{const c=el('code','vx-hash',r.key_id);c.title=r.key_id;return c})():null])])));
  const table=el('div','scroll',el('table','table vx-table',[el('thead','',el('tr','',[el('th','',pqw('what')),el('th','',pqw('how')),el('th','',pqw('state')),el('th','',pqw('record'))])),body]));
  const said=el('p','vx-fine');said.setAttribute('role','status');
  const dl=btn(pqw('dl'),'','download');
  let K=null;
  const keyLine=(label,id)=>el('div','vx-fig',[el('span','vx-l',label),id?(()=>{const c=el('code','vx-hash',id);c.title=id;return c})():el('span','vx-s',pqw('none_key'))]);
  const keys=el('div','vx-figs vx-small');
  const drawKeys=()=>keys.replaceChildren(keyLine(pqw('k_export'),K&&K.export_manifest?K.export_manifest.key_id:null),keyLine(pqw('k_cp'),K&&K.security_checkpoint?K.security_checkpoint.key_id:null),keyLine(pqw('k_hook'),K&&K.webhook?K.webhook.kid:null));
  try{K=await api('/v1/pq/keys')}catch(e){if(e instanceof Expired)throw e}
  drawKeys();
  dl.onclick=async()=>{dl.disabled=true;try{K=K||await api('/v1/pq/keys');saveFile(new Blob([JSON.stringify(K,null,2)],{type:'application/json'}),'purser-public-keys.json');said.textContent=pqw('dl_done')}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{dl.disabled=false}};
  if(!onPage())return;view().replaceChildren(el('div','vx',[head(pqw('h'),pqw('lede')),
    el('section','vx-card rise',[figs,bar]),
    el('section','vx-card rise',[table]),
    el('section','vx-card rise',[el('h2','',pqw('keys_h')),el('p','vx-fine',pqw('keys_lede')),keys,el('div','row2',[dl]),said]),
    el('p','vx-fine',pqw('fine'))]));
  riseIn();
}
`;

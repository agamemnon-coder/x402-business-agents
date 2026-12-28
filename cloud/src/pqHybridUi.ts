// The console's hybrid post-quantum approval (passkey + ML-DSA-87), 4 Dec: the default kind of post-quantum leg
// (src/passkey/pqLeg.ts), an ML-DSA WebAuthn credential held by a dedicated module Web Worker from this origin
// (/assets/pq-approval-worker.mjs, src/passkey/pqWorker.ts), never in the page's scope, unlocked by the hardware
// passkey's PRF output. The page runs the passkey's ceremonies (only a page may call navigator.credentials), asking for
// the PRF in each; the PRF output goes to the worker as a transferred buffer (the page's copy is detached) and the
// browser's own copy is overwritten; the credential the engine gets never carries it (credOf in ./console.ts strips it,
// and the engine refuses one that does). One Face ID per approval: the same ceremony signs the unchanged challenge,
// SHA-256("purser/approve/v1" ‖ terms_sha256), and gives the PRF output with which the worker's leg signs it too.
//
// The default (owner's decision, 4 Dec): a new approval key whose passkey reports PRF is bound to a worker leg at once
// (one more Face ID, right after it is created; the leg model's start, binding and finish); a key whose passkey gives no
// PRF output stays "classical (no post-quantum leg)", labelled, and the page offers the upgrade the next time that key's
// ceremony gives a PRF output. Nothing here imports the engine's code (the Worker's start must not load it): the PRF
// input is written out, and test/passkey-pq-hybrid.test.ts holds it equal to src/passkey/pqShared.ts PQ_PRF_SALT_HEX.

/** Where the worker is served (./console.ts consoleResponse). */
export const PQ_WORKER_PATH = "/assets/pq-approval-worker.mjs";
/** SHA-256("purser/pq-approval-key/v1"), the PRF input (src/passkey/pqShared.ts PQ_PRF_SALT_HEX). */
export const PQ_PRF_SALT_HEX_UI = "654b77c5e034280f93b443c62255cd7f6b02bfc26424c82693cc27cc24c2e25c";

/**
 * The leg itself, shared (21 Dec 2026): the console, Home's live demo (src/redesign/homeDemo.ts) and the full demo
 * (./tryPage.ts) carry this same text, so there is one copy of the ceremonies. It adds no cryptography: the worker signs,
 * the engine verifies. The page around it gives it: CFG.rpId; b64u, fromB64u and signedOf (a signature as the engine
 * reads it, without the PRF output: noPrfResults); engineCall(path, { method, body }), which answers the JSON or throws;
 * engineStale(), when the engine's state changed; t(key), its words; and Expired, the error of an ended session.
 *   pqExt()                   the extension every ceremony of the passkey asks for
 *   prfReported(made)         whether a created passkey can hold a leg
 *   pqEnrol(touch)            makes and binds the leg: one more prompt of the passkey. Safari opens that prompt only right
 *                             after a tap, and this one comes after two questions to the engine and a key made. touch, when
 *                             given, is awaited while the browser holds no tap: the page asks for one (27 Dec 2026)
 *   approvalBody(c, proposal) one ceremony's approval: the passkey's signature and, for a key with a leg, the leg's (pq)
 */
export const PQ_LEG_JS = String.raw`
${/* --- Hybrid post-quantum approval (passkey + ML-DSA-87): the console's worker leg ------------------------------------ */""}
const PQ_SALT=Uint8Array.from('${PQ_PRF_SALT_HEX_UI}'.match(/../g),(h)=>parseInt(h,16));
const pqExt=()=>({prf:{eval:{first:PQ_SALT}}});
const pqRp=()=>({rpId:CFG.rpId,origin:location.origin});
let PQ_WRAPS=null,pqOfferFor=null;
async function pqWraps(fresh){if(PQ_WRAPS&&!fresh)return PQ_WRAPS;try{PQ_WRAPS=await engineCall('/v1/engine/passkey/pq/wraps')}catch(e){if(e instanceof Expired)throw e;PQ_WRAPS={company_id:null,legs:[]}}return PQ_WRAPS}
${/* The worker leg bound to this hardware passkey, if any. */""}
const pqLegOf=(partner)=>(PQ_WRAPS&&PQ_WRAPS.legs||[]).find((l)=>l.partner_credential_id===partner)||null;
${/* A credential's client extension results without the PRF output (only "enabled" may stay). */""}
function noPrfResults(r){const o=Object.assign({},r||{});if(o.prf){if(typeof o.prf.enabled==='boolean')o.prf={enabled:o.prf.enabled};else delete o.prf}return o}
${/* Whether a created passkey said it has a PRF (prf.enabled, or an output at creation): it is made hybrid at once. */""}
function prfReported(made){const r=made&&made.getClientExtensionResults?made.getClientExtensionResults():null;return !!(r&&r.prf&&(r.prf.enabled===true||r.prf.results))}
${/* The ceremony's PRF output, copied into a buffer the worker takes over; the browser's own copy is zeroed. */""}
function pqPrfOut(c){const r=c&&c.getClientExtensionResults?c.getClientExtensionResults():null;const f=r&&r.prf&&r.prf.results&&r.prf.results.first;if(!f)return null;
  const v=f instanceof ArrayBuffer?new Uint8Array(f):new Uint8Array(f.buffer,f.byteOffset,f.byteLength);const out=v.slice().buffer;try{v.fill(0)}catch(x){}return out}
${/* The dedicated worker, for one task: started, asked, ended. Its CSP allows it no network and no other script. */""}
function pqWorker(){let w;try{w=new Worker('${PQ_WORKER_PATH}',{type:'module',name:'purser-pq-approval'})}catch(e){throw Object.assign(new Error(t('cs.pq.no_worker')),{name:'NoWorker'})}
  let n=0;const waiting=new Map();
  w.onmessage=(e)=>{const d=e.data,p=d&&waiting.get(d.id);if(!p)return;waiting.delete(d.id);if(d.ok)p.ok(d.value);else p.no(new Error(d.error))};
  w.onerror=()=>{for(const p of waiting.values())p.no(Object.assign(new Error(t('cs.pq.no_worker')),{name:'NoWorker'}));waiting.clear();w.terminate()};
  return {call:(op,m,transfer)=>new Promise((ok,no)=>{const id=++n;waiting.set(id,{ok,no});w.postMessage(Object.assign({id,op},m),transfer||[])}),end:()=>w.terminate()}}
${/* One ceremony of the hardware passkey over a challenge, asking for the PRF output. */""}
const pqCeremony=(credId,challenge)=>navigator.credentials.get({publicKey:{challenge:fromB64u(challenge),rpId:CFG.rpId,allowCredentials:[{type:'public-key',id:fromB64u(credId)}],userVerification:'required',timeout:120000,extensions:pqExt()}});
${/* Bind a worker leg to the person's approval passkey (the leg model's start and finish): the worker makes the ML-DSA-87 */""}
${/* credential, one Face ID signs the binding with the passkey and gives the PRF output, the worker wraps the seed and */""}
${/* signs the binding too (and, replacing its own earlier leg, that leg vouches with the same PRF output). An earlier leg */""}
${/* on another passkey of theirs vouches after one ceremony of that passkey: it only unlocks the leg, so its kind may be unsafe. */""}
async function pqEnrol(touch){const s=await engineCall('/v1/engine/passkey/pq/start',{method:'POST'});const k=await pqWraps(true);const vk=s.recovered?[]:s.vouch_keys||[],previous=s.recovered?null:pqLegOf(s.partner),other=previous?null:(k.legs||[]).find((l)=>vk.includes(l.credential_id));
  if(vk.length&&!previous&&!other)throw new Error(t('cs.pq.needs_vouch'));
  const w=pqWorker();try{
  const n=await w.call('create',{partner:s.partner,challenge:s.challenge,rp:pqRp()});
  let c;try{if(typeof touch==='function'&&navigator.userActivation&&!navigator.userActivation.isActive)await touch();c=await pqCeremony(s.partner,n.bind_challenge)}catch(e){await w.call('forget',{handle:n.handle});throw e}
  const prf=pqPrfOut(c);if(!prf){await w.call('forget',{handle:n.handle});throw Object.assign(new Error(t('cs.pq.no_prf')),{name:'NoKeyMaterial'})}
  const b=await w.call('bind',Object.assign({handle:n.handle,prf,company_id:k.company_id},previous?{previous}:{}),[prf]);
  if(other){const o=pqPrfOut(await pqCeremony(other.partner_credential_id,n.bind_challenge));if(!o)throw new Error(t('cs.pq.no_prf_here'));b.vouch=await w.call('assert',{record:other,prf:o,challenge:n.bind_challenge,rp:pqRp()},[o])}
  const r=await engineCall('/v1/engine/passkey/pq/finish',{method:'POST',body:Object.assign({credential:n.registration,partner_binding:signedOf(c),pq_binding:b.pq_binding,wrap:b.wrap},b.vouch?{vouch:b.vouch}:{})});
  pqOfferFor=null;await pqWraps(true);engineStale();return r}finally{w.end()}}
${/* An approval's body: the passkey's signature as ever and, for a key with a worker leg, the leg's signature over the */""}
${/* same challenge with this ceremony's PRF output (pq). A classical key whose ceremony gave a PRF output is offered the upgrade. */""}
async function approvalBody(c,p){const id=b64u(c.rawId);await pqWraps();const rec=pqLegOf(id);const prf=pqPrfOut(c);const body={terms_sha256:p.terms_sha256,credential:signedOf(c)};
  if(!rec){if(prf){new Uint8Array(prf).fill(0);pqOfferFor=id}return body}
  if(!prf)throw new Error(t('cs.pq.no_prf_here'));
  const w=pqWorker();try{body.pq=await w.call('assert',{record:rec,prf,challenge:p.challenge,rp:pqRp()},[prf])}finally{w.end()}return body}
`;

/** What PQ_LEG_JS asks of a page that has its own api(method, path, body), answering { status, json } (the full demo, the negotiation). */
export const PQ_API_JS = String.raw`
class Expired extends Error{}
const engineStale=()=>{},t=(k)=>k;
const engineCall=async(path,o)=>{const r=await api(o&&o.method||'GET',path,o&&o.body);if(r.status<200||r.status>299)throw new Error(r.json.message||r.json.error||'refused');return r.json};
`;

export const PQ_HYBRID_JS = String.raw`${PQ_LEG_JS}
${/* A key just created (./console.ts approvalPasskey): hybrid at once when its passkey reported a PRF; else classical, labelled. */""}
async function pqAfterCreate(credId,made){if(!prfReported(made))return {kind:'classical'};
  try{await pqEnrol();return {kind:'hybrid'}}catch(e){if(e instanceof Expired)throw e;pqOfferFor=credId;return {kind:'classical'}}}
${/* Remove the worker leg of a passkey: the leg's own signature (the leg model's revoke), unlocked in one Face ID. */""}
async function pqRemove(partner){if(!pqLegOf(partner))await pqWraps(true);const rec=pqLegOf(partner);if(!rec)throw new Error(t('cs.pq.none'));const w=pqWorker();try{
  const ch=(await w.call('revoke_challenge',{credential_id:rec.credential_id})).challenge;
  const c=await pqCeremony(partner,ch);
  const prf=pqPrfOut(c);if(!prf)throw new Error(t('cs.pq.no_prf_here'));
  const leg=await w.call('assert',{record:rec,prf,challenge:ch,rp:pqRp()},[prf]);
  const r=await engineCall('/v1/engine/passkey/pq/'+encodeURIComponent(rec.credential_id)+'/revoke',{method:'POST',body:{assertion:leg}});await pqWraps(true);engineStale();return r}finally{w.end()}}
${/* A lost post-quantum key: asked for and signed with the passkey in one go; its 72 hours run from there (src/passkey/pqLegRecovery.ts). */""}
async function pqLost(id){const r=await api('/v1/engine/passkey/pq/recovery',{method:'POST',body:{partner:id,reason:'lost, said in Settings'}});
  const c=await pqCeremony(id,r.challenge);const out=await api('/v1/engine/passkey/pq/recovery/'+r.recovery_id+'/confirm',{method:'POST',body:{assertion:signedOf(c)}});engineStale();return out}
${/* The upgrade prompt, once a classical key showed it can hold a post-quantum leg (its ceremony gave a PRF output). */""}
function pqOffer(){if(!pqOfferFor)return null;const said=el('div','');said.setAttribute('role','status');const b=btn(t('cs.pq.add'),'primary','key-round');b.id='pq-upgrade';
  b.onclick=async()=>{b.disabled=true;try{await pqEnrol();said.replaceChildren(note(t('cs.pq.added'),'ok'));b.remove()}catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.eng.cancelled'):e.message,'bad'))}finally{b.disabled=false}};
  return el('div','pq-offer',[note(t('cs.pq.upgrade_q'),'info'),el('p','sub',t('cs.pq.add_lede')),el('div','row2',[b]),said])}
`;

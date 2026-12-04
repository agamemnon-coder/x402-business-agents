// The console's hybrid post-quantum approval (passkey + ML-DSA-87), 4 Dec: the page runs the passkey's ceremonies (only a
// page may call navigator.credentials) and asks for the PRF extension in each; the ML-DSA key itself is made, unwrapped and
// used in a dedicated module Web Worker from this origin (/assets/pq-approval-worker.mjs, src/passkey/pqWorker.ts), never
// in the page's scope. The PRF output goes to the worker as a transferred buffer (the page's copy is detached) and the
// browser's own copy is overwritten; the credential the engine gets never carries it (credOf in ./console.ts strips it,
// and the engine refuses one that does). One Face ID per approval: the same ceremony signs the unchanged challenge and
// gives the PRF output.
//
// The default (owner's decision, 4 Dec): a new approval key whose passkey reports PRF is made hybrid at once (one more
// Face ID, right after it is created); a key whose passkey gives no PRF output stays "classical (no post-quantum leg)",
// labelled, and the page offers the upgrade the next time that key's ceremony gives a PRF output. Nothing here imports the
// engine's code (the Worker's start must not load it): the PRF input is written out, and test/passkey-pq-hybrid.test.ts
// holds it equal to src/passkey/pqShared.ts PQ_PRF_SALT_HEX.

/** Where the worker is served (./console.ts consoleResponse). */
export const PQ_WORKER_PATH = "/assets/pq-approval-worker.mjs";
/** SHA-256("purser/pq-approval-key/v1"), the PRF input (src/passkey/pqShared.ts PQ_PRF_SALT_HEX). */
export const PQ_PRF_SALT_HEX_UI = "654b77c5e034280f93b443c62255cd7f6b02bfc26424c82693cc27cc24c2e25c";

export const PQ_HYBRID_JS = String.raw`
// --- Hybrid post-quantum approval (passkey + ML-DSA-87) --------------------------------------------------------------
const PQ_SALT=Uint8Array.from('${PQ_PRF_SALT_HEX_UI}'.match(/../g),(h)=>parseInt(h,16));
const pqExt=()=>({prf:{eval:{first:PQ_SALT}}});
let PQ_KEYS=null,pqOfferFor=null;
async function pqKeys(fresh){if(PQ_KEYS&&!fresh)return PQ_KEYS;try{PQ_KEYS=await engineCall('/v1/engine/passkey/pq')}catch(e){if(e instanceof Expired)throw e;PQ_KEYS={company_id:null,policy:null,keys:[]}}return PQ_KEYS}
const pqRecordOf=(id)=>(PQ_KEYS&&PQ_KEYS.keys||[]).find((k)=>k.credential_id===id)||null;
// A credential's client extension results without the PRF output (only "enabled" may stay).
function noPrfResults(r){const o=Object.assign({},r||{});if(o.prf){if(typeof o.prf.enabled==='boolean')o.prf={enabled:o.prf.enabled};else delete o.prf}return o}
// Whether a created passkey said it has a PRF (prf.enabled, or an output at creation): it is made hybrid at once.
function prfReported(made){const r=made&&made.getClientExtensionResults?made.getClientExtensionResults():null;return !!(r&&r.prf&&(r.prf.enabled===true||r.prf.results))}
// The ceremony's PRF output, copied into a buffer the worker takes over; the browser's own copy is zeroed.
function pqPrfOut(c){const r=c&&c.getClientExtensionResults?c.getClientExtensionResults():null;const f=r&&r.prf&&r.prf.results&&r.prf.results.first;if(!f)return null;
  const v=f instanceof ArrayBuffer?new Uint8Array(f):new Uint8Array(f.buffer,f.byteOffset,f.byteLength);const out=v.slice().buffer;try{v.fill(0)}catch(x){}return out}
// The dedicated worker, for one task: started, asked, ended. Its CSP allows it no network and no other script.
function pqWorker(){let w;try{w=new Worker('${PQ_WORKER_PATH}',{type:'module',name:'purser-pq-approval'})}catch(e){throw new Error(t('cs.pq.no_worker'))}
  let n=0;const waiting=new Map();
  w.onmessage=(e)=>{const d=e.data,p=d&&waiting.get(d.id);if(!p)return;waiting.delete(d.id);if(d.ok)p.ok(d.value);else p.no(new Error(d.error))};
  w.onerror=()=>{for(const p of waiting.values())p.no(new Error(t('cs.pq.no_worker')));waiting.clear();w.terminate()};
  return {call:(op,m,transfer)=>new Promise((ok,no)=>{const id=++n;waiting.set(id,{ok,no});w.postMessage(Object.assign({id,op},m),transfer||[])}),end:()=>w.terminate()}}
// One ceremony of this key over a challenge the worker named, asking for the PRF output.
const pqCeremony=(credId,challenge)=>navigator.credentials.get({publicKey:{challenge:fromB64u(challenge),rpId:CFG.rpId,allowCredentials:[{type:'public-key',id:fromB64u(credId)}],userVerification:'required',timeout:120000,extensions:pqExt()}});
// Enrol: a new ML-DSA-87 key in the worker, one ceremony that signs its binding (this passkey, this company, its public
// key) and gives the PRF output, the worker wraps the seed and signs the same binding, both legs go to the engine.
async function pqEnrol(credId){const k=await pqKeys(true);const w=pqWorker();try{
  const n=await w.call('new',{credential_id:credId,company_id:k.company_id});
  const c=await pqCeremony(credId,n.challenge);
  const prf=pqPrfOut(c);if(!prf){await w.call('forget',{handle:n.handle});throw new Error(t('cs.pq.no_prf'))}
  const e=await w.call('enrol',{handle:n.handle,prf},[prf]);
  const r=await engineCall('/v1/engine/passkey/pq',{method:'POST',body:Object.assign({credential:signedOf(c)},e)});pqOfferFor=null;await pqKeys(true);engineStale();return r}finally{w.end()}}
// A key just created (./console.ts approvalPasskey): hybrid at once when its passkey reported a PRF; else classical, labelled.
async function pqAfterCreate(credId,made){if(!prfReported(made))return {kind:'classical'};
  try{await pqEnrol(credId);return {kind:'hybrid'}}catch(e){if(e instanceof Expired)throw e;pqOfferFor=credId;return {kind:'classical',why:e&&e.name==='NotAllowedError'?t('cs.eng.cancelled'):e.message}}}
// Remove: both legs over the removal binding, in one ceremony.
async function pqRemove(credId){if(!pqRecordOf(credId))await pqKeys(true);const rec=pqRecordOf(credId);if(!rec)throw new Error(t('cs.pq.none'));const w=pqWorker();try{
  const b=await w.call('removal_binding',{record:rec});
  const c=await pqCeremony(credId,b.challenge);
  const prf=pqPrfOut(c);if(!prf)throw new Error(t('cs.pq.no_prf_here'));
  const leg=await w.call('remove',{record:rec,prf},[prf]);
  const r=await engineCall('/v1/engine/passkey/pq/remove',{method:'POST',body:{key_id:leg.key_id,signature:leg.signature,credential:signedOf(c)}});await pqKeys(true);engineStale();return r}finally{w.end()}}
// The company's "require hybrid approvals", on or off at its next version: both legs of one of this person's hybrid keys.
async function pqPolicy(on){const k=await pqKeys(true);const rec=(k.keys||[])[0];if(!rec)throw new Error(t('cs.pq.policy_needs_hybrid'));const version=((k.policy&&k.policy.version)||0)+1;const w=pqWorker();try{
  const b=await w.call('policy_binding',{company_id:rec.company_id,on,version});
  const c=await pqCeremony(rec.credential_id,b.challenge);
  const prf=pqPrfOut(c);if(!prf)throw new Error(t('cs.pq.no_prf_here'));
  const leg=await w.call('policy',{record:rec,prf,on,version},[prf]);
  const r=await engineCall('/v1/engine/passkey/pq/policy',{method:'POST',body:{on,version,key_id:leg.key_id,signature:leg.signature,credential:signedOf(c)}});await pqKeys(true);engineStale();return r}finally{w.end()}}
// An approval's body: the passkey's signature as ever and, for a hybrid key, the ML-DSA leg the worker signs over the
// same terms_sha256 with this ceremony's PRF output. A classical key whose ceremony gave a PRF output is offered the upgrade.
async function approvalBody(c,p){const id=b64u(c.rawId);await pqKeys();const rec=pqRecordOf(id);const prf=pqPrfOut(c);const body={terms_sha256:p.terms_sha256,credential:signedOf(c)};
  if(!rec){if(prf){new Uint8Array(prf).fill(0);pqOfferFor=id}return body}
  if(!prf)throw new Error(t('cs.pq.no_prf_here'));
  const w=pqWorker();try{body.pq=await w.call('approve',{record:rec,prf,signed_sha256:p.terms_sha256},[prf])}finally{w.end()}return body}
// The upgrade prompt, once a classical key showed it can hold a post-quantum key (its ceremony gave a PRF output).
function pqOffer(){if(!pqOfferFor)return null;const id=pqOfferFor;const said=el('div','');said.setAttribute('role','status');const b=btn(t('cs.pq.add'),'primary','key-round');b.id='pq-upgrade';
  b.onclick=async()=>{b.disabled=true;try{await pqEnrol(id);said.replaceChildren(note(t('cs.pq.added'),'ok'));b.remove()}catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.eng.cancelled'):e.message,'bad'))}finally{b.disabled=false}};
  return el('div','pq-offer',[note(t('cs.pq.upgrade_q'),'warn'),el('p','sub',t('cs.pq.add_lede')),el('div','row2',[b]),said])}
`;

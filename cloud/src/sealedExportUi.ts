// The console's sealed export (24 Dec 2026, docs/security/sealed-export.md), on Records, Your data, for an owner: the
// company's own export as one sealed file, and its books sealed for an accountant. The sealing is done in this browser by
// /assets/sealed-export.mjs (src/sealedout/consoleModule.ts, loaded only when it is used); this file is the page around it.
// The passphrase goes nowhere but into that module. The page never shows the code of a key that still waits for its
// check: the person must hear it from the accountant.
import { OPENER_SHA256, SEALED_EXPORT_JS_SHA256 } from "./sealedExport.gen.js";

export const SEALED_EXPORT_PATH = "/assets/sealed-export.mjs";
export const OPENER_FILE_PATH = "/assets/purser-opener.html";
export const OPENER_PAGE_PATH = "/open-export";

export const SEALED_EXPORT_CSS = `.se-code[hidden]{display:none}.rec-sec label.check{display:flex;gap:10px;align-items:center}.rec-sec .row2{margin:12px 0}.se-code{display:block;overflow-wrap:anywhere;margin:8px 0}.se-key{margin:12px 0}.se-key .row2{margin-top:8px}`;

export const SEALED_EXPORT_JS = String.raw`
// --- Records, Your data: the sealed export ---------------------------------------------------------------------------
const seModule=()=>import('__SE_PATH__');
const seStatus=()=>{const d=el('div','');d.setAttribute('role','status');return d};
const seSay=(box,words,tone)=>box.replaceChildren(note(words,tone));
const seFail=(box,e)=>{if(!(e instanceof Expired))seSay(box,nx((e&&e.message)||String(e)),'bad')};
const seFresh=async()=>{if(!(S.up&&S.up.exp>Date.now()))await stepUp()};
// One document, by its SHA-256: null only when Purser says it has none. Asked again after a "slow down" (429).
async function seDocument(sha){for(let i=0;;i++){const r=await fetch('/v1/documents/'+sha,{headers:{authorization:'Bearer '+S.token}});
  if(r.ok)return new Uint8Array(await r.arrayBuffer());if(r.status===404)return null;
  if(r.status===429&&i<20){await new Promise((ok)=>setTimeout(ok,Math.min(60,Number(r.headers.get('retry-after'))||10)*1000));continue}
  const j=await r.json().catch(()=>({}));throw new Error(j.error||r.statusText)}}
// The staged export (./exports.ts), as the sealing reads it.
async function seSource(box){const {x,reused}=await stagedExport();
  return {reused,manifest:new Uint8Array(await signedGet(x.manifest_url)),part:async(u)=>new Uint8Array(await signedGet(u)),document:seDocument,
    progress:(n,of)=>seSay(box,t('cs.se.busy',{n:String(n),of:String(of)}))}}
function seSaved(box,r,how,reused){saveFile(new Blob([r.file],{type:'application/octet-stream'}),r.name);
  const op=btn(t('cs.se.opener'),'','download');op.onclick=async()=>{op.disabled=true;try{const b=await (await fetch('__SE_OPENER__')).arrayBuffer();
      if(hexOf(await crypto.subtle.digest('SHA-256',b))!=='__SE_OPENER_SHA__')throw new Error(t('cs.se.opener_bad'));saveFile(new Blob([b],{type:'text/html'}),'purser-opener.html')}catch(e){box.append(note(e.message,'bad'))}finally{op.disabled=false}};
  box.replaceChildren(note(t('cs.se.saved',{name:r.name,n:String(r.files)}),'ok'),el('p','',t(reused?'cs.se.as_of_open':'cs.se.as_of',{at:stamp(r.madeAt)})),r.missing.length?note(t('cs.se.missing',{n:String(r.missing.length)}),'bad'):'',el('p','',how),el('div','row2',[op]),
    el('p','fine',t('cs.se.hashes')),el('code','se-code',r.name+'  '+r.sha256),el('code','se-code','purser-opener.html  __SE_OPENER_SHA__'))}

function seOwn(){
  const a=el('input','field'),b=el('input','field');for(const i of [a,b]){i.type='password';i.autocomplete='off';i.maxLength=1000}a.id='se-pass';b.id='se-pass-2';
  const shown=el('code','cmd se-code','');shown.id='se-proposed';shown.hidden=true;
  const make=btn(t('cs.se.propose'),'','key-round');make.id='se-propose';const out=seStatus();
  make.onclick=async()=>{try{shown.textContent=(await seModule()).newPassphrase();shown.hidden=false}catch(e){seFail(out,e)}};
  const pk=el('input','');pk.type='checkbox';pk.id='se-passkey';const pkLab=el('label','check',[pk,el('span','',t('cs.se.passkey'))]);
  const go=btn(t('cs.se.seal'),'primary','download');go.id='se-seal';
  go.onclick=async()=>{go.disabled=true;out.replaceChildren();try{
      if(a.value!==b.value)throw new Error(t('cs.se.not_same'));
      const m=await seModule(),weak=m.weakPassphrase(a.value);if(weak)throw new Error(weak);
      seSay(out,t('cs.se.start'));await seFresh();
      const src=await seSource(out),r=await m.sealCompany(src,{passphrase:a.value,...(pk.checked?{passkeyRpId:CFG.rpId}:{})});
      a.value=b.value='';shown.textContent='';shown.hidden=true;seSaved(out,r,t('cs.se.how_own'),src.reused)}
    catch(e){seFail(out,e)}finally{go.disabled=false}};
  return el('section','rec-sec',[el('h2','rec-h',t('cs.se.own_h')),el('p','sub',t('cs.se.own_sub')),el('div','row2',[make]),shown,
    el('div','form-row',[fld(t('cs.se.pass'),a),fld(t('cs.se.pass2'),b)]),hasPasskeys()?el('div','form-row',[pkLab]):null,el('p','fine',t('cs.se.lost')),el('div','row2',[go]),out])}

function seKeyRow(k,redraw){
  const out=seStatus();
  const rm=btn(t('cs.se.remove'),'danger','x');rm.onclick=async()=>{if(!confirm(t('cs.se.remove_sure',{who:k.label})))return;rm.disabled=true;try{await seFresh();await api('/v1/accountant-keys/'+encodeURIComponent(k.id),{method:'DELETE'});await redraw()}catch(e){seFail(out,e)}finally{rm.disabled=false}};
  if(k.status==='unconfirmed')return el('div','se-key',[el('b','',k.label),note(t('cs.se.unconfirmed'),'bad'),el('div','row2',[rm]),out]);
  if(k.status!=='active'){
    const heard=el('input','field');heard.autocomplete='off';heard.spellcheck=false;heard.maxLength=60;
    const ok=btn(t('cs.se.check'),'primary');ok.onclick=async()=>{ok.disabled=true;out.replaceChildren();try{await seFresh();await api('/v1/accountant-keys/'+encodeURIComponent(k.id)+'/check',{method:'POST',body:{heard:heard.value}});await redraw()}catch(e){seFail(out,e)}finally{ok.disabled=false}};
    return el('div','se-key',[el('b','',k.label),' ',el('span','sub',t('cs.se.pending')),el('p','',t('cs.se.call')),el('div','form-row',[fld(t('cs.se.heard'),heard)]),el('div','row2',[ok,rm]),out])}
  const go=btn(t('cs.se.seal_for'),'primary','download');go.onclick=async()=>{go.disabled=true;seSay(out,t('cs.se.start'));try{await seFresh();
      const m=await seModule(),src=await seSource(out),r=await m.sealBooks(src,k,async(b)=>(await api('/v1/accountant-keys/'+encodeURIComponent(k.id)+'/statement',{method:'POST',body:b})).statement);
      seSaved(out,r,t('cs.se.how_acc'),src.reused)}catch(e){seFail(out,e)}finally{go.disabled=false}};
  return el('div','se-key',[el('b','',k.label),' ',el('span','sub',t('cs.se.checked',{day:recDay(k.checked_at)})),el('p','fine',t('cs.se.their_code')),el('code','se-code',k.fingerprint.slice(0,32).toUpperCase().match(/.{4}/g).join(' ')),el('div','row2',[go,rm]),out])}

async function seAccountant(){
  const sec=el('section','rec-sec',[]);
  const draw=async()=>{const r=await api('/v1/accountant-keys');
    const label=el('input','field'),file=el('input','field');label.maxLength=80;file.type='file';const out=seStatus();
    const add=btn(t('cs.se.add'),'');add.onclick=async()=>{add.disabled=true;out.replaceChildren();try{const f=file.files&&file.files[0];if(!label.value.trim()||!f)throw new Error(t('cs.se.add_need'));
        await seFresh();await api('/v1/accountant-keys',{method:'POST',body:{label:label.value.trim(),public_file:await f.slice(0,10000).text()}});await draw()}catch(e){seFail(out,e)}finally{add.disabled=false}};
    const page=el('a','',t('cs.se.acc_page'));page.href='__SE_PAGE__';page.target='_blank';page.rel='noopener noreferrer';
    sec.replaceChildren(el('h2','rec-h',t('cs.se.acc_h')),el('p','sub',t('cs.se.acc_sub')),...r.keys.map((k)=>seKeyRow(k,draw)),
      el('p','',[t('cs.se.acc_first'),' ',page]),el('div','form-row',[fld(t('cs.se.label'),label),fld(t('cs.se.file'),file)]),el('div','row2',[add]),out,
      r.sender_code?el('div','',[el('p','',t('cs.se.your_code')),el('code','cmd se-code',r.sender_code)]):note(t('cs.se.no_signer'),'bad'))};
  await draw();return sec}
`.replaceAll("__SE_PATH__", `${SEALED_EXPORT_PATH}?v=${SEALED_EXPORT_JS_SHA256.slice(0, 12)}`).replaceAll("__SE_OPENER_SHA__", OPENER_SHA256).replaceAll("__SE_OPENER__", OPENER_FILE_PATH).replaceAll("__SE_PAGE__", OPENER_PAGE_PATH);

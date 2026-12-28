// "The keys that can approve for you" (4 Dec, key transparency; docs/security/key-transparency.md; since 25 Dec beside the
// approval log at #/approval-log, ./approvalLogView.ts): the
// console's card for GET /v1/engine/keylog. It lists every approval key from the company's key log, never from the
// database alone: those that can approve now (each with its fingerprint, algorithm, since when and how it was
// authorised), those that cannot (revoked, cooling off, an enrolment that does not count), and any approval key the
// database holds that the log does not (it approves nothing, and the alarm went to every owner).
//
// The device checks too, as Apple's Contact Key Verification has each device check its own account: the browser keeps
// the last tree head it saw for this company (localStorage, per log id: a size and a root, nothing secret) and asks for
// the consistency proof from it; it checks the proof itself with WebCrypto (RFC 9162 2.1.4.2). A head that does not
// extend the one this device saw is shown as a fork, in red, whatever the server says; key events since the last look
// are counted. Alerts on each new key event go to every owner by the company's alert channels (cloud/src/keylog/setup.ts).
//
// One implementation serves the console and its test, as ./continuityView.ts: KEYLOG_VIEW_JS is plain script the console
// carries as it is; test/console-keylog.test.ts runs keyLogViewOf and keyLogConsistent with stand-ins. It builds elements
// only through el(), sets text as text, and reaches the network only through api().

export const KEYLOG_VIEW_JS = String.raw`
${/* --- The keys that can approve for you (key transparency) --------------------------------------------------- */""}
function keyLogShown(m,log){return !!(m&&m.kind==='session'&&!m.demo&&log&&log.on)}
async function ktSha(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),(b)=>b.toString(16).padStart(2,'0')).join('')}
function ktHex(h){const out=new Uint8Array(h.length/2);for(let i=0;i<out.length;i++)out[i]=parseInt(h.slice(2*i,2*i+2),16);return out}
async function ktNode(l,r){const b=new Uint8Array(65);b[0]=1;b.set(ktHex(l),1);b.set(ktHex(r),33);return ktSha(b)}
${/* RFC 9162 2.1.4.2: whether the head of newSize entries (newRoot) only appended to the one of oldSize (oldRoot). */""}
async function keyLogConsistent(oldSize,newSize,oldRoot,newRoot,proof){
  const H=/^[0-9a-f]{64}$/;if(!(oldSize>=0&&oldSize<=newSize)||!H.test(oldRoot)||!H.test(newRoot)||!Array.isArray(proof)||!proof.every((p)=>H.test(p)))return false;
  if(oldSize===newSize)return proof.length===0&&oldRoot===newRoot;
  if(oldSize===0)return proof.length===0;
  const path=(oldSize&(oldSize-1))===0?[oldRoot,...proof]:proof.slice();if(!path.length)return false;
  let fn=oldSize-1,sn=newSize-1;while(fn%2===1){fn=Math.floor(fn/2);sn=Math.floor(sn/2)}
  let fr=path[0],sr=path[0];
  for(const c of path.slice(1)){
    if(sn===0)return false;
    if(fn%2===1||fn===sn){fr=await ktNode(c,fr);sr=await ktNode(c,sr);if(fn%2===0)while(fn%2===0&&fn!==0){fn=Math.floor(fn/2);sn=Math.floor(sn/2)}}
    else sr=await ktNode(sr,c);
    fn=Math.floor(fn/2);sn=Math.floor(sn/2);
  }
  return sn===0&&fr===oldRoot&&sr===newRoot;
}
${/* What is wrong with a log, by its state, for the person reading it; the check's own words (log.reason) stay in the API and the security log. */""}
const LOG_BAD=['fork','rollback','bad_head','tampered','left_out'];
function logWhy(state,t){return t('cs.al.why.'+(LOG_BAD.includes(state)?state:'other'))}
${/* The card's contents, or null. check: this device's own check ({ok, kind, fresh}) or null. f: stamp(iso). */""}
function keyLogViewOf(m,log,check,t,el,f){
  if(!keyLogShown(m,log))return null;
  const kids=[el('h2','',t('cs.kt.title')),el('p','',t('cs.kt.lede'))];
  if(log.state!=='ok'){kids.push(el('p','note-bad',t('cs.kt.alarm',{why:logWhy(log.state,t)})));return kids}
  if(check&&!check.ok)kids.push(el('p','note-bad',t('cs.kt.fork')));
  else if(check&&check.fresh>0)kids.push(el('p','note-warn',t('cs.kt.new',{n:check.fresh})));
  const how=(k)=>t('cs.kt.how.'+(k.authorised==='operator'?(k.how||'operator'):k.authorised));
  const keys=log.keys||[],can=keys.filter((k)=>k.can_approve),cannot=keys.filter((k)=>!k.can_approve);
  const line=(k,why)=>el('li','',[el('span','',(k.label||t('cs.kt.no_label'))+' · '+k.algorithm+' · '),el('code','mono',k.fingerprint_short),el('span','sub',' '+t('cs.kt.since',{when:f.stamp(k.enrolled_at)})+' · '+how(k)+(why?' · '+why:''))]);
  kids.push(el('h2','sub-h',t('cs.kt.can_h')),can.length?el('ul','',can.map((k)=>line(k,''))):el('p','note-warn',t('cs.kt.none')));
  if(cannot.length){
    const why=(k)=>k.problem?t('cs.kt.problem',{why:k.problem}):k.status==='revoked'?t('cs.kt.revoked',{when:f.stamp(k.revoked_at)}):k.not_before&&Date.parse(k.not_before)>Date.now()?t('cs.kt.cooling',{when:f.stamp(k.not_before)}):t('cs.kt.db.'+k.database);
    kids.push(el('h2','sub-h',t('cs.kt.cannot_h')),el('ul','',cannot.map((k)=>line(k,why(k)))));
  }
  if((log.unlogged||[]).length)kids.push(el('p','note-bad',t('cs.kt.unlogged',{names:log.unlogged.map((u)=>u.label).join(', ')})));
  kids.push(el('p','sub',t('cs.kt.head',{size:log.head?log.head.size:0,root:log.head?log.head.root.slice(0,16):'-'})));
  return kids;
}
${/* The device's last seen head for this log: read, then the answer checked against it, then kept when it extends it. */""}
async function keyLogDeviceCheck(log){
  if(!log||log.state!=='ok'||!log.head)return null;
  const key='purser.keylog.'+log.log_id;let seen=null;
  try{seen=JSON.parse(localStorage.getItem(key)||'null')}catch(e){seen=null}
  let check={ok:true,fresh:0};
  if(seen&&typeof seen.size==='number'){
    const c=log.consistency;
    const ok=seen.size>log.head.size?false:await keyLogConsistent(seen.size,log.head.size,seen.root,log.head.root,c&&c.from_size===seen.size?c.proof:[]);
    check=ok?{ok:true,fresh:log.head.size-seen.size}:{ok:false,kind:seen.size>log.head.size?'rollback':'fork'};
  }
  if(check.ok)try{localStorage.setItem(key,JSON.stringify({size:log.head.size,root:log.head.root}))}catch(e){}
  return check;
}
${/* The card of a log (this one, and the approval log's on its own page, ./approvalLogView.ts): asked with the head this device saw, checked by it. */""}
async function logCard(path,id,viewOf){
  const m=await me();if(!CFG.engine||!m||m.kind!=='session'||m.demo)return null;
  let log=await api(path);if(!keyLogShown(m,log))return null;
  let seen=null;try{seen=JSON.parse(localStorage.getItem('purser.keylog.'+log.log_id)||'null')}catch(e){seen=null}
  if(seen&&typeof seen.size==='number')log=await api(path+'?from='+encodeURIComponent(String(seen.size)));
  const check=await keyLogDeviceCheck(log);
  const card=el('div','card panel keylog');card.id=id;card.replaceChildren(...viewOf(m,log,check,t,el,{stamp,amount:ma}));return card}
`;

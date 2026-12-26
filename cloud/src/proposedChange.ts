// A change an API key proposed, as the owner reads it before the passkey (24 Dec 2026; ./pendingChanges.ts keeps it,
// ./console.ts securityCard draws it): what it does in words, whom it is about by name, and every field of it whole,
// never cut. A route or a field this page has no words for is shown as it was sent. What the confirmed change answers
// once (a new key, an invite link) stands on the page afterwards. A key wrote these fields: they are text, set with
// textContent. No inline styles, nothing from innerHTML.

import { KEY_DEFAULT_DAYS } from "./auth.js";

export const PROPOSED_CHANGE_JS = String.raw`
${/* --- A change an API key proposed (cloud/src/proposedChange.ts) --------------------------------------------------------- */ ""}
const CHG_W={en:{'POST /v1/keys':'Make an API key','POST /v1/users':'Add a person','POST /v1/users/{id}/enrolment':'Make an invite, with which this person makes a passkey','POST /v1/users/{id}/erase':'Erase a person. This cannot be undone',
    person:'Person',id:'Id',nobody:'No person with this id was found',unknown:'Not known now',unread:'The list of people could not be read, so this cannot be confirmed now. Load this page again.',role:'Role',name:'Name',email:'E-mail',scopes:'May do',days:'Valid for',days_n:'{n} days',about:'About',done:'Done: {what}.'},
  nl:{'POST /v1/keys':'Een API-sleutel maken','POST /v1/users':'Een persoon toevoegen','POST /v1/users/{id}/enrolment':'Een uitnodiging maken, waarmee deze persoon een passkey maakt','POST /v1/users/{id}/erase':'Een persoon wissen. Dit kan niet terug',
    person:'Persoon',id:'Id',nobody:'Er is niemand met dit id gevonden',unknown:'Nu niet bekend',unread:'De lijst met personen kon niet worden gelezen, dus dit is nu niet te bevestigen. Laad deze pagina opnieuw.',role:'Rol',name:'Naam',email:'E-mail',scopes:'Mag',days:'Geldig',days_n:'{n} dagen',about:'Betreft',done:'Klaar: {what}.'}};
const chgw=(k,v)=>{const own=CHG_W[NL?'nl':'en'];let s=Object.prototype.hasOwnProperty.call(own,k)?own[k]:k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const chgRaw=(v)=>typeof v==='string'?v:JSON.stringify(v);
const chgPerson=(ch)=>ch.route.startsWith('POST /v1/users/{id}/')?String((ch.params||[])[0]||''):'';
${/* The people these changes are about, by id: the list is read page by page until each is found. Null: the list could not be
   read, so whom it is about is not known, which is never 'nobody', and nothing about that person is confirmed. */ ""}
async function chgPeople(list){const want=new Set(list.map(chgPerson).filter(Boolean)),by=Object.create(null);let cursor='';
  while(want.size){const r=await api('/v1/users?limit=200'+(cursor?'&cursor='+encodeURIComponent(cursor):'')).catch((e)=>{if(e instanceof Expired)throw e;return null});
    if(!r){for(const id of want)by[id]=null;break}
    for(const u of r.items||[])if(want.delete(u.id))by[u.id]=u;
    if(!r.next_cursor||r.next_cursor===cursor)break;cursor=r.next_cursor}
  return by}
const chgUnread=(ch,by)=>by[chgPerson(ch)]===null;
${/* Every field of one change; the role and the rights first, since they are what is given away. */ ""}
function chgFacts(ch,by){const f=[],id=chgPerson(ch),b=ch.body,role=(r)=>tk('cs.role.'+r,String(r));
  if(id){const u=by[id];f.push([chgw('person'),u?String(u.display_name||id):chgw(u===null?'unknown':'nobody')],[chgw('role'),u&&u.role?role(u.role):null],[chgw('email'),u&&u.email],[chgw('id'),id,'mono'])}
  else for(const x of ch.params||[])f.push([chgw('about'),chgRaw(x),'mono']);
  if(b===null||b===undefined)return f;
  if(typeof b!=='object'||Array.isArray(b)){f.push([chgw('about'),chgRaw(b)]);return f}
  const known={'POST /v1/users':{role:[chgw('role'),role],display_name:[chgw('name'),String],email:[chgw('email'),String]},
    'POST /v1/keys':{scopes:[chgw('scopes'),(v)=>Array.isArray(v)?v.map((s)=>tk('cs.scope.'+s,String(s))).join(', '):chgRaw(v)],name:[chgw('name'),String],expires_in_days:[chgw('days'),(n)=>chgw('days_n',{n})]}}[ch.route]||{};
  for(const [k,[word,say]] of Object.entries(known))if(b[k]!==undefined)f.push([word,say(b[k])]);
  if(ch.route==='POST /v1/keys'&&b.expires_in_days===undefined)f.push([chgw('days'),chgw('days_n',{n:${KEY_DEFAULT_DAYS}})]);
  for(const [k,v] of Object.entries(b))if(!Object.prototype.hasOwnProperty.call(known,k))f.push([k,chgRaw(v)]);
  return f}
${/* What the confirmed change answered: a key's value and an invite's link are shown this once. */ ""}
function chgDone(ch,by,r){const id=chgPerson(ch),name=String((by[id]||{}).display_name||id);
  if(r&&r.api_key)return el('div','once',[el('b','',t('cs.shown_once')),t('cs.copy_now'),el('code','cmd',r.api_key),el('div','row2',[copyBtn(r.api_key)])]);
  if(r&&r.link)return inviteBox({display_name:name},r);
  return note(chgw('done',{what:chgw(ch.route)}),'ok')}
${/* An invite: a one-time link to this console (the secret after the #, so opening it sends it to no server) and its QR
   code, for 30 minutes and one passkey. The owner passes it on; nothing is mailed. */ ""}
function inviteBox(p,e){
  const qr=el('img','qr');qr.alt=t('cs.qr_alt',{name:p.display_name});qr.width=180;qr.height=180;qr.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(e.qr_svg);
  const link=el('code','cmd',e.link);link.id='invite-link';
  const copy=btn(t('cs.copy_link'),'primary r','copy');copy.onclick=async()=>{try{await navigator.clipboard.writeText(e.link);copy.replaceChildren(ic('circle-check'),t('cs.copied'))}catch(x){const r=document.createRange();r.selectNodeContents(link);const sel=getSelection();sel.removeAllRanges();sel.addRange(r)}};
  return el('div','once invite',[qr,el('div','',[el('b','',t('cs.invite_for',{name:p.display_name})),el('p','',t('cs.invite_until',{when:stamp(e.expires_at)})),(e.accounts_unlinked||[]).length?note(t('cs.invite_unlinked',{name:p.display_name,list:e.accounts_unlinked.map(provName).join(', ')}),'warn'):null,link,el('div','row2',[copy])])])}
`;

export const PROPOSED_CHANGE_CSS = `
${/* A change an API key proposed (cloud/src/proposedChange.ts): one block each, every field whole. */""}
.chg-one { display: grid; gap: 8px; padding: 14px 0; border-top: 1px solid var(--border); } .chg-one p, .chg-one dl { margin: 0; } .chg-one dd { overflow-wrap: anywhere; min-width: 0; }
`;

// Who asked for a pilot, on the operator's page (28 Dec 2026, the owner: "inbox can be gone or added to admin"): each request
// from the website's form with its person, whether the confirmation mail left, and what to do next. "Let them in" makes one
// pilot key (the same call as ./consolePilotKeys.ts) and writes the mail with its link, ready to send from the owner's own
// mail program: Purser sends that mail nowhere itself. The key is held by the sign-in's store and shown nowhere else.
//   GET  /v1/admin/pilot-requests                      the list (./pilotAsks.ts), read from the website's desk each time
//   POST /v1/admin/pilot-requests/{reference}          its status, or the confirmation once more
//   GET  …/{reference}/invoice, POST …/{reference}/erase   the sample invoice, and deleting it all: with Face ID
// What a stranger typed is always set as text.
import { PILOT_REPLY_BODY, PILOT_REPLY_PLACE, PILOT_REPLY_SUBJECT } from "../../src/business/pilotRequest.js";

/** The mail that lets somebody in. {first}, {link} and {pilot} are filled in on the page; {pilot} ("Pilot 07") tells the owner later who that was. */
export const LET_IN = {
  en: { subject: "Your Purser pilot is ready ({pilot})", body: ["Hi {first},", "", "Thank you for asking to try Purser. Your pilot is ready.", "", "Open this link on the phone or computer you want to sign with. It works for 7 days, until you make your passkey, and it is only for you:", "{link}", "", "You are in at once. Three short screens show how it works. You make a passkey with Face ID, your fingerprint or a PIN when you sign your first payment. Everything in there is test money, so no real payment can go out.", "", "If something is unclear or does not work, press \"Your pilot\" and tell me. I read every note.", "", "Best,", "Max", "Purser · purseragent.com"].join("\n") },
  nl: { subject: "Je Purser-pilot staat klaar ({pilot})", body: ["Hoi {first},", "", "Bedankt dat je Purser wilt proberen. Je pilot staat klaar.", "", "Open deze link op de telefoon of computer waarmee je wilt tekenen. Hij werkt 7 dagen, tot je je passkey maakt, en is alleen voor jou:", "{link}", "", "Je bent meteen binnen. Drie korte schermen laten zien hoe het werkt. Je maakt een passkey met Face ID, je vingerafdruk of een pincode als je je eerste betaling tekent. Alles daar is testgeld, dus er kan geen echte betaling uitgaan.", "", "Is iets onduidelijk of werkt iets niet? Klik op \"Jouw pilot\" en vertel het me. Ik lees elk bericht.", "", "Groet,", "Max", "Purser · purseragent.com"].join("\n") },
} as const;

export const ASK_WORDS = {
  en: {
    h: "Who asked for a pilot", p: "Everybody who filled in the form on the website. Let them in with one press.", again: "Refresh", none: "Nobody asked yet. A new request shows up here by itself.", zero: "None here.", kinds: "Which requests",
    new: "New", wait: "Not confirmed yet", wait_p: "They did not press the button in the mail yet. After 14 days it is deleted by itself.", replied: "Answered", done: "Done", spam: "Spam", all: "All",
    in: "Let them in", in_new: "Make a new link", in_wait: "Making the link…", in_h: "Your mail to {name} is ready", in_p: "The link in it is for this person only. You see it once, so send it now.", in_open: "Open in my mail", in_copy: "Copy the mail", in_lang: "Language of the mail",
    answer: "Answer first", set_done: "Mark as done", set_new: "Back to new", set_spam: "Spam", more: "More", copy: "Copy address", copied: "Copied", file: "Download their invoice", del: "Delete", del_q: "Delete the request of {name}, with everything they sent? This cannot be undone.", del_yes: "Yes, delete it", del_no: "Keep it", deleted: "Deleted.",
    m_ok: "Confirmation mail handed to the mail service {when}.", m_ok_p: "Did it not arrive? The mail service's log says why.", m_log: "Open the log", m_no: "Confirmation mail not sent.", m_unknown: "Not known whether the confirmation mail left: the mail service did not answer in time.", m_in: "Their mail server took the confirmation {when}.", m_slow: "Their mail server is busy. The mail service keeps trying.", m_spam: "Stopped as spam before it left.", m_back: "Their mail server sent it back.", m_lost: "The mail service could not deliver it.", m_junked: "It arrived, and was marked as spam there.", m_letter: "Sent as a plain letter.", m_none: "No confirmation mail was tried.", m_again: "Send as a plain letter", m_went: "Handed to the mail service.",
    e_plan: "Your Cloudflare plan only mails addresses you verified yourself.", e_domain: "purseragent.com is not ready for sending at Cloudflare.", e_block: "An earlier mail to this address bounced, so Cloudflare stopped mailing it.", e_limit: "The sending limit is reached. Try again tomorrow.", e_refused: "Their mail server refused it.", e_paused: "Cloudflare paused sending for your account.",
    f_company: "Company", f_phone: "Phone", f_residence: "Place", f_comments: "They wrote", f_message: "They wrote", told: "You hear of a new request by {how}.", told_none: "Nothing tells you of a new request yet: look here now and then.", unread: "{n} could not be shown.", failed: "The requests could not be loaded. {why}", kept: "Kept for 12 months on the website's own desk. Not copied here.",
    t_email: "e-mail", t_ntfy: "ntfy", t_telegram: "Telegram", t_whatsapp: "WhatsApp", t_discord: "Discord",
  },
  nl: {
    h: "Wie een pilot aanvroeg", p: "Iedereen die het formulier op de website invulde. Laat ze binnen met één druk.", again: "Ververs", none: "Nog niemand. Een nieuwe aanvraag verschijnt hier vanzelf.", zero: "Hier staat niets.", kinds: "Welke aanvragen",
    new: "Nieuw", wait: "Nog niet bevestigd", wait_p: "Diegene drukte nog niet op de knop in de mail. Na 14 dagen verdwijnt de aanvraag vanzelf.", replied: "Beantwoord", done: "Klaar", spam: "Spam", all: "Alles",
    in: "Laat binnen", in_new: "Maak een nieuwe link", in_wait: "De link wordt gemaakt…", in_h: "Je mail aan {name} staat klaar", in_p: "De link erin is alleen voor deze persoon. Je ziet hem één keer, dus verstuur hem nu.", in_open: "Open in mijn mail", in_copy: "Kopieer de mail", in_lang: "Taal van de mail",
    answer: "Eerst antwoorden", set_done: "Zet op klaar", set_new: "Terug naar nieuw", set_spam: "Spam", more: "Meer", copy: "Kopieer adres", copied: "Gekopieerd", file: "Download hun factuur", del: "Verwijder", del_q: "De aanvraag van {name} verwijderen, met alles wat diegene stuurde? Dit kan niet ongedaan worden gemaakt.", del_yes: "Ja, verwijder", del_no: "Laat staan", deleted: "Verwijderd.",
    m_ok: "Bevestigingsmail aan de maildienst gegeven {when}.", m_ok_p: "Niet aangekomen? In het logboek van de maildienst staat waarom.", m_log: "Open het logboek", m_no: "Bevestigingsmail niet verstuurd.", m_unknown: "Onbekend of de bevestigingsmail weg is: de maildienst antwoordde niet op tijd.", m_in: "Hun mailserver nam de bevestiging aan {when}.", m_slow: "Hun mailserver is bezig. De maildienst blijft het proberen.", m_spam: "Tegengehouden als spam voordat hij wegging.", m_back: "Hun mailserver stuurde hem terug.", m_lost: "De maildienst kon hem niet bezorgen.", m_junked: "Aangekomen, en daar als spam gemarkeerd.", m_letter: "Verstuurd als gewone brief.", m_none: "Er is geen bevestigingsmail geprobeerd.", m_again: "Stuur als gewone brief", m_went: "Aan de maildienst gegeven.",
    e_plan: "Je Cloudflare-abonnement mailt alleen naar adressen die je zelf hebt bevestigd.", e_domain: "purseragent.com is bij Cloudflare nog niet klaar om te versturen.", e_block: "Een eerdere mail naar dit adres kwam terug, dus Cloudflare mailt het niet meer.", e_limit: "De verzendlimiet is bereikt. Probeer het morgen weer.", e_refused: "Hun mailserver weigerde hem.", e_paused: "Cloudflare heeft het versturen voor je account gepauzeerd.",
    f_company: "Bedrijf", f_phone: "Telefoon", f_residence: "Plaats", f_comments: "Schreef", f_message: "Schreef", told: "Je hoort van een nieuwe aanvraag via {how}.", told_none: "Niets meldt je nog een nieuwe aanvraag: kijk hier af en toe.", unread: "{n} konden niet worden getoond.", failed: "De aanvragen konden niet worden geladen. {why}", kept: "Blijft 12 maanden bij de website zelf. Niet hierheen gekopieerd.",
    t_email: "e-mail", t_ntfy: "ntfy", t_telegram: "Telegram", t_whatsapp: "WhatsApp", t_discord: "Discord",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const PILOT_ASKS_JS = String.raw`
${/* --- Who asked for a pilot (cloud/src/consolePilotAsks.ts) ---------------------------------------------------------------- */""}
const PA_W=` + json(ASK_WORDS) + String.raw`,PA_IN=` + json(LET_IN) + String.raw`,PA_RE=` + json({ subject: PILOT_REPLY_SUBJECT, body: PILOT_REPLY_BODY, place: PILOT_REPLY_PLACE }) + String.raw`;
const PA_LOG='https://dash.cloudflare.com/?to=/:account/email-service/sending';
${/** A template with its places filled in, each once and as text: what somebody typed is never read as a place itself. Pure. */ ""}
const paFill=(s,v)=>s.replace(/\{([a-z]+)\}/g,(m,k)=>Object.prototype.hasOwnProperty.call(v,k)?String(v[k]):m);
const paw=(k,v)=>paFill(PA_W[NL?'nl':'en'][k]??k,v||{});
const paFirst=(name)=>String(name||'').trim().split(/\s+/)[0]||'';
${/** The mail's address line, subject and words as a link the mail program opens. Pure. */ ""}
const paMailto=(to,m)=>'mailto:'+encodeURIComponent(to)+'?subject='+encodeURIComponent(m.subject)+'&body='+encodeURIComponent(m.body);
const paReply=(r)=>{const v={first:paFirst(r.name),ref:r.reference,place:r.residence?paFill(PA_RE.place,{residence:r.residence}):''};return {subject:paFill(PA_RE.subject,v),body:paFill(PA_RE.body,v)}};
const paLetIn=(r,k)=>{const w=PA_IN[k.lang]||PA_IN.en,v={first:paFirst(r.name),link:k.link,pilot:k.name};return {subject:paFill(w.subject,v),body:paFill(w.body,v)}};
${/** Why a mail did not go, in words, by the mail service's own code; a code that is not known is shown as it is. Pure. */ ""}
const paWhy=(c)=>/^E_RECIPIENT_(NOT_ALLOWED|PLAN_RESTRICTED)$/.test(c)?paw('e_plan'):/^E_(SENDER_|EMAIL_SENDING_NOT_READY)/.test(c)?paw('e_domain'):c==='E_RECIPIENT_SUPPRESSED'?paw('e_block'):/LIMIT_EXCEEDED$/.test(c)?paw('e_limit'):c==='E_DELIVERY_FAILED'?paw('e_refused'):c==='E_ACCOUNT_SUSPENDED'?paw('e_paused'):'';
${/** The card. A: GET /v1/admin/pilot-requests, or { error }; call: the admin's call with its step-up; slugs: the companies there are; store: this sign-in's keys (pkStore), with the links made here by reference; again(): the page read again. */ ""}
function asksCard(A,call,slugs,store,again){
  const re=btn(paw('again'),'');re.id='pa-again';const reSaid=el('div','pk-said');reSaid.setAttribute('role','status');re.onclick=async()=>{re.disabled=true;reSaid.replaceChildren();try{await again()}catch(e){reSaid.replaceChildren(note(e.message,'bad'))}finally{re.disabled=false}};
  const head=(...x)=>el('div','card pk pa',[el('div','pk-h',[el('div','',[el('h2','',paw('h')),el('p','',paw('p'))]),re]),reSaid,...x]);
  if(!A||A.error)return head(note(paw('failed',{why:(A&&A.error)||''}),'bad'));
  const rows=A.requests,mails=store.asks;const of=(r)=>r.unconfirmed&&r.status==='new'?'wait':r.status;let show=rows.some((r)=>of(r)==='new')||!rows.length?'new':'';
  const kinds=el('div','nt-k'),list=el('ul','pa-l'),said=el('div','pk-said');kinds.setAttribute('role','group');kinds.setAttribute('aria-label',paw('kinds'));said.setAttribute('role','status');
  const say=(m,k)=>said.replaceChildren(note(m,k)),oops=(e)=>say(e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message,'bad'),at=(r,x)=>'/v1/admin/pilot-requests/'+encodeURIComponent(r.reference)+(x||'');
  const set=async(r,status)=>{const j=await call(at(r),{status});r.status=j.status;draw()};
  const mail=(r)=>{const m=r.confirmation,box=el('div','pa-m'),un=m&&!m.sent&&m.error==='timeout';if(!m){box.append(ic('mail'),el('span','',paw('m_none')))}
    else{const o=m.sent&&m.outcome,bad=o&&!['delivered','deferred'].includes(o),said=o==='delivered'?paw('m_in',{when:pkAgo(m.at,Date.now())}):o==='deferred'?paw('m_slow'):o==='rejected'?(/spam/i.test(m.why)?paw('m_spam'):/suppress/i.test(m.why)?paw('e_block'):paw('m_lost')):o==='bounced'?paw('m_back'):o==='complained'?paw('m_junked'):o?paw('m_lost'):m.sent?paw('m_ok',{when:pkAgo(m.at,Date.now())})+' '+paw('m_ok_p'):un?paw('m_unknown'):paw('m_no')+(paWhy(String(m.error||''))?' '+paWhy(String(m.error||'')):'');
      const code=bad?m.why:!m.sent&&!un?m.error:'';box.classList.add(m.sent&&!bad?'ok':'no');box.append(ic(o==='delivered'?'circle-check':m.sent&&!bad?'mail':'triangle-alert'),el('span','',[said+(m.plain&&m.sent?' '+paw('m_letter'):''),code?el('code','idc',code):null]))}
    const go=btn(paw('m_again'),''),log=el('a','btn',[paw('m_log'),ic('arrow-up-right')]);log.href=PA_LOG;log.target='_blank';log.rel='noopener noreferrer';
    go.onclick=async()=>{go.disabled=true;try{const j=await call(at(r),{confirm:true});r.confirmation=Object.assign({plain:true},j.confirmation);draw();say(j.confirmation&&j.confirmation.sent?paw('m_went'):paw('m_no')+' '+(paWhy(String(j.confirmation&&j.confirmation.error||''))),j.confirmation&&j.confirmation.sent?'ok':'warn')}catch(e){oops(e);go.disabled=false}};
    box.append(el('span','pk-acts',[m?log:null,go]));return box};
  ${/* One key for this person, and the mail with its link: shown until this sign-in ends, sent by the owner's own mail program. */""}
  const letIn=(r)=>{const k=mails[r.reference],box=el('div','pa-in');if(!k)return box;const m=paLetIn(r,k),words=el('pre','',m.body),open=el('a','btn primary',[ic('mail'),paw('in_open')]),cp=pkCopy(paw('in_copy'),m.subject+'\n\n'+m.body);
    const lang=el('select','field');lang.setAttribute('aria-label',paw('in_lang'));for(const [v,l] of [['en','English'],['nl','Nederlands']]){const o=el('option','',l);o.value=v;if(v===k.lang)o.selected=true;lang.append(o)}
    lang.onchange=()=>{k.lang=lang.value;k.link=k.link.replace(/&l=(en|nl)$/,'&l='+k.lang);draw()};
    open.href=paMailto(r.email,m);const sent=()=>{if(r.status==='new')set(r,'replied').catch(oops)};open.addEventListener('click',sent);cp.addEventListener('click',sent);
    box.append(el('b','',paw('in_h',{name:r.name})),el('p','',paw('in_p')),words,el('span','pk-acts',[open,cp,lang]));return box};
  const item=(r)=>{const ask=el('div','pk-ask'),first=btn(paw(mails[r.reference]||r.status!=='new'?'in_new':'in'),of(r)==='new'&&!mails[r.reference]?'primary':'','key-round');ask.setAttribute('role','status');first.dataset.act='in';
    first.onclick=async()=>{first.disabled=true;say(paw('in_wait'));try{const lang=NL?'nl':'en',n=pkNext([...slugs,...store.list.map((k)=>k.slug)],1,pkRnd)[0],j=await call('/v1/admin/tenants',{slug:n.slug,name:n.name,owner:{display_name:n.name},language:lang,sandbox:true});
        if(store.gone)return;const link=CFG.origin+'/#/start?c='+encodeURIComponent(j.tenant.slug)+'&k='+encodeURIComponent(j.api_key)+'&l='+lang;store.list=[{...n,key:j.api_key,link},...store.list];mails[r.reference]={name:n.name,slug:n.slug,link,lang};said.replaceChildren();draw()}
      catch(e){oops(e);first.disabled=false}};
    const reply=el('a','btn',[ic('mail'),paw('answer')]);reply.href=paMailto(r.email,paReply(r));reply.addEventListener('click',()=>{if(r.status==='new')set(r,'replied').catch(oops)});
    const to=(k,s)=>{const b=btn(paw(k),'');b.onclick=()=>{b.disabled=true;set(r,s).catch((e)=>{oops(e);b.disabled=false})};return b};
    const file=r.invoice?btn(paw('file'),'','download'):null;if(file)file.onclick=async()=>{file.disabled=true;try{const j=await call(at(r,'/invoice')),raw=atob(j.pdf_base64url.replace(/-/g,'+').replace(/_/g,'/')),by=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)by[i]=raw.charCodeAt(i);
        const a=el('a','');a.href=URL.createObjectURL(new Blob([by],{type:'application/pdf'}));a.download=r.reference+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}catch(e){oops(e)}finally{file.disabled=false}};
    const del=btn(paw('del'),'','x');del.onclick=()=>{const yes=btn(paw('del_yes'),'primary','x'),no=btn(paw('del_no'),'');del.disabled=true;no.onclick=()=>{ask.replaceChildren();del.disabled=false;del.focus()};
      yes.onclick=async()=>{yes.disabled=no.disabled=true;try{await call(at(r,'/erase'),{confirmed:true});rows.splice(rows.indexOf(r),1);delete mails[r.reference];draw();say(paw('deleted'),'ok')}catch(e){oops(e);ask.replaceChildren();del.disabled=false}};
      ask.replaceChildren(el('p','',paw('del_q',{name:r.name})),el('span','pk-acts',[no,yes]));no.focus()};
    const more=el('details','pa-more',[el('summary','',[paw('more'),ic('chevron-down')]),el('span','pk-acts',[r.status==='new'||r.status==='replied'?to('set_done','done'):to('set_new','new'),r.status==='new'?to('set_spam','spam'):null,file,del])]);
    const facts=['company','phone','residence','comments','message'].filter((k)=>r[k]).map((k)=>el('div','',[el('dt','',paw('f_'+k)),el('dd','',r[k])])),li=el('li','pa-i',[
      el('div','pa-w',[coMark(r.name),el('div','',[el('div','pk-name',[el('b','',r.name),el('span','pill'+(of(r)==='new'?' ok':''),paw(of(r)))]),el('span','pa-e',r.email)]),el('time','',pkAgo(r.received_at,Date.now()))]),
      facts.length?el('dl','pa-f',facts):null,of(r)==='wait'?el('p','sub',paw('wait_p')):null,mail(r),el('div','pa-a',[first,reply,pkCopy(paw('copy'),r.email),more]),ask,letIn(r)]);li.dataset.ref=r.reference;return li};
  const draw=()=>{kinds.replaceChildren(...['new','wait','replied','done','spam',''].filter((k)=>!k||k==='new'||rows.some((r)=>of(r)===k)).map((k)=>{const b=el('button','',[paw(k||'all'),el('span','num',String(k?rows.filter((r)=>of(r)===k).length:rows.length))]);b.type='button';b.setAttribute('aria-pressed',String(k===show));b.onclick=()=>{show=k;draw()};return b}));
    ${/* One just answered stays in view while its mail stands ready, so it cannot slip away before it was sent. */""}
    const xs=rows.filter((r)=>!show||of(r)===show||mails[r.reference]);list.replaceChildren(...(xs.length?xs.map(item):[el('li','sub',paw('zero'))]))};
  draw();
  const how=A.told_by.map((k)=>PA_W.en['t_'+k]?paw('t_'+k):k);
  return head(...(rows.length?[kinds,said,list]:[el('p','',paw('none')),said]),el('p','sub',[how.length?paw('told',{how:[...new Set(how)].join(', ')}):paw('told_none'),A.unread?paw('unread',{n:A.unread}):null,paw('kept')].filter(Boolean).join(' ')),...A.problems.map((x)=>note(x,'warn')))}
`;

export const PILOT_ASKS_CSS = `
.pa-l { list-style: none; margin: 0; padding: 0; } .pa-i { display: grid; gap: 14px; padding: 20px 0; } .pa-i + .pa-i { border-top: 1px solid var(--border); } .pa-i > :empty { display: none; }
.pa-w { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 14px; } .pa-w time { font-size: 14px; color: var(--muted); } .pa-e { overflow-wrap: anywhere; color: var(--muted); }
.pa-f { display: grid; gap: 8px; margin: 0; } .pa-f > div { display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 12px; } .pa-f dt { color: var(--muted); } .pa-f dd { margin: 0; overflow-wrap: anywhere; white-space: pre-line; }
.pa-m { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 10px 14px; border-radius: 10px; background: var(--sunken); } .pa-m > .ic, .pa-m > .ic svg { display: block; width: 18px; height: 18px; } .pa-m.no > .ic { color: var(--warn); } .pa-m code { margin-left: 8px; }
.pa-a { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; } .pa-more summary { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 8px; cursor: pointer; list-style: none; } .pa-more summary::-webkit-details-marker { display: none; } .pa-more[open] { flex-basis: 100%; } .pa-more .pk-acts { flex-wrap: wrap; }
.pa-in { display: grid; gap: 12px; padding: 18px; border: 1px solid var(--accent); border-radius: 12px; } .pa-in pre { margin: 0; padding: 14px 16px; border-radius: 10px; background: var(--sunken); font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; } .pa-in .pk-acts { flex-wrap: wrap; } :root body .pa-in select { width: auto; min-height: 44px; }
@media (max-width: 760px) { .pa-m { grid-template-columns: 20px minmax(0, 1fr); } .pa-m .pk-acts { grid-column: 1 / -1; } .pa-f > div { grid-template-columns: minmax(0, 1fr); gap: 2px; } .pa-a > .btn { flex: 1 1 auto; justify-content: center; } }
`;

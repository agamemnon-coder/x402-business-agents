// Purser Cloud's way in (21 Dec 2026): the first thing a customer sees from the site's "Log in". One centred card:
// Continue with Google, Microsoft or GitHub (only those this cloud has configured), a passkey, and a line for whoever
// has no account yet. No company address is asked: the account or the passkey says which company (cloud/src/oidc.ts,
// ./auth.ts companyOfPasskey); it can still be typed, under "Trouble logging in?".
//
// 23 Dec 2026 (the owner: "just have the pilot log in ... keys to enter", "an account sign up with the oauth and then
// request"): a pilot key is typed on this card and opens the start page (#/start, ./console.ts startView), and Sign up
// (#/sign-up) asks for a pilot with a Google, Microsoft or GitHub account: the site's own sign-in fills in the name and
// e-mail, the person reads the form and presses Send themselves (worker/src/pilotSignin.ts).
//
// Here too: accepting an invite with an account or a passkey, making the passkey after an account, choosing between a
// person's companies, and what a refused sign-in says. Each refusal is the API's code in plain words with the next step
// on the page: nobody is left at a dead end. A session signed in with an account reads only; one passkey prompt raises it
// (stepUp in ./console.ts), and the bar that offers it is here.
//
// The script goes into the console's (console.ts, before the views); its words are its own, in English and Dutch. It
// decides nothing: the server checks the provider's answer, the invite and the passkey.

import { SIGNIN_PROVIDERS, signinStartPath } from "../../src/business/pilotRequest.js";
import { SITE_ORIGIN } from "./siteHeader.js";

/** Where someone without an account starts: the trial on their own invoices while it is open, else the pilot's form. */
export const TRY_OWN_INVOICES = `${SITE_ORIGIN}/pilot`;
export const ASK_FOR_PILOT = `${SITE_ORIGIN}/business#pilot`;
const ORDER: readonly string[] = ["google", "microsoft", "github"];
/** Signing up with an account: the site's own sign-in for the pilot form, one per provider. */
export const SIGN_UP_WITH: Readonly<Record<string, string>> = Object.fromEntries([...SIGNIN_PROVIDERS].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).map((p) => [p, `${SITE_ORIGIN}${signinStartPath(p)}`]));

export const SIGNIN_WORDS = {
  en: {
    h: "Log in", with: "Continue with {p}", or: "or", passkey: "Log in with Face ID", used: "It was already used, or a newer one was sent. Log in with Face ID, or open the newest link.", used_p: "On another phone, or nothing set up yet? Ask Purser for a new link.", oth: "Here Face ID often does not work.", passkey_p: "Your face, finger or PIN: the passkey you made.", new_q: "New here?", new_a: "Try it with your own invoices", new_ask: "Ask for a pilot", sign_up: "Sign up", lang: "Nederlands",
    pkey: "Got a pilot key?", pkey_go: "Start", pkey_bad: "A pilot key starts with pck_. Paste all of it.",
    su_h: "Sign up", su_p: "Ask for a pilot in one minute. A person at Purser reads it and answers you.", su_mail: "Use my e-mail", su_have: "Already have an account?",
    more: "Trouble logging in?", slug: "Company address", slug_go: "Log in", foot: "Purser is software, not a bank. Test money only.", law_p: "Privacy", law_t: "Terms", law_c: "Cookies", site: "Purser's website",
    opening: "Opening {p}…", again: "Use another {p} account", back: "Back to log in",
    nl_h: "This {p} account isn't linked to a company yet", nl_p: "Purser never guesses your company from an e-mail address. Pick what fits you:",
    nl_inv: "I was invited", nl_inv_p: "Open the link you were sent, and choose {p} there.",
    nl_pk: "I already have a passkey", nl_pk_p: "Use it once. {p} is linked right after, so next time one tap is enough.", nl_pk_b: "Use passkey and link {p}",
    nl_new: "I'm new here", nl_new_p: "Try Purser on three of your own invoices. No bank connection.", nl_new_b: "Start", nl_ask_p: "Ask for a pilot: free, on test money. Purser sends you an invite.",
    cc_h: "Which company?", cc_p: "Your {p} account is linked to more than one.",
    start_lost: "That log-in took longer than ten minutes, or was started in another tab. Start again.", declined: "You stopped at {p}. Nothing changed.",
    provider_refused: "{p} did not accept that log-in. Nothing changed. Try again.", provider_down: "{p} did not answer. Try again in a minute, or use your passkey.",
    bad_token: "{p}'s answer did not check out, so nobody was logged in. Try again.", no_access: "You no longer have access to this company. Ask one of its owners.",
    linked_elsewhere: "Someone else in this company already uses this {p} account. Choose another account.", provider_off: "Logging in with {p} is off right now. Use your passkey.",
    wrong_person: "That link was started by someone else. Start again.", busy: "Too many log-ins at once. Try again in a few minutes.",
    replaces_link: "You already log in to this company with another {p} account. Nothing changed. Open your invite again and choose to replace it, or pick the same account.",
    rep_q: "You already linked a {p} account to this company. The one you choose now takes its place, and the old one stops logging you in.", rep_go: "Replace it", rep_no: "Keep the old one",
    unlinked: "Your passkey is made. The accounts linked to you before ({list}) no longer log you in. Link your own again in Settings.",
    invite_spent: "This invite was used, replaced or has expired. Ask an owner of your company for a new one.",
    pk_first: "First time here? Open the link in your invitation again: you turn on Face ID there.",
    pk_failed: "That passkey did not work. Use one you made for Purser Cloud, or type your company's address under Trouble logging in.",
    inv_h: "You're invited to {company}", inv_p: "You'll join as {person}. Choose how you want to log in.", inv_check: "Checking your invite…", inv_pk: "Make a passkey",
    inv_note: "With a passkey you can sign payments and change settings. With an account alone you can look.", inv_bad: "This invite doesn't work any more",
    inv_bad_p: "It was used, replaced or has expired. Ask an owner of your company to invite you again: Settings, People.",
    pn_h: "You're in. Make your passkey", pn_p: "{p} lets you look around. Your passkey (your face, finger or PIN) is what signs payments and changes settings. It takes one minute.",
    pn_go: "Make my passkey", pn_later: "Look around first", pn_until: "You can still make it with this invite until {time}.", pn_done: "Passkey made. Purser asks for it when you sign or change something.",
    ro: "You're logged in with {p}, so you can look. Purser asks for your passkey when you sign or change something.", ro_none: "You're logged in with {p}, so you can look. To sign or change something, make your passkey first.",
    ro_b: "Use passkey now", ro_page: "Part of this page opens with your passkey.", ro_face: "Turn on Face ID to see all of this page.", ro_on: "Turn on Face ID", an_account: "an account",
    no_passkey: "You have no passkey here yet. Ask an owner of your company for a new invite, and make one with it.",
    linked: "{p} is linked. Next time, log in with one tap.", signed_as: "Logged in with {p}",
  },
  nl: {
    h: "Inloggen", with: "Verder met {p}", or: "of", passkey: "Inloggen met Face ID", used: "Hij is al gebruikt, of er is een nieuwere gestuurd. Log in met Face ID, of open de nieuwste link.", used_p: "Op een andere telefoon, of nog niets ingesteld? Vraag Purser om een nieuwe link.", oth: "Hier werkt Face ID vaak niet.", passkey_p: "Je gezicht, vinger of pincode: de passkey die je maakte.", new_q: "Nieuw hier?", new_a: "Probeer het met je eigen facturen", new_ask: "Vraag een pilot aan", sign_up: "Aanmelden", lang: "English",
    pkey: "Heb je een pilotsleutel?", pkey_go: "Start", pkey_bad: "Een pilotsleutel begint met pck_. Plak hem helemaal.",
    su_h: "Aanmelden", su_p: "Vraag in één minuut een pilot aan. Iemand van Purser leest het en antwoordt je.", su_mail: "Gebruik mijn e-mail", su_have: "Heb je al een account?",
    more: "Lukt inloggen niet?", slug: "Bedrijfscode", slug_go: "Log in", foot: "Purser is software, geen bank. Alleen testgeld.", law_p: "Privacy", law_t: "Voorwaarden", law_c: "Cookies", site: "De website van Purser",
    opening: "{p} wordt geopend…", again: "Gebruik een ander {p}-account", back: "Terug naar inloggen",
    nl_h: "Dit {p}-account is nog niet aan een bedrijf gekoppeld", nl_p: "Purser raadt je bedrijf nooit uit een e-mailadres. Kies wat bij je past:",
    nl_inv: "Ik ben uitgenodigd", nl_inv_p: "Open de link die je kreeg en kies daar {p}.",
    nl_pk: "Ik heb al een passkey", nl_pk_p: "Gebruik hem één keer. {p} wordt meteen daarna gekoppeld; de volgende keer is één tik genoeg.", nl_pk_b: "Gebruik passkey en koppel {p}",
    nl_new: "Ik ben nieuw hier", nl_new_p: "Probeer Purser op drie van je eigen facturen. Zonder bankkoppeling.", nl_new_b: "Begin", nl_ask_p: "Vraag een pilot aan: gratis, met testgeld. Purser stuurt je een uitnodiging.",
    cc_h: "Welk bedrijf?", cc_p: "Je {p}-account is aan meer dan één bedrijf gekoppeld.",
    start_lost: "Dat inloggen duurde langer dan tien minuten of begon in een ander tabblad. Begin opnieuw.", declined: "Je bent bij {p} gestopt. Er is niets veranderd.",
    provider_refused: "{p} nam de inlog niet aan. Er is niets veranderd. Probeer het opnieuw.", provider_down: "{p} gaf geen antwoord. Probeer het over een minuut, of gebruik je passkey.",
    bad_token: "Het antwoord van {p} klopte niet, dus niemand is ingelogd. Probeer het opnieuw.", no_access: "Je hebt geen toegang meer tot dit bedrijf. Vraag het een van de eigenaren.",
    linked_elsewhere: "Iemand anders in dit bedrijf gebruikt dit {p}-account al. Kies een ander account.", provider_off: "Inloggen met {p} staat nu uit. Gebruik je passkey.",
    wrong_person: "Die koppeling is door iemand anders gestart. Begin opnieuw.", busy: "Te veel inlogpogingen tegelijk. Probeer het over een paar minuten.",
    replaces_link: "Je logt bij dit bedrijf al in met een ander {p}-account. Er is niets veranderd. Open je uitnodiging opnieuw en kies voor vervangen, of kies hetzelfde account.",
    rep_q: "Je hebt al een {p}-account aan dit bedrijf gekoppeld. Het account dat je nu kiest komt daarvoor in de plaats, en met het oude kun je niet meer inloggen.", rep_go: "Vervangen", rep_no: "Het oude houden",
    unlinked: "Je passkey is gemaakt. Met de accounts die aan je gekoppeld waren ({list}) kun je niet meer inloggen. Koppel je eigen account opnieuw in Instellingen.",
    invite_spent: "Deze uitnodiging is gebruikt, vervangen of verlopen. Vraag een eigenaar van je bedrijf om een nieuwe.",
    pk_first: "Eerste keer hier? Open de link uit je uitnodiging opnieuw: daar zet je Face ID aan.",
    pk_failed: "Die passkey werkte niet. Gebruik er een die je voor Purser Cloud maakte, of typ het adres van je bedrijf onder Lukt inloggen niet.",
    inv_h: "Je bent uitgenodigd voor {company}", inv_p: "Je doet mee als {person}. Kies hoe je wilt inloggen.", inv_check: "Je uitnodiging wordt gecontroleerd…", inv_pk: "Maak een passkey",
    inv_note: "Met een passkey teken je betalingen en wijzig je instellingen. Met alleen een account kun je kijken.", inv_bad: "Deze uitnodiging werkt niet meer",
    inv_bad_p: "Hij is gebruikt, vervangen of verlopen. Vraag een eigenaar van je bedrijf om je opnieuw uit te nodigen: Instellingen, Mensen.",
    pn_h: "Je bent binnen. Maak je passkey", pn_p: "Met {p} kun je rondkijken. Met je passkey (je gezicht, vinger of pincode) teken je betalingen en wijzig je instellingen. Het kost één minuut.",
    pn_go: "Maak mijn passkey", pn_later: "Eerst rondkijken", pn_until: "Met deze uitnodiging kan het nog tot {time}.", pn_done: "Passkey gemaakt. Purser vraagt erom als je iets tekent of wijzigt.",
    ro: "Je bent ingelogd met {p} en kunt dus kijken. Purser vraagt je passkey als je iets tekent of wijzigt.", ro_none: "Je bent ingelogd met {p} en kunt dus kijken. Maak eerst je passkey om iets te tekenen of te wijzigen.",
    ro_b: "Gebruik nu passkey", ro_page: "Een deel van deze pagina opent met je passkey.", ro_face: "Zet Face ID aan om alles op deze pagina te zien.", ro_on: "Zet Face ID aan", an_account: "een account",
    no_passkey: "Je hebt hier nog geen passkey. Vraag een eigenaar van je bedrijf om een nieuwe uitnodiging en maak er een.",
    linked: "{p} is gekoppeld. Log de volgende keer in met één tik.", signed_as: "Ingelogd met {p}",
  },
} as const;

/** The providers' own marks (each one's branding guidance: its logo beside "Continue with"), as src/redesign/business.ts draws them. */
export const MARKS = {
  google: `<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`,
  microsoft: `<svg viewBox="0 0 23 23" width="18" height="18" aria-hidden="true"><path fill="#F25022" d="M1 1h10v10H1z"/><path fill="#7FBA00" d="M12 1h10v10H12z"/><path fill="#00A4EF" d="M1 12h10v10H1z"/><path fill="#FFB900" d="M12 12h10v10H12z"/></svg>`,
  github: `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 .5C5.73.5.5 5.73.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.56-.29-5.25-1.28-5.25-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.7 5.39-5.27 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.73 18.27.5 12 .5Z"/></svg>`,
  apple: `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M16.37 12.7c.02 2.6 2.28 3.46 2.3 3.47-.02.06-.36 1.24-1.19 2.45-.72 1.05-1.46 2.1-2.64 2.12-1.15.02-1.53-.68-2.85-.68-1.32 0-1.73.66-2.82.7-1.13.04-2-1.14-2.72-2.18-1.48-2.14-2.61-6.05-1.09-8.69a4.22 4.22 0 0 1 3.56-2.16c1.11-.02 2.16.75 2.84.75.68 0 1.96-.93 3.3-.79.56.02 2.14.23 3.15 1.71-.08.05-1.88 1.1-1.84 3.3M14.2 5.3c.6-.73 1.01-1.75.9-2.76-.87.03-1.92.58-2.54 1.31-.56.65-1.05 1.68-.92 2.67.97.08 1.96-.49 2.56-1.22"/></svg>`,
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const SIGNIN_JS = String.raw`
${/* --- The way in (cloud/src/consoleSignIn.ts) -------------------------------------------------------------------------- */""}
const SI_W=` + json(SIGNIN_WORDS) + String.raw`;
function si(k,v){const W=SI_W[NL?'nl':'en'];let s=W[k]??SI_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s}
const SI_MARK=` + json(MARKS) + String.raw`;
const PROVIDER={google:'Google',microsoft:'Microsoft',github:'GitHub',apple:'Apple'};
const provName=(p)=>PROVIDER[p]||si('an_account');
const idpsOn=()=>(CFG.idps||[]).filter((p)=>PROVIDER[p]);
${/* The page promises only what is open (CFG.trial: the trial's own switch, read when the page is served). */""}
const SIGN_UP=` + json(SIGN_UP_WITH) + String.raw`,ASK=` + json(ASK_FOR_PILOT) + String.raw`;
const TRY_OWN=CFG.trial?` + json(TRY_OWN_INVOICES) + String.raw`:` + json(ASK_FOR_PILOT) + String.raw`;
${/* The invite an open page came from, when its address was cleared: changing the language opens it again. */""}
let siKeep=null;
${/* An invite opens in the language it was made in, unless this browser already chose one. The address it opens again with */""}
${/* carries no language, so it is taken once and the switch on the page always wins. */""}
function inviteLang(l){if((l!=='nl'&&l!=='en')||PREF||l===L.lang||!siKeep)return false;history.replaceState(null,'',siKeep);useLanguage(l);return true}
function siLang(){const b=el('button','linkish si-lang',si('lang'));b.type='button';b.lang=NL?'en':'nl';b.onclick=()=>{if(siKeep)history.replaceState(null,'',siKeep);useLanguage(NL?'en':'nl')};return b}
${/* A start waiting for the provider to send the browser back: in this tab only, ten minutes at most. */""}
const OIDC_KEY='purser.oidc';
function oidcPending(o){try{if(o)sessionStorage.setItem(OIDC_KEY,JSON.stringify(Object.assign({at:Date.now()},o)));else{const v=JSON.parse(sessionStorage.getItem(OIDC_KEY)||'null');sessionStorage.removeItem(OIDC_KEY);return v&&Date.now()-v.at<600000?v:null}}catch(e){return null}}
${/* What a refused sign-in says: the API's code in plain words, the provider's name in it; anything else as the page says it. */""}
const siWhy=(e,p)=>{const c=e&&e.code;return c&&SI_W.en[c]&&/^[a-z_]+$/.test(c)?si(c,{p:provName(p)}):signInWords(e)};
async function idpGo(p,body,pend){const o=await api('/v1/auth/oidc/'+p+'/start',{method:'POST',token:'-',body});oidcPending(Object.assign({provider:p,browser_secret:o.browser_secret},pend));location.assign(o.url)}
${/** A provider's own mark (SI_MARK, a drawing in this page), beside its name. */ ""}
const siMark=(p)=>{const m=el('span','pv');m.innerHTML=SI_MARK[p];m.setAttribute('aria-hidden','true');return m};
function idpBtn(p,label,run,status){const m=siMark(p);const b=el('button','btn big wide',[m,label]);b.type='button';b.id='oidc-'+p;
  b.onclick=async()=>{b.disabled=true;status.replaceChildren(note(si('opening',{p:provName(p)})));try{await run()}catch(e){status.replaceChildren(note(siWhy(e,p),'bad'));b.disabled=false}};return b}
${/* The frame every page before the sign-in shares: the mark, a card, one quiet line. */""}
function siCard(kids,cls){siFrame(el('div','card auth'+(cls?' '+cls:''),kids))}
function siFrame(card){
  const home=el('a','si-brand',[(()=>{const m=el('span','mk');m.append(document.querySelector('.abrand .mk svg').cloneNode(true));return m})(),'Purser']);home.href=CFG.site;home.title=si('site');
  view().replaceChildren(el('div','si',[home,card,el('p','si-foot',[si('foot')+' ',S?null:siLang()]),el('p','si-law',[lawLink('privacy',si('law_p')),lawLink('terms',si('law_t')),lawLink('cookies',si('law_c'))])]))}
const siRow=(title,sub,act)=>el('div','row-s',[el('div','',[el('b','',title),el('span','m',sub)]),act||null]);
${/* After a sign-in: the account that was not linked yet is linked now (the passkey was just used, so it is fresh), or the */""}
${/* page the last session ended on, or the Overview. */""}
async function siDone(slug,link){try{localStorage.setItem('purser.cloud.slug',slug)}catch(e){}
  if(link){try{const o=await api('/v1/me/identities/'+link+'/start',{method:'POST'});oidcPending({purpose:'link',provider:link,browser_secret:o.browser_secret,then:'#/overview'});location.assign(o.url);return}catch(e){if(e instanceof Expired)return}}
  go(takePage(slug)||'#/overview')}
${/* dead: from a link that was used, which is not the one to open again. */""}
async function siPasskey(b,status,slug,link,dead){b.disabled=true;
  try{await signIn(slug||null,status);await siDone(S.slug,link)}
  catch(e){if(!(e instanceof Expired))status.replaceChildren(...[note(e.name==='NotAllowedError'?t('cs.passkey_cancelled'):e.status===401&&!slug?si('pk_failed'):signInWords(e),'bad'),e.name==='NotAllowedError'&&!dead?el('p','fine',si('pk_first')):null].filter(Boolean))}finally{b.disabled=false}}
const siLink=(words,href)=>{const a=el('a','',words);a.href=href;return a};
${/* A pilot key as somebody pasted it: the key alone, or the whole start link it came in. What is not one comes back as it is. */""}
const keyOf=(v)=>{const s=String(v||'').trim(),m=/[#?&]k=(pck_[A-Za-z0-9_-]{10,200})(?:&|$)/.exec(s);return m?m[1]:s};
${/* The key typed on the log-in page, on its way to the start page: in memory only, taken once. */""}
let keyIn='';
${/** What is wrong with a field, said where it is: the words are its description, and the mark goes with the next change. */ ""}
function siWrong(f,status,words){status.id='si-st';status.replaceChildren(note(words,'bad'));f.setAttribute('aria-invalid','true');f.setAttribute('aria-describedby','si-st');f.focus();
  f.addEventListener('input',()=>{f.removeAttribute('aria-invalid');f.removeAttribute('aria-describedby')},{once:true})}
${/** The field for a pilot key, on the log-in card: the start page checks it. */ ""}
function pilotKeyField(status){const k=el('input','field');k.id='pilot-key';k.type='password';k.autocomplete='off';k.placeholder='pck_…';k.spellcheck=false;const l=el('label','',si('pkey'));l.htmlFor='pilot-key';
  const b=btn(si('pkey_go'),'big');b.id='pilot-key-go';b.onclick=()=>{const v=keyOf(k.value);if(!/^pck_[A-Za-z0-9_-]{10,200}$/.test(v)){siWrong(k,status,si('pkey_bad'));return}keyIn=v;k.value='';go('#/start')};
  k.onkeydown=(e)=>{if(e.key==='Enter')b.click()};return el('div','si-key',[l,k,b])}
${/* Signing up: an account at one of the three fills in the pilot form on the site; its Send stays the person's own press. */""}
function signUpView(){
  siKeep=null;title(si('su_h'));
  const with_=Object.keys(SIGN_UP).map((p)=>{const a=el('a','btn big wide',[siMark(p),si('with',{p:provName(p)})]);a.id='signup-'+p;a.href=SIGN_UP[p];a.referrerPolicy='origin';return a});
  const mail=el('a','btn big wide',[ic('mail'),si('su_mail')]);mail.id='signup-mail';mail.href=ASK;
  siCard([el('h1','',si('su_h')),el('p','m',si('su_p')),...with_,el('div','or',si('or')),mail,
    el('p','si-new',[si('su_have')+' ',siLink(si('h'),'#/sign-in')]),CFG.trial?el('p','si-new',siLink(si('new_a'),TRY_OWN)):null])}
function signInView(){
  siKeep=null;
  title(si('h'));
  const status=el('div','si-st');status.setAttribute('role','status');
  const pk=btn(si('passkey'),'primary big wide','scan-face');pk.id='passkey';pk.title=t('cs.passkey_note');pk.onclick=()=>siPasskey(pk,status,null);
  const idps=idpsOn().map((p)=>idpBtn(p,si('with',{p:provName(p)}),()=>idpGo(p,{},{purpose:'sign-in'}),status));
  ${/* The company's address, for a passkey that does not say its company by itself. */""}
  const slug=el('input','field');slug.id='slug';slug.autocomplete='organization';slug.placeholder='your-company';slug.spellcheck=false;
  try{slug.value=localStorage.getItem('purser.cloud.slug')||''}catch(e){}
  const sl=el('label','',si('slug'));sl.htmlFor='slug';const sb=btn(si('slug_go'),'big');sb.id='slug-go';
  sb.onclick=()=>{const s=slug.value.trim().toLowerCase();if(!/^[a-z0-9][a-z0-9-]{1,40}$/.test(s)){siWrong(slug,status,t('cs.slug_rule'));return}siPasskey(sb,status,s)};
  slug.onkeydown=(e)=>{if(e.key==='Enter')sb.click()};
  const more=el('details','lost',[el('summary','',si('more')),el('div','si-more',[el('div','si-key',[sl,slug,sb]),CFG.guest?guestButton():null,lostPasskey()])]);
  siCard([el('h1','',si('h')),...idps,idps.length?el('div','or',si('or')):null,pk,el('p','fine',si('passkey_p')),status,el('div','or',si('or')),pilotKeyField(status),
    el('p','si-new',[si('new_q')+' ',siLink(si('sign_up'),'#/sign-up'),...(CFG.trial?[' · ',siLink(si('new_a'),TRY_OWN)]:[])]),more]);
  if(notice){status.append(note(notice,'bad'));notice=null}
  if(!hasPasskeys()){pk.disabled=true;sb.disabled=true;status.append(note(t('cs.no_passkeys'),'bad'))}else if(IN_APP)status.append(otherBrowser())
}
${/* The demo company, read only (POST /v1/auth/guest): only where this cloud holds one. */""}
function guestButton(){const gb=btn(t('cs.guest.button'),'big wide','arrow-up-right');gb.id='guest';gb.title=t('cs.guest.sub');const gs=el('div','');gs.setAttribute('role','status');
  gb.onclick=async()=>{gb.disabled=true;gs.replaceChildren(note(t('cs.guest.opening')));try{await guestIn(true)}catch(e){gs.replaceChildren(note(t('cs.guest.failed',{error:e.message}),'bad'));gb.disabled=false}};
  return el('div','guest',[gb,gs])}
${/* An account the provider vouches for that no company knows: what to do next, for each of the three people it can be. */""}
function notLinkedView(p){
  const n=provName(p),status=el('div','si-st');status.setAttribute('role','status');title(si('h'));
  const pk=btn(si('nl_pk_b',{p:n}),'big wide','scan-face');pk.id='passkey-link';pk.disabled=!hasPasskeys();pk.onclick=()=>siPasskey(pk,status,null,p);
  const start=el('a','btn big wide',si(CFG.trial?'nl_new_b':'new_ask'));start.href=TRY_OWN;
  const again=el('button','linkish',si('again',{p:n}));again.type='button';again.onclick=()=>idpGo(p,{},{purpose:'sign-in'}).catch((e)=>status.replaceChildren(note(siWhy(e,p),'bad')));
  siCard([el('h1','',si('nl_h',{p:n})),el('p','m',si('nl_p')),el('div','rows',[siRow(si('nl_inv'),si('nl_inv_p',{p:n})),siRow(si('nl_pk'),si('nl_pk_p',{p:n}),pk),siRow(si('nl_new'),si(CFG.trial?'nl_new_p':'nl_ask_p'),start)]),status,el('p','si-new',[again,' ',siLink(si('back'),'#/sign-in')])],'wide')}
function chooseCompanyView(p,list){
  const status=el('div','si-st');status.setAttribute('role','status');title(si('cc_h'));
  siCard([el('h1','',si('cc_h')),el('p','m',si('cc_p',{p:provName(p)})),...list.map((c)=>{const b=btn(String(c.company),'big wide');b.onclick=async()=>{b.disabled=true;try{await idpGo(p,{tenant:c.tenant},{purpose:'sign-in'})}catch(e){b.disabled=false;status.replaceChildren(note(siWhy(e,p),'bad'))}};return b}),status,el('p','si-new',siLink(si('back'),'#/sign-in'))])}
${/* Back from the provider (GET or POST /v1/auth/oidc/{provider}/callback put its answer in this fragment): a sign-in or an */""}
${/* invite gets a read-only session; a link is finished by the signed-in person who started it. */""}
async function oidcBack(q){
  const p=q.get('provider');const pend=oidcPending();const link=!!(pend&&pend.purpose==='link');const linkTo=(pend&&pend.then)||'#/settings?at=identities';
  history.replaceState(null,'',S?'#/overview':'#/sign-in');
  const stop=(words)=>{if(S){idNote=[words,'bad'];return go(linkTo)}notice=words;return go('#/sign-in')};
  if(!pend||pend.provider!==p)return stop(si('start_lost'));
  if(q.get('error')||!q.get('code'))return stop(si('declined',{p:provName(p)}));
  const body={code:q.get('code'),state:q.get('state'),browser_secret:pend.browser_secret};
  if(link){if(!S)return go('#/sign-in');try{await api('/v1/me/identities/'+p+'/finish',{method:'POST',body});idNote=[si('linked',{p:provName(p)}),'ok']}catch(e){if(e instanceof Expired)return;idNote=[siWhy(e,p),'bad']}return go(linkTo)}
  let r;try{r=await api('/v1/auth/oidc/'+p+'/finish',{method:'POST',token:'-',body})}
  catch(e){if(e.code==='not_linked')return notLinkedView(p);if(e.code==='choose_company'&&e.body&&Array.isArray(e.body.companies))return chooseCompanyView(p,e.body.companies);return stop(siWhy(e,p))}
  S={token:r.session,exp:Date.now()+r.expires_in*1000-5000,slug:r.tenant,via:p};
  ${/* After an invite: the one-time secret the passkey is made with, kept with the session, in this tab, until it is used or ends. */""}
  if(r.passkey)S.pk={id:r.passkey.enrolment_id,k:r.passkey.token,exp:Date.parse(r.passkey.expires_at)};
  save(S);try{localStorage.setItem('purser.cloud.slug',S.slug)}catch(e){}ME=null;if(S.pk){dropPage();return go('#/passkey')}go(takePage(S.slug)||'#/overview')}
const pkWaiting=()=>!!(S&&S.pk&&S.pk.exp>Date.now());
${/** The signed-in person's passkey, made with what their invite left them. */ ""}
async function makeMyPasskey(phone){const m=await me();await enrolPasskey({slug:S.slug,name:(m.user&&m.user.display_name||'')+' · '+S.slug,enrolment_id:S.pk.id,token:S.pk.k,phone});delete S.pk;save(S);ME=null;await me()}
async function passkeyNextView(){
  if(!pkWaiting())return go('#/overview');
  title(si('pn_h'));const status=el('div','si-st');status.setAttribute('role','status');const how={phone:false};
  const b=btn(si('pn_go'),'primary big','scan-face');b.disabled=!hasPasskeys();if(!hasPasskeys())status.append(note(t('cs.no_passkeys_short'),'bad'));
  b.onclick=async()=>{b.disabled=true;status.replaceChildren(note(t('cs.follow_device')));try{await makeMyPasskey(how.phone);idNote=[si('pn_done'),'ok'];go('#/overview')}catch(e){b.disabled=false;if(!(e instanceof Expired))status.replaceChildren(...passkeyFail(e,b,how))}};
  const later=el('a','btn big',si('pn_later'));later.href='#/overview';
  view().replaceChildren(el('div','head',[el('div','',[el('h1','',si('pn_h')),el('p','lede',si('pn_p',{p:provName(S.via)}))])]),el('div','row2',[b,later]),status,el('p','m',si('pn_until',{time:stamp(new Date(S.pk.exp).toISOString())})))}
${/* The line for a session signed in with an account: what it can do, and the passkey in one tap (or making it first). */""}
function readOnlyLine(){if(!S||!S.via||S.via==='starter')return null;const none=!!(ME&&ME.has_passkey===false);const status=el('div','');status.setAttribute('role','status');
  const b=btn(none?si('pn_go'):si('ro_b'),'','scan-face');b.id='ro-passkey';if(none&&!pkWaiting()){b.hidden=true;status.append(note(si('no_passkey')))}
  b.onclick=async()=>{if(none)return go('#/passkey');b.disabled=true;try{await stepUp();route()}catch(e){b.disabled=false;if(!(e instanceof Expired))status.replaceChildren(note(e.message,'bad'))}};
  const card=el('div','card rows ro',[el('div','row-s',[el('div','',[el('b','',si('signed_as',{p:provName(S.via)})),el('span','m',si(none?'ro_none':'ro',{p:provName(S.via)}))]),b]),status]);card.id='read-only';return card}
${/* A page whose reads need the passkey, opened with an account: said once on top, never a prompt nobody asked for. */""}
let pkBar=null;
function askPasskeyBar(){if(pkBar&&pkBar.isConnected)return;const none=S&&S.via==='starter',b=btn(si(none?'ro_on':'ro_b'),'','scan-face');b.onclick=async()=>{b.disabled=true;try{await stepUp();pkBar.remove();route()}catch(e){b.disabled=false;if(!(e instanceof Expired))pkBar.append(note(e.message,'bad'))}};
  pkBar=el('div','card rows ro',[el('div','row-s',[el('div','',[el('b','',si(none?'ro_face':'ro_page'))]),b])]);pkBar.id='pk-bar';const w=view();${/* Somebody who still looks around with the pilot key: at the foot of the page, not over what they came for. */""}if(S&&S.via==='starter'&&/^#\/invoices\//.test(location.hash))w.append(pkBar);else (w.querySelector('.head')||w.firstChild||w).after(pkBar)}
${/* An invited person (the owner shares the link; its secret is in the fragment, never sent to a server by opening it). */""}
function enrolView(q){
  const e=q.get('e')||'',k=q.get('k')||'';
  history.replaceState(null,'','#/enrol');siKeep=e&&k?'#/enrol?e='+encodeURIComponent(e)+'&k='+encodeURIComponent(k):null;if(inviteLang(q.get('l')))return;title(t('cs.enrol_title'));
  const bad=()=>siCard([el('h1','',si('inv_bad')),el('p','m',si('inv_bad_p')),siLink(si('back'),'#/sign-in')],'enrol');
  if(!e||!k)return bad();
  siCard([el('h1','',si('inv_check'))],'enrol');
  ${/* Which company and person the secret is for comes from the server, never from the link (red team round 5). */""}
  api('/v1/auth/invite',{method:'POST',token:'-',body:{enrolment_id:e,token:k}}).then((inv)=>{
    const status=el('div','si-st');status.setAttribute('role','status');const how={phone:false};
    const b=btn(si('inv_pk'),'primary big wide','scan-face');b.id='make-passkey';
    let made=null;
    ${/* An owner's recovery: the accounts linked before are gone, and the Overview says so. */""}
    const inNow=async()=>{if(made.accounts_unlinked&&made.accounts_unlinked.length)idNote=[si('unlinked',{list:made.accounts_unlinked.map(provName).join(', ')}),'ok'];await siDone(inv.tenant)};
    b.onclick=async()=>{b.disabled=true;try{status.replaceChildren(note(t('cs.follow_device')));
      made=(await enrolPasskey({slug:inv.tenant,name:inv.person+' · '+inv.tenant,enrolment_id:e,token:k,phone:how.phone,kept:how}))||{};
      status.replaceChildren(note(t('cs.passkey_saved'),'ok'));history.replaceState(null,'','#/sign-in');await signIn(inv.tenant,status);await inNow()}
      catch(x){b.disabled=false;if(x instanceof Expired)return;
        if(made)savedLogIn(x,inv.tenant,status,(kids)=>siCard([el('h1','',si('inv_h',{company:inv.company})),...kids,status],'enrol'),inNow);else status.replaceChildren(...passkeyFail(x,b,how))}};
    ${/* An account of this provider is linked already: the page asks before the new one takes its place. */""}
    const accept=async(p,replace)=>{try{await idpGo(p,Object.assign({invite:{enrolment_id:e,token:k},privacy_notice:CFG.privacyNotice},replace?{replace:true}:{}),{purpose:'invite'})}
      catch(x){if(replace||!x||x.code!=='replaces_link')throw x;const again=$('#oidc-'+p);if(again)again.disabled=false;
        const yes=btn(si('rep_go'),'primary'),no=btn(si('rep_no'));yes.id='replace-link';no.onclick=()=>status.replaceChildren();
        yes.onclick=async()=>{yes.disabled=true;try{await accept(p,true)}catch(y){status.replaceChildren(note(siWhy(y,p),'bad'))}};
        status.replaceChildren(note(si('rep_q',{p:provName(p)}),'warn'),el('div','row2',[yes,no]));yes.focus()}};
    const idps=idpsOn().map((p)=>idpBtn(p,si('with',{p:provName(p)}),()=>accept(p,false),status));
    const all=[...idps,b];const c=consentBox({set disabled(v){for(const x of all)x.disabled=v||(x===b&&!hasPasskeys())},get disabled(){return false}});
    if(!hasPasskeys())status.append(note(t('cs.no_passkeys_short'),'bad'));
    siCard([el('h1','',si('inv_h',{company:inv.company})),el('p','m',[si('inv_p',{person:inv.person})]),c,...idps,idps.length?el('div','or',si('or')):null,b,status,idps.length?el('p','m s',si('inv_note')):null],'enrol');
  },(x)=>{if(x.status===401)return bad();siCard([el('h1','',si('inv_bad')),note(signInWords(x),'bad'),siLink(si('back'),'#/sign-in')],'enrol')});
}
`;

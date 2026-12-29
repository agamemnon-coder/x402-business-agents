// The pilot's own place in the portal (27 Dec 2026, the owner: "a clear pilot button in the menu where they can give feedback
// and report things"; 28 Dec 2026, of what stood here: "this is weak and ugly, be critical"). Both pages stand on the stage of
// ./consoleStage.ts, as the first steps do: one thing to do, one button in its place, one white sheet of paper.
//
//   pilotHub()     the top of #/pilot, for every sandbox company: write a note, and on the paper the one question of the pilot.
//                  Under it what there is to try, in lines.
//   hubEnough()    "I have seen enough": the end report (./consoleReport.ts), here, after the first steps and in the Sandbox.
//
// It reads what the company's records say and changes nothing: a note goes out through the feedback window
// (./consoleCompany.ts openFb), and every other button opens a page.

export const HUB_WORDS = {
  en: {
    h: "Your pilot", hu_h: "Tell me what you think.", lede: "What works, and what does not? That is what this pilot is for. I read every note myself.", a_note: "Write me a note", a_mine: "See what I sent", a_new: "Max answered your note",
    q_h: "Would you use this for your own invoices?", q_yes: "Yes", q_maybe: "Maybe", q_no: "No", q_ok: "Thank you. You can change it at any time.", q_why: "Tell me why", c_p: "Purser counts the steps your company takes here, to see whether the pilot works.", c_off: "Do not count us", c_on: "Count us again", c_no: "Your company is left out of the count.",
    en_b: "I have seen enough", en_h: "Seen enough?", en_p: "See what it cost, how long it took and what was stopped. Nothing ends: you can go on after it.", try_h: "What you can try", y_film: "The welcome", y_film_p: "Two screens, once more.", y_sandbox: "The Sandbox", y_sandbox_p: "Make invoices, also with a trap in them.", y_team: "Let a colleague try", y_team_p: "Invite someone with their own passkey.", y_look: "Set how it looks", y_look_p: "Light or dark, larger words, more contrast.",
    o_seen: "This link was opened before, on {when}. It is meant for one person: whoever makes the first passkey owns this company. Was that not you or a colleague? Tell me under Your pilot, before you go on.", l_done: "Done", 
  },
  nl: {
    h: "Jouw pilot", hu_h: "Vertel me wat je vindt.", lede: "Wat werkt, en wat niet? Daar is deze pilot voor. Ik lees elk bericht zelf.", a_note: "Schrijf me", a_mine: "Bekijk wat ik stuurde", a_new: "Max heeft geantwoord",
    q_h: "Zou je dit voor je eigen facturen gebruiken?", q_yes: "Ja", q_maybe: "Misschien", q_no: "Nee", q_ok: "Dank je wel. Je kunt het altijd nog aanpassen.", q_why: "Vertel me waarom", c_p: "Purser telt welke stappen je bedrijf hier zet, om te zien of de pilot werkt.", c_off: "Tel ons niet mee", c_on: "Tel ons weer mee", c_no: "Je bedrijf telt niet mee.",
    en_b: "Ik heb genoeg gezien", en_h: "Genoeg gezien?", en_p: "Zie wat het kostte, hoe lang het duurde en wat is tegengehouden. Er stopt niets: je kunt daarna gewoon verder.", try_h: "Wat je kunt proberen", y_film: "Het welkom", y_film_p: "Twee schermen, nog een keer.", y_sandbox: "De sandbox", y_sandbox_p: "Maak facturen, ook met een valstrik.", y_team: "Laat een collega meekijken", y_team_p: "Nodig iemand uit met een eigen passkey.", y_look: "Kies hoe het eruitziet", y_look_p: "Licht of donker, grotere tekst, meer contrast.",
    o_seen: "Deze link is eerder geopend, op {when}. Hij is voor één persoon: wie de eerste passkey maakt, is de baas van dit bedrijf. Was jij of een collega dat niet? Meld het bij Jouw pilot voordat je verdergaat.", l_done: "Klaar", 
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const HUB_JS = String.raw`
${/* --- The pilot's own place: a note, the one question and what there is to try (cloud/src/consolePilotHub.ts) -------------------- */""}
const HU_W=` + json(HUB_WORDS) + String.raw`;
const huw=(k,v)=>{let s=HU_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/* One line that leads somewhere: a page (to is an address) or something that happens here. */""}
function huRow(h,p,to){const a=el(typeof to==='string'?'a':'button','hu-r',[el('span','',[el('b','',h),el('span','',p)]),ic('arrow-right')]);if(typeof to==='string')a.href=to;else{a.type='button';a.onclick=()=>to()}return a}
${/* The one question of the pilot (./pilotKpis.ts would_use), on the paper: the last answer counts. */""}
function hubAsk(){const said=el('div','hu-said'),was=wlMarks().answer,bs=['yes','maybe','no'].map((k)=>{const b=el('button','hu-a',[huw('q_'+k),ic('check')]);b.type='button';b.id='hu-q-'+k;b.setAttribute('aria-pressed',String(was===k));b.onclick=async()=>{for(const x of bs)x.disabled=true;
    try{await api('/v1/feedback',{method:'POST',body:{kind:'answer',text:k}});try{localStorage.setItem(wlKey(),JSON.stringify(Object.assign(wlMarks(),{answer:k})))}catch(e){}for(const x of bs)x.setAttribute('aria-pressed',String(x===b));
      said.replaceChildren(el('span','',huw('q_ok')+' '),sgAside(huw('q_why'),()=>openFb('idea')))}
    catch(e){if(e instanceof Expired)return;said.replaceChildren(note(e.message,'bad'))}finally{for(const x of bs)x.disabled=false}};return b});
  said.setAttribute('role','status');return el('section','iv hu-q',[el('h2','',huw('q_h')),el('div','hu-qa',bs),said])}
${/* Being left out of the count (the terms, clause 9.5): one press, and back. The server's own notes say how it stands. */""}
function hubCount(){const cnt=el('p','hu-cnt'),ask=el('button','linkish','');let out=false;ask.type='button';ask.id='hu-count';const show=()=>{cnt.replaceChildren(huw(out?'c_no':'c_p')+' ',ask);ask.textContent=huw(out?'c_on':'c_off')};show();
  wlSoft('/v1/feedback').then((r)=>{const c=((r&&r.items)||[]).map((i)=>/^\[count[^\]]*\] (on|off)$/.exec(i.text)).find(Boolean);out=!!c&&c[1]==='off';show()},()=>{});
  ask.onclick=async()=>{ask.disabled=true;try{await api('/v1/feedback',{method:'POST',body:{kind:'count',text:out?'on':'off'}});out=!out;show()}catch(e){if(!(e instanceof Expired))cnt.append(note(e.message,'bad'))}finally{ask.disabled=false}};return cnt}
${/* "I have seen enough" (28 Dec 2026): the end report opens at once (./consoleReport.ts), on any day, and nothing stops. The server keeps
   it once for the owner of Purser (POST /v1/feedback, kind enough); a note that did not arrive holds nobody up. */""}
function seenEnough(){api('/v1/feedback',{method:'POST',body:{kind:'enough',text:'seen'}}).catch(()=>{});go('#/report')}
function hubEnough(){const b=btn(huw('en_b'),'');b.id='hu-enough';b.onclick=seenEnough;return el('section','hu-end',[el('div','',[el('h2','',huw('en_h')),el('p','',huw('en_p'))]),b])}
async function pilotHub(m){
  const H=await wlSoft('/v1/home'),owner=(m.scopes||[]).includes('admin'),st=sgStage('words low'),mine=sgAside(huw('a_mine'),()=>openFb('mine'),'hu-mine');if(naNew(H&&H.answered_at)){mine.textContent=huw('a_new');naMark(mine,huw('a_mine'))}
  st.show({top:poMax(),h:huw('hu_h'),kids:[el('p','',huw('lede'))],go:sgGo(huw('a_note'),()=>openFb('idea'),'hu-note'),quiet:mine,sheet:hubAsk(),id:'ask'});
  const tries=[huRow(wlw('d_own'),wlw('d_own_p'),'#/own'),huRow(wlw('d_trick'),wlw('d_trick_p'),'#/fool'),huRow(huw('y_sandbox'),huw('y_sandbox_p'),'#/sandbox'),huRow(huw('y_film'),huw('y_film_p'),playAgain),owner?huRow(huw('y_team'),huw('y_team_p'),'#/settings?at=people'):null,huRow(huw('y_look'),huw('y_look_p'),'#/settings?at=reading')];
  return [el('div','sg-page',[st.el,el('div','sg-b',[hubEnough(),el('h2','hu-h',huw('try_h')),el('div','hu-g',tries),hubCount()])])]}
`;

export const HUB_CSS = `
.hu-ic { flex: none; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 12px; background: var(--sunken); color: var(--accent); } .hu-ic svg { display: block; width: 22px; height: 22px; }
.hu-top { display: flex; align-items: center; gap: 18px; margin: 0 0 24px; } .hu-top > div:has(> h1) { min-width: 0; } .hu-top .lede { margin: 4px 0 0; } .cmark.hu-mark { width: 60px; height: 60px; } .sb-tools { margin-left: auto; display: flex; gap: 10px; } @media (max-width: 760px) { .hu-top { flex-wrap: wrap; } .hu-top > div:has(> h1) { flex: 1 1 60%; } .sb-tools { margin-left: 0; flex: 1 1 100%; } }
:root body.signed-in #view .sg-page h2:is(.hu-h, .hu-st) { margin: 0; font-size: 26px; line-height: 1.2; letter-spacing: -.025em; } :root body.signed-in #view .sg-page h2.hu-h:not(.hu-st) { margin: 14px 0 20px; } .hu-g { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 56px; }
.hu-r { display: flex; align-items: center; justify-content: space-between; gap: 18px; min-height: 88px; padding: 14px 0; border: 0; border-top: 1px solid var(--border); background: none; color: var(--text); font: inherit; font-size: 17px; line-height: 1.4; text-align: left; text-decoration: none; cursor: pointer; } .hu-r > span:first-child { display: grid; gap: 3px; min-width: 0; } .hu-r b { font-size: 20px; letter-spacing: -.02em; } .hu-r:hover b { text-decoration: underline; text-underline-offset: 4px; } .hu-r > .ic svg { display: block; width: 22px; height: 22px; transition: transform .2s; } .hu-r:hover > .ic svg { transform: translateX(4px); }
.signed-in #view .hu-cnt { margin: 30px 0 0; font-size: 16px; }
.hu-q { display: grid; gap: 26px; padding: 38px 38px 34px; rotate: -1.6deg; } :root body.signed-in #view .sg-page .hu-q > h2 { margin: 0; font-size: clamp(24px, 6.4cqi, 36px); line-height: 1.12; font-weight: 720 !important; letter-spacing: -.035em; text-wrap: balance; } .hu-qa { display: grid; gap: 10px; } button.hu-a { display: flex; align-items: center; justify-content: space-between; min-height: 64px; padding: 0 22px; border: 2px solid var(--track); border-radius: 14px; background: #fff; color: var(--text); font: 660 20px var(--face); cursor: pointer; } .hu-a:hover { border-color: var(--text); } .hu-a .ic { opacity: 0; } .hu-a svg { display: block; width: 24px; height: 24px; } .hu-a[aria-pressed=true] { border-color: var(--accent); background: var(--accent); color: #fff; } .hu-a[aria-pressed=true] .ic { opacity: 1; color: #fff; } .hu-said:empty { display: none; }
     #tg-stop .ic { color: var(--refused); }
.apptabs a[data-tab=pilot] { box-shadow: inset 0 0 0 1px var(--accent); }
.hu-end { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px 40px; margin: 0 0 40px; padding: 26px 0; border-bottom: 1px solid var(--border); } .hu-end > div { flex: 1 1 340px; display: grid; gap: 6px; } :root body.signed-in #view .hu-end h2 { margin: 0; font-size: 24px; letter-spacing: -.025em; } .signed-in #view .hu-end p { margin: 0; max-width: 62ch; font-size: 17px; line-height: 1.5; } :root:root body .hu-end .btn { min-height: 56px; padding: 0 24px; border: 2px solid var(--text); border-radius: 14px; background: none; color: var(--text); font-size: 19px; font-weight: 650; } .sm-board > .hu-end { margin: 24px 0 0; padding: 24px 0 0; border: 0; border-top: 1px solid var(--border); } .sg-qs { display: flex; flex-wrap: wrap; gap: 0 32px; } .sg-bar:has(.sg-qs) { grid-template-rows: auto auto; } @media (max-width: 720px) { .hu-end .btn { width: 100%; justify-content: center; } }
@media (max-width: 1200px) { .hu-g { grid-template-columns: repeat(2, minmax(0, 1fr)); } } @media (max-width: 860px) { .hu-g { grid-template-columns: minmax(0, 1fr); }  .hu-r { min-height: 76px; } .hu-q { padding: 24px 22px; gap: 18px; } button.hu-a { min-height: 54px; }   }
`;

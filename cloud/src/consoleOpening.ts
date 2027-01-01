// The welcome of a pilot (29 Dec 2026, Max after his own first run: "only a thank-you from me, and then what the pilot is and what
// you can do there, a small film with moving buttons; no made-up invoices to click through, it feels fake"). Two screens:
//
//   1  thank you, from the person who makes Purser. Nothing else.
//   2  what one can do here, in three beats that play by themselves: turn on Face ID, test an invoice, try to fool Purser. The
//      line in the list lights up with what is shown beside it. The button works from the first moment.
//
// Then the first page (./consoleWelcome.ts), where the same three stand to be done. The document is a practice invoice as the Sandbox really
// makes it, as a picture (scripts/opening-invoices.ts), and it says itself that it is test money: nothing is made, read or asked of
// the server here. Escape goes on. With reduced motion the last picture stands still.
//
//   openingView    screen 2. Where the portal is served in parts it is a file of its own, asked for when a key opens the company:
//                  the sign-in page never carries it. The first screen's words stand at once (pwPlay); if the file does not come,
//                  the page under it is the page.
//   pwOpening()    plays it over the whole page; resolves when it closes.
//
import { OPENING_INVOICES } from "./openingInvoices.gen.js";

export const OPENING_WORDS = {
  en: {
    go: ["What can I do here?", "Get started"],
    h1: ["Thank you", "for testing", "Purser."], p1: "I am a student and I build it on my own. You are one of the first to see it. Tell me honestly what you think.",
    h2: ["This is", "your pilot."], p2: "Purser reads your invoices, checks every number and gets the payment ready. You decide.", a: ["Turn on Face ID", "Test an invoice", "Try to fool Purser"], say: "Three things to do here: turn on Face ID, test an invoice, and try to fool Purser.",
    label: "Welcome to Purser", again: "Play the welcome again", 
    stopped: "Stopped", test: "An example: a made-up supplier, and test money.",
  },
  nl: {
    go: ["Wat kan ik hier?", "Aan de slag"],
    h1: ["Dank je wel", "voor het testen", "van Purser."], p1: "Ik ben student en bouw het in mijn eentje. Jij bent een van de eersten die het ziet. Zeg me eerlijk wat je ervan vindt.",
    h2: ["Dit is", "jouw pilot."], p2: "Purser leest je facturen, controleert elk nummer en zet de betaling klaar. Jij beslist.", a: ["Zet Face ID aan", "Test een factuur", "Probeer Purser te foppen"], say: "Drie dingen om hier te doen: zet Face ID aan, test een factuur en probeer Purser te foppen.",
    label: "Welkom bij Purser", again: "Speel het welkom nog eens", 
    stopped: "Tegengehouden", test: "Een voorbeeld: verzonnen leverancier, testgeld.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
/** What the first screen says: with the page itself, so it stands before the rest is in. */
const first = ({ label, again, go, h1, p1 }: { label: string; again: string; go: readonly string[]; h1: readonly string[]; p1: string }) => ({ label, again, go: go[0], h1, p1 });
const FIRST = { en: first(OPENING_WORDS.en), nl: first(OPENING_WORDS.nl) };

export const OPENING_JS = String.raw`
${/* --- The welcome (./consoleOpening.ts) ------------------------------------------------------------------------------------
   The first screen's words come with the page, the rest with the file of the welcome. */""}
const PO_S=` + json(FIRST) + String.raw`,poS=(k)=>PO_S[NL?'nl':'en'][k];
${/** A heading in its own lines: a break never falls inside "thank you". */""}
const poH=(l)=>el('h1','',l.flatMap((x,n)=>[n?' ':'',el('span','ln',x)]));
let PO=null,PO_OFF=false;
${/** Plays the welcome. One at a time. */""}
function pwOpening(){return PO||(PO=pwPlay().finally(()=>{PO=null}))}
${/** From Help, once more. Where there is no welcome, the first steps. */""}
function playAgain(){if(!ME)return;if(PO_OFF)return go('#/welcome');pwOpening().then(()=>{if(PO_OFF)go('#/welcome')})}
${/** The welcome itself (openingView): where the portal is served in parts, a file of its own, and then this brings it (docs/portal-parts.md). */ ""}
const pwFilm=(name)=>typeof partsOf==='function'?partsOf(name).then(()=>PART_VIEW[name]):Promise.resolve(name==='openingView'?openingView:null);
${/** The first screen: thank you, and the one button. Pressed before the rest is in, it waits for it; when that does not come, the page under it is the page. */""}
async function pwPlay(){
  const calm=WL_CALM(),said=el('div','po-said',[poMax(),poH(poS('h1')),el('p','',poS('p1'))]),next=el('button','po-go',[el('span','',poS('go')),ic('arrow-right')]),dots=el('div','po-dots',[el('i','on'),el('i')]),mark=document.querySelector('.abrand .mk'),brand=el('div','po-brand',[mark?mark.cloneNode(true):null,el('b','','Purser')]),txt=el('div','po-txt',[brand,said,el('div','po-bar',[next,dots])]),win=el('div','po-win'),d=el('dialog','po',[win,txt]);
dots.setAttribute('aria-hidden','true');win.setAttribute('aria-hidden','true');d.id='opening';d.dataset.s=1;d.setAttribute('aria-label',poS('label'));said.id='po-said';d.setAttribute('aria-describedby','po-said');next.type='button';next.id='po-next';if(calm)d.classList.add('calm');
  let over=()=>{};const closed=new Promise((ok)=>{over=ok}),fm={d,win,said,next,dots,calm,closed,shut:false,early:false,end(){}};
  const close=fm.close=()=>{if(fm.shut)return;fm.shut=true;removeEventListener('hashchange',away);fm.end();const gone=()=>{d.close();d.remove();over()};if(calm)gone();else{d.classList.add('out');setTimeout(gone,160)}};
  const away=()=>{if(!/^#\/(?:welcome|start|sign-in)?(?:$|\?)/.test(location.hash))close()};addEventListener('hashchange',away);
  next.onclick=()=>{fm.early=true;next.classList.add('wait')};d.oncancel=(e)=>{e.preventDefault();close()};
  document.body.append(d);d.showModal();next.focus({preventScroll:true});wlMark('opened');
  const film=pwFilm('openingView');film.catch(()=>{});
  try{const play=await Promise.race([film,closed,new Promise((ok,no)=>setTimeout(()=>no(new Error('late')),12000))]);if(play&&!fm.shut)await play(fm)}catch(e){PO_OFF=true;close()}
  await closed}

${/** Screen 2: what one can do here, as a small film. Its name ends in View and route() names it: so it comes in a file of its own, never with the sign-in. */ ""}
async function openingView(fm){
  const PO_W=fid(` + json(OPENING_WORDS) + String.raw`[NL?'nl':'en']),{d,win,said,next,dots,calm,close,closed}=fm,PO_I=` + json(OPENING_INVOICES) + String.raw`[NL?'nl':'en'],DW=1000,DH=Math.round(DW*PO_I.ratio);
  ${/* The document, the ring round its account and the stamp: both stand where the account is on this very page. */""}
  const paper=()=>{const i=el('img',''),r=el('i','po-ro'),[x0,y0,x1,y1]=PO_I.account,pc=(v)=>(v*100).toFixed(2)+'%',doc=el('article','po-doc',[i,r,el('div','po-stop',PO_W.stopped)]);i.src=PO_I.src;i.alt='';i.width=DW;i.height=DH;doc.style.height=cam.style.height=DH+'px';
    r.style.left=pc(x0-.03);r.style.width=pc(x1-x0+.06);r.style.top=pc(y0-.008);r.style.height=pc(y1-y0+.0145);doc.lastChild.style.top=pc(y1+.035);return doc};
  const cam=el('div','po-cam'),sr=el('p','po-sr'),key=el('div','po-key',[el('i'),el('i'),el('span','',ic('scan-face')),el('b','',ic('check'))]);sr.setAttribute('role','status');win.append(cam,key);d.append(sr);
  let doc=null,at=null,timers=[],last=0,on=false;
  const later=(ms,f)=>{timers.push(setTimeout(()=>{if(!fm.shut)f()},ms))};
  ${/* The view: where on the paper (in its own measure), and how large. No place: the whole sheet stands in the window. */""}
  const look=(to,how)=>{at=to||null;const w=win.clientWidth,h=win.clientHeight,rest=Math.min(h*.88/DH,w*.82/DW),s=to?Math.min(w/to.w,2.6):rest,x=to?w/2-to.x*s:(w-DW*s)/2,y=to?h*(to.up||.44)-to.y*s:(h-DH*s)/2;cam.style.transition=how===0||calm?'none':'transform '+(how||1.05)+'s cubic-bezier(.62,.02,.2,1)';cam.style.transform='translate('+x.toFixed(1)+'px,'+y.toFixed(1)+'px) scale('+s.toFixed(4)+') rotate('+(to?-1.2:-1.6)+'deg)'};
  const onSize=()=>look(at&&spot(),0),spot=()=>({x:DW*.4,y:DH*(PO_I.account[1]+.03),w:DW*.74,up:.46});
  addEventListener('resize',onSize);fm.end=()=>{timers.forEach(clearTimeout);removeEventListener('resize',onSize)};
  const fresh=()=>{doc=paper();cam.replaceChildren(doc);look(null,0)};
  const list=el('ol','po-list',['scan-face','file-text','triangle-alert'].map((g,j)=>el('li','',[ic(g),el('span','',PO_W.a[j])])));list.lastChild.classList.add('l3');
  ${/* The three beats, about eleven seconds, and round again while nobody presses: the line lights up, and beside it one sees it happen. */""}
  const beat=(j)=>{[...list.children].forEach((x,k)=>x.classList.toggle('on',k===j));d.dataset.b=j+1};
  const play=()=>{timers.forEach(clearTimeout);timers=[];fresh();beat(0);
    later(2700,()=>{beat(1);doc.classList.add('in')});later(3500,()=>doc.classList.add('scan'));
    later(6600,()=>{beat(2);look(spot(),.9)});later(7500,()=>doc.classList.add('k3'));later(8700,()=>doc.classList.add('k4'));later(10900,()=>look(null,.9));later(13200,play)};
  const show=()=>{on=true;d.dataset.s=2;[...dots.children].forEach((x)=>x.classList.add('on'));next.firstChild.textContent=PO_W.go[1];said.replaceChildren(poH(PO_W.h2),el('p','',PO_W.p2),list);sr.textContent=PO_W.say+' '+PO_W.test;
    win.classList.add('in');if(calm){fresh();doc.classList.add('k3','k4');[...list.children].forEach((x)=>x.classList.add('on'));d.dataset.b=3;return}
    said.classList.remove('up');void said.offsetWidth;said.classList.add('up');play()};
  ${/* Two presses in one go are one. */""}
  const onward=()=>{const now=Date.now();if(now-last<350)return;last=now;if(!on)show();else{location.hash='#/welcome';close()}};
  win.classList.add('in');next.onclick=onward;next.classList.remove('wait');if(fm.early)onward();
  await closed}
`;

export const OPENING_CSS = `
${/* --- The welcome of a pilot (./consoleOpening.ts): words on one side, the window with the invoice on the other ----------------- */""}
dialog#opening { --po-bg: var(--bg); --po-ink: var(--text); --po-soft: var(--muted); --po-btn: var(--text); --po-on: var(--bg); --po-red: #c42f08; --po-ok: #007f78; --po-on-mark: #ffffff;
  position: fixed; inset: 0; width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; overflow: hidden; border: 0 !important; border-radius: 0 !important; background: var(--po-bg) !important; color: var(--po-ink) !important; font-family: var(--face); display: grid; grid-template-columns: minmax(0, 46fr) minmax(0, 54fr); animation: po-in .35s both; }
dialog#opening::backdrop { background: var(--po-bg, #07121d); } dialog#opening.out { opacity: 0; transition: opacity .16s; } @keyframes po-in { from { opacity: 0; } to { opacity: 1; } } @keyframes po-up { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: none; } }
.po-win { grid-column: 2; grid-row: 1; position: relative; overflow: hidden; }
.po-txt { grid-column: 1; grid-row: 1; position: relative; min-width: 0; padding: 0 0 0 clamp(28px, 5vw, 104px); display: grid; grid-template-rows: auto minmax(0, 1fr) auto; } .po-brand { display: flex; align-items: center; gap: 12px; padding: clamp(24px, 4.4vh, 48px) 0 0; font-size: 24px; letter-spacing: -.02em; } .po-brand b { font-weight: 700; } .po-brand .mk { display: block; width: 34px; height: 34px; color: inherit; } .po-brand svg { display: block; width: 100%; height: 100%; }
.po-said { align-self: start; min-width: 0; padding: clamp(24px, 9vh, 104px) 0 12px; } .po-said.up > * { animation: po-up .6s cubic-bezier(.2, .7, .2, 1) both; } .po-said.up > :nth-child(2) { animation-delay: .08s; } .po-said.up > :nth-child(3) { animation-delay: .16s; }
:root .po .po-said h1 { margin: 0; font-size: clamp(36px, min(4.5vw, 9.2vh), 94px); line-height: 1.02; font-weight: 730; font-stretch: 112%; letter-spacing: -.045em; color: inherit; } .po-said .ln { display: block; white-space: nowrap; } .po[data-s="1"] .po-said h1, .po:not([data-s]) .po-said h1 { font-size: clamp(42px, min(5.5vw, 10.6vh), 112px) !important; }
.po-said .po-face { background: var(--line) !important; } .po-said > .po-max { margin: 0 0 28px; animation: po-in .5s both; } :root .po .po-said > p { margin: 26px 0 0; max-width: 35ch; font-size: clamp(18px, min(1.4vw, 2.7vh), 27px); line-height: 1.5; color: var(--po-soft); text-wrap: pretty; }
.po-list { list-style: none; margin: clamp(22px, 5vh, 46px) 0 0; padding: 0; display: grid; gap: 14px; } .po-list li { position: relative; display: flex; align-items: center; gap: 16px; font-size: clamp(20px, 1.8vw, 32px); font-weight: 660; letter-spacing: -.025em; color: var(--po-soft); transition: color .3s; } .po-list .ic { flex: none; width: 52px; height: 52px; box-sizing: border-box; padding: 12px; border-radius: 15px; background: color-mix(in srgb, var(--po-ink) 9%, transparent); color: var(--po-ink); transition: background-color .3s, color .3s; } .po-list .ic svg { display: block; width: 100%; height: 100%; } .po-list li.on { color: var(--po-ink); } .po-list li.on .ic { background: var(--po-ok); color: var(--po-on-mark); } .po-list .l3.on .ic { background: var(--po-red); }
.po-bar { display: flex; align-items: center; gap: 28px; padding: 18px 0 max(clamp(26px, 6vh, 72px), env(safe-area-inset-bottom)); }
:root .po .po-go { box-sizing: border-box; cursor: pointer; display: inline-flex; align-items: center; justify-content: space-between; gap: 18px; min-width: 310px; min-height: 70px; margin: 0; padding: 0 26px 0 30px; border: 0; border-radius: 16px; background: var(--po-btn); color: var(--po-on); font: 670 22px/1 var(--face); white-space: nowrap; letter-spacing: -.015em; box-shadow: 0 18px 36px -18px rgba(5, 25, 35, .6); transition: transform .16s; } :root .po .po-go:hover { transform: translateY(-2px); } :root .po .po-go:active { transform: scale(.985); } .po .po-go svg { display: block; width: 24px; height: 24px; transition: transform .2s; } .po .po-go:hover svg { transform: translateX(4px); } :root .po .po-go.wait { opacity: .6; }
.po-dots { display: flex; gap: 8px; } .po-dots i { width: 30px; height: 4px; border-radius: 2px; background: color-mix(in srgb, var(--po-ink) 24%, transparent); transition: background-color .3s; } .po-dots i.on { background: var(--po-ink); }
.po :focus-visible { outline: 3px solid var(--po-ok) !important; outline-offset: 4px; } dialog#opening:focus-visible { outline: none !important; }
${/* The document in its own measure, white in the dark too: paper is. */""}
.po-cam { position: absolute; left: 0; top: 0; width: 1000px; transform-origin: 0 0; will-change: transform; } .po-doc { position: absolute; inset: 0 0 auto; overflow: hidden; background: #fff; color: #0b1c2c; box-shadow: 0 0 0 2px rgba(11, 28, 44, .14), 0 44px 80px -40px rgba(11, 28, 44, .4); } .po-doc > img { display: block; width: 100%; height: 100%; }
.po-doc { opacity: 0; } .po-doc.in, .calm .po-doc { opacity: 1; animation: po-fall .8s cubic-bezier(.16, .84, .3, 1) both; } @keyframes po-fall { from { opacity: 0; transform: translateY(520px) rotate(6deg); } to { opacity: 1; transform: none; } } .po-doc.scan::after { content: ""; position: absolute; left: 0; right: 0; top: 0; height: 8px; background: #007f78; animation: po-scan 1.3s cubic-bezier(.4, 0, .6, 1) both; } @keyframes po-scan { 0% { transform: translateY(0); opacity: 1; } 92% { opacity: 1; } 100% { transform: translateY(1400px); opacity: 0; } }
.po-ro { position: absolute; border: 6px solid #d3330a; border-radius: 50%; transform: rotate(-1.5deg); clip-path: inset(-20% 120% -20% -20%); } .k3 .po-ro { clip-path: inset(-20%); transition: clip-path .55s cubic-bezier(.5, 0, .2, 1); }
.po-stop { position: absolute; left: 9%; padding: 10px 28px 15px; border: 8px solid currentColor; border-radius: 18px; font-size: 68px; line-height: 1; font-weight: 790; letter-spacing: -.045em; color: #cf3209; background: #fff; opacity: 0; transform: rotate(-6deg) scale(1.7); } .k4 .po-stop { opacity: 1; transform: rotate(-6deg); transition: transform .25s cubic-bezier(.5, 0, .7, 1), opacity .12s; }
${/* Face ID, the first beat: rings that go out from one round sign, then the tick. */""}
.po-key { position: absolute; left: 50%; top: 50%; width: min(38vh, 54%); aspect-ratio: 1; translate: -50% -50%; opacity: 0; transition: opacity .35s; } .po[data-b="1"] .po-key { opacity: 1; } .po-key > * { position: absolute; inset: 0; border-radius: 50%; } .po-key > i { border: 4px solid var(--po-ok); opacity: 0; } .po[data-b="1"] .po-key > i { animation: po-out 1.5s cubic-bezier(.2, .6, .3, 1) infinite; } .po[data-b="1"] .po-key > i + i { animation-delay: .75s; } @keyframes po-out { from { opacity: .8; transform: scale(.7); } to { opacity: 0; transform: scale(1.25); } }
.po-key > :is(span, b) { inset: 15%; display: grid; place-items: center; background: var(--po-ok); color: var(--po-on-mark); } .po-key .ic svg { display: block; width: min(15vh, 90px); height: min(15vh, 90px); stroke-width: 1.7; } .po-key > b { opacity: 0; } .po[data-b="1"] .po-key > b { animation: po-yes .5s 1.55s cubic-bezier(.3, 1.6, .5, 1) both; } @keyframes po-yes { from { opacity: 0; transform: scale(.6); } to { opacity: 1; transform: none; } }
.po-sr { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) dialog#opening { --po-red: #ff7a52; --po-ok: #2cb8a6; --po-on-mark: #07121d; } }
:root[data-theme="dark"] dialog#opening { --po-red: #ff7a52; --po-ok: #2cb8a6; --po-on-mark: #07121d; }
${/* The first screen is a thank-you and nothing beside it. The button of the last one asks for attention, quietly. */""}
.po[data-s="1"] .po-win { visibility: hidden; } .po[data-s="1"] .po-txt { grid-column: 1 / -1; } .po[data-s="1"] .po-said { align-self: center; padding: 0; } .po[data-s="1"] .po-max .po-face { width: 104px; height: 104px; } .po[data-s="2"] .po-go { animation: po-nod 2.8s 2.2s ease-in-out infinite; } @keyframes po-nod { 0%, 24%, 100% { scale: 1; } 9% { scale: 1.035; } 17% { scale: .995; } }
${/* A phone held upright: the window above, the words under it; the first screen has the whole of it. */""}
@media (max-aspect-ratio: 1/1) { dialog#opening { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 41fr) minmax(0, 59fr); } .po-win { grid-column: 1; } .po-win { border-bottom: 1px solid var(--line); } .po-txt { grid-row: 2; padding: 0 24px; grid-template-rows: minmax(0, 1fr) auto; background: var(--po-bg); } .po-brand { display: none; } .po[data-s="1"] .po-txt { grid-row: 1 / -1; } .po-said { padding: 14px 0 8px; } :root .po .po-said h1, .po[data-s] .po-said h1, .po:not([data-s]) .po-said h1 { font-size: clamp(29px, min(9.3vw, 5.4vh), 76px) !important; } :root .po .po-said > p { margin-top: 14px; font-size: clamp(17px, 4.5vw, 24px); line-height: 1.42; max-width: 40ch; } .po-said > .po-max { margin-bottom: 14px; } .po-said > .po-max .po-face { width: 56px; height: 56px; } .po-list { margin-top: 20px; gap: 10px; } .po-list li { gap: 14px; font-size: clamp(19px, 5.1vw, 27px); } .po-list .ic { width: 44px; height: 44px; padding: 10px; border-radius: 13px; } .po-bar { gap: 18px; padding: 8px 0 max(20px, env(safe-area-inset-bottom)); } :root .po .po-go { flex: 1; min-width: 0; min-height: 60px; font-size: 20px; } .po-dots i { width: 18px; } }
@media (max-aspect-ratio: 1/1) and (max-height: 740px) { dialog#opening { grid-template-rows: minmax(0, 33fr) minmax(0, 67fr); } :root .po .po-said h1, .po[data-s] .po-said h1, .po:not([data-s]) .po-said h1 { font-size: clamp(27px, min(8.6vw, 5.1vh), 40px) !important; } :root .po .po-said > p { margin-top: 10px; font-size: 16px; line-height: 1.38; } .po-said > .po-max { margin-bottom: 10px; } .po-said > .po-max .po-face { width: 44px; height: 44px; } .po-list { margin-top: 12px; gap: 7px; } .po-list li { font-size: 18px; } .po-list .ic { width: 36px; height: 36px; padding: 8px; } :root .po .po-go { min-height: 54px; } .po-bar { padding: 6px 0 14px; } }
@media (max-height: 560px) and (min-aspect-ratio: 1/1) { .po-txt { padding-left: 24px; grid-template-rows: minmax(0, 1fr) auto; } .po-brand, .po-said > .po-max { display: none; } .po-said { padding: 14px 0 4px; } :root .po .po-said h1, .po[data-s] .po-said h1, .po:not([data-s]) .po-said h1 { font-size: 27px !important; } :root .po .po-said > p { margin-top: 8px; font-size: 16px; line-height: 1.36; max-width: 44ch; } .po-list { margin-top: 10px; gap: 6px; } .po-list li { font-size: 17px; } .po-list .ic { width: 30px; height: 30px; padding: 6px; } .po-bar { padding: 6px 0 12px; } :root .po .po-go { min-height: 48px; min-width: 220px; font-size: 18px; } }
.po.calm *, .po.calm { animation: none !important; transition: none !important; }
`;

// The welcome of a pilot (28 Dec 2026, Max about the films before it: "ten invoices is irritating, it takes long, the colours are
// wrong, that card just stands there; one sleek button to the next thing; a big thank-you for testing"). No film to wait for:
// three screens, one button that stays in its place, and one invoice, large and white, that is looked at from close by.
//
//   1  thank you, from the person who makes Purser          the invoice comes down in front of the ribbon
//   2  Purser checks every number                           the view goes to the supplier, the total and the account; the last is wrong
//   3  you decide                                           a right one, checked, signed by you and paid
//
// A press goes on at once, whatever still moves. Escape goes to the first steps. It is an example (./consoleExamples.ts), and the
// last screen says so: nothing is made, read or asked of the server here.
//
//   openingView    screens 2 and 3 and the invoice. Where the portal is served in parts it is a file of its own, asked for when a
//                  key opens the company: the sign-in page never carries it. The first screen's words stand at once (pwPlay); if
//                  the file does not come, the Welcome page goes on without it.
//   pwOpening()    plays it over the whole page; resolves when it closes.
//
// The paper is the page's own elements at its largest size, made smaller to stand and larger to be read: sharp at both.

export const OPENING_WORDS = {
  en: {
    label: "Welcome to Purser", go: ["Show me", "Next", "Start"],
    h1: "Thank you for testing Purser.", p1: "You are one of the first. I build it on my own, so your honest opinion helps me more than anything.",
    h2: "This invoice looks fine.", h2b: "But one number is wrong.", a: ["Supplier", "Amount", "Account number"], c: ["The supplier is known", "The amount adds up", "The account is not theirs"], p2: "Purser checks every number before a payment. So it stops this one and shows you why.",
    h3: "You decide.", p3: "Small amounts that pass every check, Purser can pay on its own. Anything larger waits for you.", v: "I want paying bills to be safe and easy. For every company.", fine: "This was an example. Nothing is made or paid until you ask for it, and it is all test money.",
    inv: "Invoice", to: "To", you: "Your company", no: "Number", date: "Date", due: "Due", item: ["Data service, one month", "Fabric, 40 metres"], net: "Subtotal", vat: "VAT 21%", total: "Total", acc: "Pay to account", end: "ending", known: "Their own account ends in", stopped: "Stopped", signed: "Signed by you", paid: "Paid", test: "Example",
  },
  nl: {
    label: "Welkom bij Purser", go: ["Laat zien", "Verder", "Start"],
    h1: "Dank je wel voor het testen van Purser.", p1: "Je bent een van de eersten. Ik bouw het in mijn eentje, dus je eerlijke mening helpt me meer dan wat ook.",
    h2: "Deze factuur lijkt in orde.", h2b: "Maar er klopt één nummer niet.", a: ["Leverancier", "Bedrag", "Rekeningnummer"], c: ["De leverancier is bekend", "Het bedrag klopt", "De rekening is niet van hen"], p2: "Purser controleert elk nummer voor een betaling. Dus houdt het deze tegen en laat zien waarom.",
    h3: "Jij beslist.", p3: "Kleine bedragen waar alles van klopt, kan Purser zelf betalen. Alles daarboven wacht op jou.", v: "Ik wil dat facturen betalen veilig en makkelijk is. Voor elk bedrijf.", fine: "Dit was een voorbeeld. Er wordt niets gemaakt of betaald tot jij erom vraagt, en alles is testgeld.",
    inv: "Factuur", to: "Aan", you: "Jouw bedrijf", no: "Nummer", date: "Datum", due: "Vervalt", item: ["Datadienst, een maand", "Stof, 40 meter"], net: "Subtotaal", vat: "Btw 21%", total: "Totaal", acc: "Betalen op rekening", end: "eindigt op", known: "Hun eigen rekening eindigt op", stopped: "Tegengehouden", signed: "Getekend door jou", paid: "Betaald", test: "Voorbeeld",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
/** What the first screen says: with the page itself, so it stands before the rest is in. */
const first = ({ label, go, h1, p1 }: { label: string; go: readonly string[]; h1: string; p1: string }) => ({ label, go: go[0], h1, p1 });
const FIRST = { en: first(OPENING_WORDS.en), nl: first(OPENING_WORDS.nl) };

export const OPENING_JS = String.raw`
${/* --- The welcome (./consoleOpening.ts) ------------------------------------------------------------------------------------
   The first screen's words come with the page, the rest with the file of the welcome. */""}
const PO_S=` + json(FIRST) + String.raw`,poS=(k)=>PO_S[NL?'nl':'en'][k];
let PO=null,PO_OFF=false;
${/** Plays the welcome. One at a time. */""}
function pwOpening(){return PO||(PO=pwPlay().finally(()=>{PO=null}))}
${/** From Help, once more. Where there is no welcome, the first steps. */""}
function playAgain(){if(!ME)return;if(PO_OFF)return go('#/welcome');pwOpening().then(()=>{if(PO_OFF)go('#/welcome')})}
${/** The welcome itself (openingView): where the portal is served in parts, a file of its own, and then this brings it (docs/portal-parts.md). */ ""}
const pwFilm=(name)=>typeof partsOf==='function'?partsOf(name).then(()=>PART_VIEW[name]):Promise.resolve(openingView);
${/** The first screen: thank you, and the one button. Pressed before the rest is in, it waits for it; when that does not come, the page under it is the page. */""}
async function pwPlay(){
  const calm=WL_CALM(),said=el('div','po-said',[el('h1','',poS('h1')),el('p','',poS('p1'))]),next=el('button','po-go',[el('span','',poS('go')),ic('arrow-right')]),dots=el('div','po-dots',[el('i','on'),el('i'),el('i')]),txt=el('div','po-txt',[said,el('div','po-bar',[next,dots])]),win=el('div','po-win'),d=el('dialog','po',[win,txt]);
  said.setAttribute('aria-live','polite');dots.setAttribute('aria-hidden','true');win.setAttribute('aria-hidden','true');d.id='opening';d.setAttribute('aria-label',poS('label'));next.type='button';next.id='po-next';if(calm)d.classList.add('calm');
  let over=()=>{};const closed=new Promise((ok)=>{over=ok}),fm={d,win,said,next,dots,calm,closed,shut:false,early:false,end(){}};
  const close=fm.close=()=>{if(fm.shut)return;fm.shut=true;removeEventListener('hashchange',away);fm.end();const gone=()=>{d.close();d.remove();over()};if(calm)gone();else{d.classList.add('out');setTimeout(gone,160)}};
  const away=()=>{if(!/^#\/(?:welcome|tour|start|sign-in)?(?:$|\?)/.test(location.hash))close()};addEventListener('hashchange',away);
  next.onclick=()=>{fm.early=true;next.classList.add('wait')};d.oncancel=(e)=>{e.preventDefault();close()};
  document.body.append(d);d.showModal();next.focus({preventScroll:true});wlMark('opened');
  const film=pwFilm('openingView');film.catch(()=>{});
  try{const play=await Promise.race([film,closed,new Promise((ok,no)=>setTimeout(()=>no(new Error('late')),12000))]);if(play&&!fm.shut)await play(fm)}catch(e){PO_OFF=true;close()}
  await closed}

${/** Screens 2 and 3, and the invoice. Its name ends in View and route() names it: so it comes in a file of its own, never with the sign-in. */ ""}
async function openingView(fm){
  const PO_W=` + json(OPENING_WORDS) + String.raw`[NL?'nl':'en'],{d,win,said,next,dots,calm,close,closed}=fm,DW=1240,DH=1500;
  const day=(v)=>new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',year:'numeric'}).format(new Date(v+'T12:00:00')),poBank=(i)=>{const s=(i.findings||[]).flatMap((f)=>f.signals||[]).find((x)=>x.code==='bank_details_changed'),e=(v)=>String(v||'').slice(-4);return s?{asks:e(s.asked),file:e(s.on_file)}:null};
  const all=pxItems(),bad=all.find(poBank),good=all.find((i)=>i.status==='ready'&&toCents(i.total)>50000),B=poBank(bad),cents=(n)=>maI({...good,total:(n/100).toFixed(2)});
  ${/** One invoice on paper, white in the dark as well: paper is. k: 0 the wrong one, 1 the right one. */""}
  const paper=(i,k)=>{const t=toCents(i.total),net=Math.round(t/1.21),row=(a,b,c)=>el('div','r'+(c?' '+c:''),[el('span','',a),el('b','',b)]),mark=(n)=>el('i','po-tick t'+n,ic('check'));
    return el('article','po-doc d'+k,[el('header','',[el('span','po-logo'),el('div','po-ven',[el('strong','',i.vendor),mark(1)]),el('em','',PO_W.inv)]),
      el('div','po-meta',[row(PO_W.to,PO_W.you),row(PO_W.no,i.invoice_no),row(PO_W.date,day(i.issue_date)),row(PO_W.due,day(i.due_date))]),
      el('div','po-sum',[row(PO_W.item[k],cents(net)),row(PO_W.net,cents(net)),row(PO_W.vat,cents(t-net))]),
      el('div','po-tot',[el('span','',PO_W.total),el('div','',[el('b','',maI(i)),mark(2)])]),
      el('div','po-acc',[el('span','',PO_W.acc),el('div','',[el('b','',[PO_W.end+' ',el('u','',i.account_ending)]),mark(3)]),k?null:el('p','',[PO_W.known+' ',el('b','',B.file)])]),
      k?el('footer','',[el('div','po-sig',[el('i'),el('span','',PO_W.signed)]),el('div','po-paid',[ic('circle-check'),PO_W.paid])]):el('footer','',el('div','po-stop',PO_W.stopped)),el('small','',PO_W.test)])};
  const cam=el('div','po-cam'),cv=el('canvas','po-air');win.append(cv,cam);
  let doc=null,at=null,n=0,timers=[],raf=0,mx=0,my=0,tx=0,ty=0,red=0;
  const later=(ms,f)=>{if(calm)f();else timers.push(setTimeout(()=>{if(!fm.shut)f()},ms))};
  ${/* The view: where on the paper (in its own measure), and how large. No place: the whole sheet stands in the window. */""}
  const look=(to,how)=>{at=to||null;const w=win.clientWidth,h=win.clientHeight,rest=Math.min(h*.86/DH,w*.80/DW),s=to?Math.min(w/to.w,1.7):rest,x=to?w/2-to.x*s:(w-DW*s)/2,y=to?h*(to.up||.44)-to.y*s:(h-DH*s)/2;cam.style.transition=how===0||calm?'none':'transform '+(how||1.05)+'s cubic-bezier(.62,.02,.2,1)';cam.style.transform='translate('+x.toFixed(1)+'px,'+y.toFixed(1)+'px) scale('+s.toFixed(4)+') rotate('+(to?0:-1.6)+'deg)'};
  const onSize=()=>look(at,0),spot=(sel,wide,up)=>{const e=doc.querySelector(sel);let x=0,y=0;for(let q=e;q&&q!==doc;q=q.offsetParent){x+=q.offsetLeft;y+=q.offsetTop}return {x:x-wide*.07+wide/2,y:y+e.offsetHeight/2,w:wide,up}};
  addEventListener('resize',onSize);fm.end=()=>{timers.forEach(clearTimeout);cancelAnimationFrame(raf);removeEventListener('resize',onSize)};
  const put=(i,k)=>{const old=doc;doc=paper(i,k);doc.classList.add('in');cam.append(doc);if(old){if(calm)old.remove();else{old.classList.add('away');setTimeout(()=>old.remove(),700)}}};
  const say=(kids)=>{said.replaceChildren(...kids);if(calm)return;said.classList.remove('up');void said.offsetWidth;said.classList.add('up')};
  const show=(k)=>{timers.forEach(clearTimeout);timers=[];n=k;[...dots.children].forEach((x,j)=>x.classList.toggle('on',j<=k));next.firstChild.textContent=PO_W.go[k];d.dataset.s=k+1;d.classList.remove('bad');
    if(k===1){if(!doc||doc.classList.contains('d1'))put(bad,0);
      const list=el('ul','po-list',['check','check','x'].map((g,j)=>el('li','l'+(j+1),[ic(g),el('span','',PO_W.a[j])]))),h=el('h1','',PO_W.h2),p=el('p','po-late',PO_W.p2);say([h,list,p]);
      const tick=(j)=>{doc.classList.add('k'+j);const l=list.children[j-1];l.classList.add('on');l.lastChild.textContent=PO_W.c[j-1]};
      later(250,()=>look(spot('header',860,.40)));later(1250,()=>tick(1));later(1750,()=>look(spot('.po-tot',780,.46)));later(2700,()=>tick(2));later(3200,()=>look(spot('.po-acc',760,.46)));
      later(4200,()=>{tick(3);d.classList.add('bad');h.textContent=PO_W.h2b;if(!calm){h.classList.remove('swap');void h.offsetWidth;h.classList.add('swap')}});later(5000,()=>p.classList.add('on'));later(7600,()=>{look(null,1.3);doc.classList.add('k4')})}
    if(k===2){put(good,1);look(null,1);
      const q=el('div','po-why',[poMax(),el('p','',PO_W.v)]);say([el('h1','',PO_W.h3),el('p','',PO_W.p3),q,el('p','po-fine',PO_W.fine)]);
      for(const j of [1,2,3])later(650+j*260,()=>doc.classList.add('k'+j));later(1900,()=>doc.classList.add('k5'));later(3100,()=>doc.classList.add('k6'))}};
  const onward=()=>{if(n<2)show(n+1);else{location.hash='#/welcome';close()}};
  ${/* The ribbon behind the paper: Purser's lines in its four colours, moving slowly; near the wrong number they go flat. */""}
  const x=cv.getContext('2d'),paint=(t)=>{const w=win.clientWidth,h=win.clientHeight,r=Math.min(devicePixelRatio||1,2);if(cv.width!==Math.round(w*r)||cv.height!==Math.round(h*r)){cv.width=Math.round(w*r);cv.height=Math.round(h*r)}x.setTransform(r,0,0,r,0,0);x.clearRect(0,0,w,h);const g=x.createLinearGradient(0,0,w,0);[['#5b78ff',0],['#a06bff',.35],['#ff6fb0',.68],['#2cc9b0',1]].forEach(([c,p])=>g.addColorStop(p,c));x.strokeStyle=g;x.lineWidth=1.4;const A=h*.17*(1-.8*red);
    for(let k=0;k<18;k++){const f=k/17;x.globalAlpha=.30+.5*Math.sin(Math.PI*f);x.beginPath();for(let i=0;i<=72;i++){const u=i/72,e=Math.sin(Math.PI*Math.min(1,u*1.05))**.8,v=Math.sin(u*4.4+t*.32+f*1.5)*A*e+Math.sin(u*9.2-t*.23+f*2.6)*A*.42*e+(f-.5)*h*.16*(.35+.65*Math.sin(u*3.1+t*.17));i?x.lineTo(u*w,h*.5+v):x.moveTo(0,h*.5+v)}x.stroke()}x.globalAlpha=1};
  const step=(now)=>{if(fm.shut)return;red+=((d.classList.contains('bad')?1:0)-red)*.05;tx+=(mx-tx)*.06;ty+=(my-ty)*.06;cam.style.translate=(at?0:tx*-10).toFixed(1)+'px '+(at?0:ty*-8).toFixed(1)+'px';paint(now/1000);raf=requestAnimationFrame(step)};
  d.onpointermove=(e)=>{if(e.pointerType!=='touch'){mx=e.clientX/innerWidth*2-1;my=e.clientY/innerHeight*2-1}};
  said.prepend(poMax());put(bad,0);look(null,0);if(calm){paint(2);addEventListener('resize',()=>{if(!fm.shut)paint(2)})}else raf=requestAnimationFrame(step);win.classList.add('in');d.dataset.s=1;
  next.onclick=onward;next.classList.remove('wait');if(fm.early)onward();
  await closed}
`;

export const OPENING_CSS = `
${/* --- The welcome of a pilot (./consoleOpening.ts): words on one side, the window with the invoice on the other ----------------- */""}
dialog#opening { --po-bg: #f3f6f7; --po-ink: #0b1c2c; --po-soft: #40566a; --po-win: radial-gradient(120% 90% at 15% 10%, #dfe6ff 0%, transparent 60%), radial-gradient(110% 90% at 90% 20%, #fbe2f0 0%, transparent 60%), radial-gradient(120% 100% at 70% 100%, #d5f1ea 0%, transparent 62%), #eaf0f4; --po-btn: #0b1c2c; --po-on: #ffffff; --po-red: #c42f08; --po-ok: #007f78;
  position: fixed; inset: 0; width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; overflow: hidden; border: 0 !important; border-radius: 0 !important; background: var(--po-bg) !important; color: var(--po-ink) !important; font-family: var(--face); display: grid; grid-template-columns: minmax(0, 46fr) minmax(0, 54fr); animation: po-in .35s both; }
dialog#opening::backdrop { background: var(--po-bg, #07121d); } dialog#opening.out { opacity: 0; transition: opacity .16s; } @keyframes po-in { from { opacity: 0; } to { opacity: 1; } } @keyframes po-up { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: none; } }
.po-win { grid-column: 2; grid-row: 1; position: relative; overflow: hidden; background: var(--po-win); } .po-win::before { content: ""; position: absolute; inset: 0; background: radial-gradient(60% 55% at 50% 50%, rgba(222, 60, 20, .55), transparent 100%); opacity: 0; transition: opacity .8s; } .po.bad .po-win::before { opacity: 1; }
.po-air { position: absolute; inset: 0; width: 100%; height: 100%; animation: po-in 1.2s both; }
.po-txt { grid-column: 1; grid-row: 1; position: relative; min-width: 0; padding: 0 clamp(28px, 5vw, 104px); display: grid; grid-template-rows: minmax(0, 1fr) auto; }
.po-said { align-self: center; min-width: 0; padding: 40px 0 12px; } .po-said.up > * { animation: po-up .6s cubic-bezier(.2, .7, .2, 1) both; } .po-said.up > :nth-child(2) { animation-delay: .08s; } .po-said.up > :nth-child(3) { animation-delay: .16s; } .po-said.up > :nth-child(4) { animation-delay: .24s; }
:root .po .po-said h1 { margin: 0; font-size: clamp(38px, 4.7vw, 88px); line-height: 1.02; font-weight: 730; font-stretch: 112%; letter-spacing: -.045em; text-wrap: balance; overflow-wrap: anywhere; color: inherit; } :root .po .po-said h1.swap { animation: po-up .5s cubic-bezier(.2, .7, .2, 1) both; } :root .po.bad .po-said h1 { color: var(--po-red); }
.po[data-s="1"] .po-said h1, .po:not([data-s]) .po-said h1 { font-size: clamp(42px, 5.7vw, 112px) !important; } .po-said > .po-max { margin: 0 0 32px; animation: po-in .5s both; } :root .po .po-said > p { margin: 26px 0 0; max-width: 36ch; font-size: clamp(18px, 1.45vw, 26px); line-height: 1.5; color: var(--po-soft); text-wrap: pretty; } :root .po .po-said > .po-fine { font-size: 16px; line-height: 1.5; margin-top: 22px; max-width: 48ch; }
.po-list { list-style: none; margin: 34px 0 0; padding: 0; display: grid; gap: 16px; } .po-list li { display: flex; align-items: center; gap: 14px; font-size: clamp(20px, 1.7vw, 30px); font-weight: 640; letter-spacing: -.02em; opacity: .5; transition: opacity .4s; } .po-list li.on { opacity: 1; } .po-list li:not(.on) .ic { background: transparent !important; box-shadow: inset 0 0 0 2.5px currentColor; color: inherit; } .po-list li:not(.on) .ic svg { opacity: 0; } .po-list .ic { flex: none; width: 34px; height: 34px; padding: 7px; box-sizing: border-box; border-radius: 50%; background: var(--po-ok); color: #fff; transition: background-color .3s; } .po-list .l3 .ic { background: var(--po-red); } .po-list .l3.on { color: var(--po-red); } .po-list .ic svg { display: block; width: 100%; height: 100%; stroke-width: 3; }
:root .po .po-said > .po-late { opacity: 0; transition: opacity .5s; animation: none; } :root .po .po-said > .po-late.on { opacity: 1; }
.po-why { display: grid; gap: 14px; margin-top: 34px; padding-top: 30px; border-top: 1.5px solid color-mix(in srgb, var(--po-ink) 16%, transparent); } :root .po .po-why p { margin: 0; font-size: clamp(20px, 1.75vw, 32px); line-height: 1.25; font-weight: 660; letter-spacing: -.025em; text-wrap: balance; color: inherit; max-width: 26ch; }
.po-bar { display: flex; align-items: center; gap: 28px; padding: 18px 0 max(clamp(28px, 6.5vh, 76px), env(safe-area-inset-bottom)); }
:root .po .po-go { box-sizing: border-box; cursor: pointer; display: inline-flex; align-items: center; justify-content: space-between; gap: 18px; min-width: 236px; min-height: 68px; margin: 0; padding: 0 26px 0 30px; border: 0; border-radius: 16px; background: var(--po-btn); color: var(--po-on); font: 670 22px/1 var(--face); letter-spacing: -.015em; box-shadow: 0 18px 36px -18px rgba(5, 25, 35, .6); transition: transform .16s, background-color .2s; } :root .po .po-go:hover { transform: translateY(-2px); } :root .po .po-go:active { transform: scale(.985); } .po .po-go svg { display: block; width: 24px; height: 24px; transition: transform .2s; } .po .po-go:hover svg { transform: translateX(4px); } :root .po .po-go.wait { opacity: .6; }
.po-dots { display: flex; gap: 8px; } .po-dots i { width: 30px; height: 4px; border-radius: 2px; background: color-mix(in srgb, var(--po-ink) 20%, transparent); transition: background-color .3s; } .po-dots i.on { background: var(--po-ink); }
.po :focus-visible { outline: 3px solid var(--po-ok) !important; outline-offset: 4px; } dialog#opening:focus-visible { outline: none !important; }
${/* The paper, in its own measure: 1240 by 1500. White in the dark too. */""}
.po-cam { position: absolute; left: 0; top: 0; width: 1240px; height: 1500px; transform-origin: 0 0; } .po-doc { position: absolute; inset: 0; box-sizing: border-box; padding: 92px 96px; display: flex; flex-direction: column; border-radius: 10px; background: #fff; color: #0b1c2c; box-shadow: 0 4px 10px rgba(8, 24, 40, .12), 0 60px 120px -30px rgba(8, 24, 40, .45); font-size: 30px; line-height: 1.3; }
.po-doc.in { animation: po-fall .9s cubic-bezier(.16, .84, .3, 1) both; } .po-doc.away { animation: po-away .6s cubic-bezier(.6, 0, .9, .4) both; } @keyframes po-fall { from { opacity: 0; transform: translateY(620px) rotate(7deg); } to { opacity: 1; transform: none; } } @keyframes po-away { to { opacity: 0; transform: translate(-900px, -240px) rotate(-14deg); } }
.po-doc header { display: flex; align-items: center; gap: 26px; padding-bottom: 56px; } .po-logo { flex: none; width: 84px; height: 84px; border-radius: 22px; background: linear-gradient(135deg, #1f3fd6, #0e8fb3); position: relative; } .po-logo::after { content: ""; position: absolute; inset: 24px; border: 9px solid #fff; border-radius: 50%; border-right-color: transparent; } .d1 .po-logo { background: linear-gradient(135deg, #b5460f, #e08a2c); } .d1 .po-logo::after { border-radius: 8px; border-right-color: #fff; border-bottom-color: transparent; }
.po-ven { display: flex; align-items: center; gap: 22px; min-width: 0; } .po-ven strong { font-size: 50px; font-weight: 720; letter-spacing: -.035em; line-height: 1.05; } .po-doc em { margin-left: auto; font-style: normal; font-size: 32px; color: #46596a; }
.po-meta { display: grid; gap: 16px; padding-bottom: 52px; } .po-doc .r { display: flex; justify-content: space-between; gap: 30px; } .po-meta .r { justify-content: flex-start; } .po-meta .r span { width: 210px; } .po-doc span { color: #46596a; } .po-doc .r b { font-weight: 600; } .po-sum { display: grid; gap: 18px; padding: 42px 0; border-top: 3px solid #0b1c2c; border-bottom: 2px solid #d5dfe3; }
.po-tot { padding: 44px 0 40px; } .po-tot > div, .po-acc > div { display: flex; align-items: center; gap: 28px; } .po-tot b { font-size: 128px; line-height: 1; font-weight: 740; letter-spacing: -.055em; } .po-acc { position: relative; padding-top: 6px; } .po-acc > span { display: block; padding-bottom: 14px; } .po-acc > div > b { font-size: 60px; line-height: 1.2; font-weight: 660; letter-spacing: -.035em; } .po-acc u { position: relative; text-decoration: none; font-weight: 760; margin-left: 14px; } .d0.k3 .po-acc u { margin-left: 28px; }
.d0 .po-acc u::after { content: ""; position: absolute; inset: -7px -24px -9px; border: 8px solid #d3330a; border-radius: 50%; transform: rotate(-3deg); clip-path: inset(-20% 120% -20% -20%); } .d0.k3 .po-acc u::after { clip-path: inset(-20% -20% -20% -20%); transition: clip-path .5s cubic-bezier(.5, 0, .2, 1); } .d0.k3 .po-acc u { color: #c42f08; }
.po-acc p { margin: 34px 0 0; font-size: 33px; color: #0b1c2c; opacity: 0; transform: translateY(14px); transition: opacity .4s .35s, transform .5s .35s; } .po-acc p b { font-size: 46px; font-weight: 760; color: #007f78; letter-spacing: -.03em; } .k3 .po-acc p { opacity: 1; transform: none; }
.po-tick { flex: none; width: 66px; height: 66px; box-sizing: border-box; padding: 15px; border-radius: 50%; background: #007f78; color: #fff; transform: scale(0); transition: transform .45s cubic-bezier(.3, 1.7, .5, 1); } .po-tick svg, .po-tick .ic { display: block; width: 100%; height: 100%; } .po-doc .ic { color: inherit; } .po-doc :is(b, u, strong) { font-variant-numeric: normal !important; font-feature-settings: normal !important; } .po-tick svg { stroke-width: 3.2; } .k1 .t1, .k2 .t2, .d1.k3 .t3 { transform: none; } .d0 .t3 { display: none; }
.po-doc footer { margin-top: auto; min-height: 150px; display: flex; align-items: flex-end; justify-content: space-between; gap: 30px; } .po-doc small { position: absolute; right: 96px; top: 176px; font-size: 24px; color: #46596a; }
.po-stop { padding: 16px 40px 20px; border: 8px solid #c42f08; border-radius: 18px; color: #c42f08; font-size: 66px; line-height: 1; font-weight: 760; letter-spacing: -.03em; transform: rotate(-5deg) scale(1.5); opacity: 0; } .k4 .po-stop { opacity: 1; transform: rotate(-5deg); transition: transform .35s cubic-bezier(.5, 0, .2, 1.3), opacity .2s; }
.po-sig { flex: 1; max-width: 620px; border-top: 3px solid #0b1c2c; padding-top: 14px; position: relative; } .po-sig i { position: absolute; left: 6px; bottom: 60px; width: 420px; height: 130px; background: #1f3fd6; -webkit-mask: var(--po-pen) 0 100% / 420px 130px no-repeat; mask: var(--po-pen) 0 100% / 420px 130px no-repeat; clip-path: inset(0 100% 0 0); } .po-doc { --po-pen: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 420 130' fill='none' stroke='%23000' stroke-width='7' stroke-linecap='round'%3E%3Cpath d='M12 104C40 20 62 10 60 42S30 118 52 108 92 50 104 52s-14 50 4 50 34-56 46-52-16 52 4 50 38-70 58-86 10 88 30 80 24-44 40-40-6 42 14 38 40-34 108-30'/%3E%3C/svg%3E"); } .k5 .po-sig i { clip-path: inset(0); transition: clip-path 1.1s cubic-bezier(.4, 0, .3, 1); }
.po-paid { display: flex; align-items: center; gap: 18px; padding: 18px 34px 20px 24px; border-radius: 999px; background: #007f78; color: #fff; font-size: 44px; font-weight: 700; letter-spacing: -.02em; transform: scale(0); } .po-paid svg { display: block; width: 50px; height: 50px; } .k6 .po-paid { transform: none; transition: transform .45s cubic-bezier(.3, 1.6, .5, 1); }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) dialog#opening { --po-bg: #07121d; --po-ink: #f2f7f8; --po-soft: #b3c4cf; --po-btn: #f2f7f8; --po-on: #07121d; --po-red: #ff7a52; --po-ok: #12a594; --po-win: radial-gradient(120% 90% at 12% 8%, #1d2f7c 0%, transparent 58%), radial-gradient(110% 90% at 95% 15%, #57215f 0%, transparent 58%), radial-gradient(120% 100% at 70% 105%, #0c5a57 0%, transparent 60%), #0b1a2c; } }
:root[data-theme="dark"] dialog#opening { --po-bg: #07121d; --po-ink: #f2f7f8; --po-soft: #b3c4cf; --po-btn: #f2f7f8; --po-on: #07121d; --po-red: #ff7a52; --po-ok: #12a594; --po-win: radial-gradient(120% 90% at 12% 8%, #1d2f7c 0%, transparent 58%), radial-gradient(110% 90% at 95% 15%, #57215f 0%, transparent 58%), radial-gradient(120% 100% at 70% 105%, #0c5a57 0%, transparent 60%), #0b1a2c; }
${/* A phone held upright: the window above, the words under it. */""}
@media (max-aspect-ratio: 1/1) { dialog#opening { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 43fr) minmax(0, 57fr); } .po-win { grid-column: 1; } .po-txt { grid-row: 2; padding: 0 24px; } .po-said { align-self: start; padding: 24px 0 8px; } :root .po .po-said h1, .po[data-s="1"] .po-said h1, .po:not([data-s]) .po-said h1 { font-size: clamp(31px, 9vw, 64px) !important; } :root .po .po-said > p { margin-top: 14px; font-size: clamp(17px, 4.5vw, 24px); line-height: 1.42; } .po-said > .po-max { margin-bottom: 16px; } .po-said > .po-max .po-face { width: 58px; height: 58px; } .po-list { margin-top: 18px; gap: 10px; } .po-list li { font-size: clamp(18px, 4.8vw, 26px); } .po-list .ic { width: 28px; height: 28px; padding: 6px; } .po-why { margin-top: 18px; padding-top: 16px; } .po-why .po-max { display: none; } :root .po .po-why p { font-size: clamp(18px, 4.9vw, 28px); } :root .po .po-said > .po-fine { font-size: 16px; margin-top: 14px; } .po-bar { gap: 18px; padding: 8px 0 max(22px, env(safe-area-inset-bottom)); } :root .po .po-go { flex: 1; min-height: 60px; font-size: 20px; } .po-dots i { width: 18px; } }
@media (max-height: 560px) and (min-aspect-ratio: 1/1) { .po-txt { padding: 0 24px; } .po-said { padding: 14px 0 4px; } :root .po .po-said h1, .po[data-s="1"] .po-said h1, .po:not([data-s]) .po-said h1 { font-size: 28px !important; } :root .po .po-said > p { margin-top: 8px; font-size: 16px; line-height: 1.38; } .po-said > .po-max, .po-why .po-max, .po-said > .po-fine { display: none; } .po-list { margin-top: 10px; gap: 6px; } .po-list li { font-size: 17px; } .po-list .ic { width: 24px; height: 24px; padding: 5px; } .po-why { margin-top: 10px; padding-top: 10px; } :root .po .po-why p { font-size: 17px; } .po-bar { padding: 6px 0 14px; } :root .po .po-go { min-height: 48px; min-width: 170px; font-size: 18px; } }
.po.calm *, .po.calm { animation: none !important; transition: none !important; }
`;

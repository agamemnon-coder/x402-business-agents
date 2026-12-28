// The welcome of a pilot (28 Dec 2026, Max about the films before it: "ten invoices is irritating, it takes long, the colours are
// wrong, that card just stands there; one sleek button to the next thing; a big thank-you for testing"). No film to wait for:
// three screens, one button that stays in its place, and one invoice, large and white, that is looked at from close by.
//
//   1  thank you, from the person who makes Purser          the invoice comes down beside it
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
    label: "Welcome to Purser", again: "Play the welcome again", go: ["Show me", "Next", "Start"],
    h1: ["Thank you", "for testing", "Purser."], p1: "I am a student and I build it on my own. AI reads your supplier invoices, Purser checks every number and gets the payment ready. You are one of the first to see it. Tell me honestly what you think.",
    h2: ["This invoice", "looks fine."], h2b: ["But one number", "is wrong."], a: ["Supplier", "Amount", "Account number"], c: ["The supplier is known", "The amount adds up", "The account number is different"], p2: "This {amount} was about to go to the wrong account. Purser stopped it.",
    h3: ["Purser does", "the work.", "You decide."], p3: "Below your limit, Purser can pay by itself. Above it, nothing is paid without your signature.", turn: "It is all test money, so try anything.",
    say: "One number is wrong. The invoice asks for payment to an account ending in {a}. The account we know ends in {b}. Purser stopped it.",
    inv: "INVOICE", to: "To", you: "Your company", no: "Number", date: "Date", due: "Pay before", desc: "Description", sum: "Amount", items: ["Data subscription, 1 month", "Fabric, 400 metres"], vat: "VAT 21%", total: "Total", acc: "Account number", known: "The account we know", terms: "Please pay within 30 days, quoting {no}.", stopped: "Stopped", waits: "Waiting for your Face ID", test: "Example",
  },
  nl: {
    label: "Welkom bij Purser", again: "Speel het welkom nog eens", go: ["Laat maar zien", "Verder", "Start"],
    h1: ["Dank je wel", "voor het testen", "van Purser."], p1: "Ik ben student en bouw het in mijn eentje. AI leest je facturen, Purser controleert elk nummer en zet de betaling klaar. Jij bent een van de eersten die het ziet. Zeg me eerlijk wat je ervan vindt.",
    h2: ["Deze factuur", "lijkt in orde."], h2b: ["Maar één nummer", "klopt niet."], a: ["Leverancier", "Bedrag", "Rekeningnummer"], c: ["De leverancier is bekend", "Het bedrag klopt", "Het rekeningnummer is anders"], p2: "Deze {amount} was bijna naar de verkeerde rekening gegaan. Purser hield het tegen.",
    h3: ["Purser doet", "het werk.", "Jij beslist."], p3: "Onder jouw grens kan Purser zelf betalen. Daarboven wordt er niets betaald zonder jouw handtekening.", turn: "Alles is testgeld, dus probeer gerust alles.",
    say: "Eén nummer klopt niet. De factuur vraagt betaling op een rekening die eindigt op {a}. De rekening die we kennen eindigt op {b}. Purser hield het tegen.",
    inv: "FACTUUR", to: "Aan", you: "Jouw bedrijf", no: "Nummer", date: "Datum", due: "Vervaldatum", desc: "Omschrijving", sum: "Bedrag", items: ["Data-abonnement, 1 maand", "Stof, 400 meter"], vat: "Btw 21%", total: "Totaal", acc: "Rekeningnummer", known: "De rekening die we kennen", terms: "Graag betalen binnen 30 dagen, onder vermelding van {no}.", stopped: "Tegengehouden", waits: "Wacht op jouw Face ID", test: "Voorbeeld",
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
const pwFilm=(name)=>typeof partsOf==='function'?partsOf(name).then(()=>PART_VIEW[name]):Promise.resolve(openingView);
${/** The first screen: thank you, and the one button. Pressed before the rest is in, it waits for it; when that does not come, the page under it is the page. */""}
async function pwPlay(){
  const calm=WL_CALM(),said=el('div','po-said',[poH(poS('h1')),el('p','',poS('p1'))]),next=el('button','po-go',[el('span','',poS('go')),ic('arrow-right')]),dots=el('div','po-dots',[el('i','on'),el('i'),el('i')]),mark=document.querySelector('.abrand .mk'),brand=el('div','po-brand',[mark?mark.cloneNode(true):null,el('b','','Purser')]),txt=el('div','po-txt',[brand,said,el('div','po-bar',[next,dots])]),win=el('div','po-win'),d=el('dialog','po',[win,txt]);
dots.setAttribute('aria-hidden','true');win.setAttribute('aria-hidden','true');d.id='opening';d.setAttribute('aria-label',poS('label'));said.id='po-said';d.setAttribute('aria-describedby','po-said');next.type='button';next.id='po-next';if(calm)d.classList.add('calm');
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
  const all=pxItems(),bad=all.find(poBank),good={...all.find((i)=>i.status==='ready'&&toCents(i.total)>50000),total:'9680.00'},B=poBank(bad),cents=(n)=>maI({...good,total:(n/100).toFixed(2)});
  ${/** One invoice on paper, white in the dark as well: paper is. k: 0 the wrong one, 1 the right one. */""}
  const paper=(i,k)=>{const t=toCents(i.total),net=Math.round(t/1.21),row=(a,b,c)=>el('div','r'+(c?' '+c:''),[el('span','',a),el('b','',b)]),mark=(n)=>el('i','po-tick t'+n,ic('check')),acc=(n)=>['\u2022\u2022\u2022\u2022',el('u','',n)],ven=String(i.vendor).replace(/ (?:GmbH|B\.?V\.?|Ltd|S\.?A\.?)$/,'');
    return el('article','po-doc d'+k,[el('header','',[el('span','po-logo',ven[0]),el('div','po-ven',[el('strong','',ven),mark(1)]),el('em','',PO_W.inv)]),
      el('div','po-meta',[row(PO_W.to,PO_W.you),row(PO_W.no,i.invoice_no),row(PO_W.date,day(i.issue_date)),row(PO_W.due,day(i.due_date))]),
      el('div','po-sum',[row(PO_W.desc,PO_W.sum,'hd'),row(PO_W.items[k],cents(net),'sb'),row(PO_W.vat,cents(t-net),'sb')]),
      el('div','po-tot',[el('span','',[PO_W.total,el('small','',PO_W.test)]),el('div','',[mark(2),el('b','',maI(i))])]),
      el('div','po-foot',[el('div','po-acc',[el('span','',PO_W.acc),el('div','',[el('b','',acc(i.account_ending)),mark(3)]),k?null:el('div','po-own',[el('span','',PO_W.known),el('b','',acc(B.file))])]),
        k?el('div','po-sig',[el('i','po-ring',ic('lock')),el('span','',PO_W.waits)]):el('span','po-terms',PO_W.terms.split('{no}').join(i.invoice_no))]),
      k?null:el('div','po-stop',PO_W.stopped)])};
  const cam=el('div','po-cam'),sr=el('p','po-sr');sr.setAttribute('role','status');win.append(cam);d.append(sr);
  let doc=null,at=null,n=0,timers=[],raf=0,mx=0,my=0,tx=0,ty=0;
  const later=(ms,f)=>{if(calm)f();else timers.push(setTimeout(()=>{if(!fm.shut)f()},ms))};
  ${/* The view: where on the paper (in its own measure), and how large. No place: the whole sheet stands in the window. */""}
  const look=(to,how)=>{at=to||null;const w=win.clientWidth,h=win.clientHeight,tall=h>w*1.35?0:innerHeight>innerWidth,rest=tall?w*.92/DW:Math.min(h*.86/DH,w*.80/DW),s=to?Math.min(w/to.w,2.6):rest,x=to?w/2-to.x*s:(w-DW*s)/2,y=to?h*(to.up||.44)-to.y*s:tall?(d.dataset.s>1?h-DH*s-14:18):(h-DH*s)/2;cam.style.transition=how===0||calm?'none':'transform '+(how||1.05)+'s cubic-bezier(.62,.02,.2,1)';cam.style.transform='translate('+x.toFixed(1)+'px,'+y.toFixed(1)+'px) scale('+s.toFixed(4)+') rotate('+(to?(to.rz||0):tall?0:-1.6)+'deg)'};
  const onSize=()=>look(at,0),spot=(sel,wide,up,rz)=>{const e=doc.querySelector(sel);let y=0;for(let q=e;q&&q!==doc;q=q.offsetParent)y+=q.offsetTop;return {x:wide*.45,y:y+e.offsetHeight/2,w:wide,up,rz}};
  addEventListener('resize',onSize);fm.end=()=>{timers.forEach(clearTimeout);cancelAnimationFrame(raf);removeEventListener('resize',onSize)};
  const put=(i,k)=>{const old=doc;doc=paper(i,k);doc.classList.add('in');cam.append(doc);if(old){if(calm)old.remove();else{old.classList.add('away');setTimeout(()=>old.remove(),700)}}};
  const say=(kids,aloud)=>{said.replaceChildren(...kids);sr.textContent=aloud;if(calm)return;said.classList.remove('up');void said.offsetWidth;said.classList.add('up')};
  let caught=false,catchIt=null,last=0;
  const show=(k)=>{timers.forEach(clearTimeout);timers=[];n=k;caught=false;[...dots.children].forEach((x,j)=>x.classList.toggle('on',j<=k));next.firstChild.textContent=PO_W.go[k];d.dataset.s=k+1;d.classList.remove('bad');
    if(k===1){if(!doc||doc.classList.contains('d1'))put(bad,0);
      const list=el('ul','po-list',['check','check','x'].map((g,j)=>el('li','l'+(j+1),[ic(g),el('span','',PO_W.a[j])]))),h=poH(PO_W.h2),p=el('p','po-late',PO_W.p2.split('{amount}').join(maI(bad)));say([h,list,p],PO_W.h2.join(' '));
      const tick=(j)=>{doc.classList.add('k'+j);const l=list.children[j-1];l.classList.add('on');l.lastChild.textContent=PO_W.c[j-1]};
      ${/** The one that matters. q: how soon after the view starts towards the account. */""}
      const wrong=(q)=>{caught=true;doc.classList.add('k3');later(q?0:500,()=>{tick(3);d.classList.add('bad');h.replaceChildren(...poH(PO_W.h2b).childNodes);if(!calm){h.classList.remove('swap');void h.offsetWidth;h.classList.add('swap')}p.classList.add('on');sr.textContent=PO_W.say.split('{a}').join(bad.account_ending).split('{b}').join(B.file)});
        later(q?2000:2800,()=>look(null,1));later(q?2950:3750,()=>doc.classList.add('k4'))};
      catchIt=()=>{timers.forEach(clearTimeout);timers=[];caught=true;doc.classList.add('k2a');tick(1);tick(2);look(spot('.po-acc',640,.44,-1.2),.45);later(420,()=>wrong(1))};
      later(150,()=>look(spot('header',940,.34),.8));later(1000,()=>tick(1));later(1700,()=>look(spot('.po-tot',1330,.62),.8));later(2500,()=>doc.classList.add('k2a'));later(2850,()=>tick(2));later(3300,()=>look(spot('.po-acc',640,.44,-1.2),.9));later(4200,()=>wrong(0))}
    if(k===2){put(good,1);look(null,1);const p=[el('p','',PO_W.p3),el('p','po-turn',PO_W.turn)];say([poH(PO_W.h3),...p],[...PO_W.h3,PO_W.p3,PO_W.turn].join(' '));
      for(const j of [1,2,3])later(700+j*220,()=>doc.classList.add('k'+j));later(1900,()=>doc.classList.add('k5'))}};
  ${/* A press before the wrong number is there goes to it, not past it; two presses in one go are one. */""}
  const onward=()=>{const now=Date.now();if(now-last<350)return;last=now;if(n===1&&!caught)return catchIt();if(n<2)show(n+1);else{location.hash='#/welcome';close()}};
  const step=()=>{if(fm.shut)return;tx+=(mx-tx)*.06;ty+=(my-ty)*.06;cam.style.translate=(at?0:tx*-10).toFixed(1)+'px '+(at?0:ty*-8).toFixed(1)+'px';raf=requestAnimationFrame(step)};
  d.onpointermove=(e)=>{if(e.pointerType!=='touch'){mx=e.clientX/innerWidth*2-1;my=e.clientY/innerHeight*2-1}};
  said.prepend(poMax());put(bad,0);look(null,0);if(!calm)raf=requestAnimationFrame(step);win.classList.add('in');d.dataset.s=1;
  next.onclick=onward;next.classList.remove('wait');if(fm.early)onward();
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
:root .po .po-said h1 { margin: 0; font-size: clamp(36px, min(4.5vw, 9.2vh), 94px); line-height: 1.02; font-weight: 730; font-stretch: 112%; letter-spacing: -.045em; color: inherit; } .po-said .ln { display: block; white-space: nowrap; } :root .po .po-said h1.swap { animation: po-up .5s cubic-bezier(.2, .7, .2, 1) both; } :root .po.bad .po-said h1 .ln + .ln { color: var(--po-red); } .po[data-s="1"] .po-said h1, .po:not([data-s]) .po-said h1 { font-size: clamp(42px, min(5.5vw, 10.6vh), 112px) !important; }
.po-said .po-face { background: var(--line) !important; } .po-said > .po-max { margin: 0 0 28px; animation: po-in .5s both; } :root .po .po-said > p { margin: 26px 0 0; max-width: 35ch; font-size: clamp(18px, min(1.4vw, 2.7vh), 27px); line-height: 1.5; color: var(--po-soft); text-wrap: pretty; }
.po-list { list-style: none; margin: 34px 0 0; padding: 0; display: grid; gap: 16px; } .po-list li { display: flex; align-items: center; gap: 14px; font-size: clamp(20px, 1.7vw, 32px); font-weight: 640; letter-spacing: -.02em; color: var(--po-soft); transition: color .3s; } .po-list li.on { color: inherit; } .po-list .ic { flex: none; width: 34px; height: 34px; padding: 7px; box-sizing: border-box; border-radius: 50%; background: var(--po-ok); color: var(--po-on-mark); transition: background-color .3s; } .po-list li:not(.on) .ic { background: transparent; box-shadow: inset 0 0 0 2.5px currentColor; color: inherit; } .po-list li:not(.on) svg { opacity: 0; } .po-list .l3.on .ic { background: var(--po-red); } .po-list .l3.on { color: var(--po-red); } .po-list .ic svg { display: block; width: 100%; height: 100%; stroke-width: 3; }
:root .po .po-said > :is(.po-late, .po-turn) { color: var(--po-ink); font-weight: 640; font-size: clamp(20px, min(1.7vw, 3.2vh), 32px); line-height: 1.32; letter-spacing: -.02em; max-width: 27ch; text-wrap: balance; } :root .po .po-said > .po-late { opacity: 0; transition: opacity .5s; animation: none; } :root .po .po-said > .po-late.on { opacity: 1; } :root .po .po-said > .po-turn { margin-top: 34px; }
.po-bar { display: flex; align-items: center; gap: 28px; padding: 18px 0 max(clamp(26px, 6vh, 72px), env(safe-area-inset-bottom)); }
:root .po .po-go { box-sizing: border-box; cursor: pointer; display: inline-flex; align-items: center; justify-content: space-between; gap: 18px; min-width: 310px; min-height: 70px; margin: 0; padding: 0 26px 0 30px; border: 0; border-radius: 16px; background: var(--po-btn); color: var(--po-on); font: 670 22px/1 var(--face); white-space: nowrap; letter-spacing: -.015em; box-shadow: 0 18px 36px -18px rgba(5, 25, 35, .6); transition: transform .16s; } :root .po .po-go:hover { transform: translateY(-2px); } :root .po .po-go:active { transform: scale(.985); } .po .po-go svg { display: block; width: 24px; height: 24px; transition: transform .2s; } .po .po-go:hover svg { transform: translateX(4px); } :root .po .po-go.wait { opacity: .6; }
.po-dots { display: flex; gap: 8px; } .po-dots i { width: 30px; height: 4px; border-radius: 2px; background: color-mix(in srgb, var(--po-ink) 24%, transparent); transition: background-color .3s; } .po-dots i.on { background: var(--po-ink); }
.po :focus-visible { outline: 3px solid var(--po-ok) !important; outline-offset: 4px; } dialog#opening:focus-visible { outline: none !important; }
${/* The paper, in its own measure: 1240 by 1500. White in the dark too. */""}
.po-cam { position: absolute; left: 0; top: 0; width: 1240px; height: 1500px; transform-origin: 0 0; } .po-doc { position: absolute; inset: 0; box-sizing: border-box; padding: 84px 90px 0; display: flex; flex-direction: column; border-radius: 10px; background: #fff; color: #0b1c2c; box-shadow: 0 0 0 2px rgba(11, 28, 44, .12), 0 50px 90px -40px rgba(11, 28, 44, .35); font-size: 30px; line-height: 1.3; }
.po-doc.in { animation: po-fall .9s cubic-bezier(.16, .84, .3, 1) both; } .po-doc.away { animation: po-away .6s cubic-bezier(.6, 0, .9, .4) both; } @keyframes po-fall { from { opacity: 0; transform: translateY(620px) rotate(7deg); } to { opacity: 1; transform: none; } } @keyframes po-away { to { opacity: 0; transform: translate(900px, -240px) rotate(14deg); } }
.po-doc :is(b, u, strong) { font-variant-numeric: normal !important; font-feature-settings: normal !important; } .po-doc span { color: #46596a; } .po-doc .ic { color: inherit; } .po-doc header { display: flex; align-items: center; gap: 26px; padding-bottom: 50px; } .po-doc .po-logo { flex: none; display: grid; place-items: center; width: 92px; height: 92px; border-radius: 24px; background: #0b1c2c; color: #fff; font-size: 54px; font-weight: 780; } .po-doc.d1 .po-logo { background: #007f78; }
.po-ven { display: flex; align-items: center; gap: 20px; min-width: 0; } .po-ven strong { font-size: 47px; font-weight: 720; letter-spacing: -.035em; line-height: 1.05; } .po-doc em { margin-left: auto; font-style: normal; font-size: 38px; font-weight: 700; letter-spacing: .02em; text-align: right; line-height: 1.1; } .po-doc small { padding-top: 6px; font-size: 26px; font-weight: 500; letter-spacing: 0; color: #46596a; }
.po-meta { display: grid; gap: 16px; padding-bottom: 60px; } .po-doc .r { display: flex; justify-content: space-between; gap: 30px; } .po-meta .r { justify-content: flex-start; } .po-meta .r span { width: 230px; } .po-doc .r b { font-weight: 600; } .po-sum { display: grid; gap: 20px; padding: 0 0 30px; border-bottom: 3px solid #0b1c2c; } .po-doc .hd { padding: 0 0 12px; border-bottom: 3px solid #0b1c2c; } .po-doc .hd :is(span, b) { font-size: 26px; font-weight: 650; color: #0b1c2c; } .po-sum b { border-radius: 8px; transition: color .25s, box-shadow .25s, background-color .25s; } .k2a .sb b { color: #00665f; background: #d3f0ea; box-shadow: 0 0 0 10px #d3f0ea; }
.po-tot { display: flex; align-items: center; justify-content: space-between; padding: 34px 0 0; } .po-tot small { display: inline; padding: 0 0 0 20px; } .po-tot > span { font-size: 40px; font-weight: 650; color: #0b1c2c; } .po-tot > div { display: flex; align-items: center; gap: 26px; } .po-tot b { font-size: 112px; line-height: 1; font-weight: 740; letter-spacing: -.055em; }
.po-foot { position: relative; margin: auto -90px 0; padding: 46px 90px 60px; display: flex; align-items: center; justify-content: space-between; gap: 40px; border-radius: 0 0 10px 10px; background: #eaf0f4; } .po-acc > span, .po-own > span { display: block; padding-bottom: 20px; font-size: 27px; } .po-acc > div:not(.po-own) { display: flex; align-items: center; gap: 22px; } .po-acc b { font-size: 72px; line-height: 1.06; font-weight: 700; letter-spacing: -.03em; white-space: nowrap; } .po-acc u { position: relative; margin-left: 34px; text-decoration: none; font-weight: 780; }
.d0 .po-acc > div:not(.po-own) u::after { content: ""; position: absolute; inset: -5px -19px -7px; border: 6.5px solid #d3330a; border-radius: 50%; transform: rotate(-3deg); clip-path: inset(-20% 120% -20% -20%); } .d0.k3 .po-acc > div:not(.po-own) u::after { clip-path: inset(-20%); transition: clip-path .5s cubic-bezier(.5, 0, .2, 1); } .d0.k3 .po-acc > div:not(.po-own) u { color: #c42f08; transition: color .2s; }
.po-own { margin-top: 34px; opacity: 0; } .po-own u { color: #007f78; } .k3 .po-own { opacity: 1; animation: po-up .5s .45s cubic-bezier(.2, .7, .2, 1) both; }
.po-tick { flex: none; width: 62px; height: 62px; box-sizing: border-box; padding: 14px; border-radius: 50%; background: #007f78; color: #fff; transform: scale(0); transition: transform .45s cubic-bezier(.3, 1.7, .5, 1); } .po-doc :is(.po-tick, .po-ring) :is(svg, .ic) { display: block; width: 100%; height: 100%; } .po-tick svg { stroke-width: 3.2; } .k1 .t1, .k2 .t2, .d1.k3 .t3 { transform: none; } .d0 .t3 { display: none; }
${/* The stamp falls beside the two numbers, never over them. */""}
.po-stop { position: absolute; right: 54px; bottom: 150px; padding: 14px 34px 20px; border: 9px solid currentColor; border-radius: 22px; font-size: 76px; line-height: 1; font-weight: 790; letter-spacing: -.045em; color: #cf3209; background: #eaf0f4; opacity: 0; transform: rotate(-7deg) scale(1.7); } .k4 .po-stop { opacity: 1; transform: rotate(-7deg); transition: transform .25s cubic-bezier(.5, 0, .7, 1), opacity .12s; }
.po-terms { max-width: 420px; text-align: right; font-size: 27px; } .po-sig { display: flex; align-items: center; gap: 26px; } .po-sig span { font-size: 38px; font-weight: 700; letter-spacing: -.02em; color: #0b1c2c; max-width: 300px; line-height: 1.15; } .po-ring { flex: none; width: 116px; height: 116px; box-sizing: border-box; padding: 27px; border-radius: 50%; background: #0b1c2c; color: #fff; } .k5 .po-ring { animation: po-beat 1.3s ease-in-out 2; } @keyframes po-beat { 50% { box-shadow: 0 0 0 20px rgba(11, 28, 44, .16); } }
.po-sr { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) dialog#opening { --po-red: #ff7a52; --po-ok: #2cb8a6; --po-on-mark: #07121d; } }
:root[data-theme="dark"] dialog#opening { --po-red: #ff7a52; --po-ok: #2cb8a6; --po-on-mark: #07121d; }
${/* A phone held upright: the window above, the words under it. */""}
@media (max-aspect-ratio: 1/1) { dialog#opening { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 41fr) minmax(0, 59fr); } .po-win { grid-column: 1; } .po-win { border-bottom: 1px solid var(--line); } .po-txt { grid-row: 2; padding: 0 24px; grid-template-rows: minmax(0, 1fr) auto; background: var(--po-bg); } .po-brand { display: none; } .po-said { padding: 10px 0 8px; } :root .po .po-said h1, .po[data-s] .po-said h1, .po:not([data-s]) .po-said h1 { font-size: clamp(29px, min(9.3vw, 5.4vh), 76px) !important; } :root .po .po-said > p { margin-top: 14px; font-size: clamp(17px, 4.5vw, 24px); line-height: 1.42; max-width: 40ch; } .po-said > .po-max { margin-bottom: 14px; } .po-said > .po-max .po-face { width: 56px; height: 56px; } .po-list { margin-top: 18px; gap: 10px; } .po-list li { font-size: clamp(18px, 4.8vw, 26px); } .po-list .ic { width: 28px; height: 28px; padding: 6px; } :root .po .po-said > :is(.po-late, .po-turn) { margin-top: 16px; font-size: clamp(18px, 4.9vw, 27px); } .po-bar { gap: 18px; padding: 8px 0 max(20px, env(safe-area-inset-bottom)); } :root .po .po-go { flex: 1; min-width: 0; min-height: 60px; font-size: 20px; } .po-dots i { width: 18px; } }
@media (max-aspect-ratio: 1/1) and (max-height: 740px) { dialog#opening { grid-template-rows: minmax(0, 33fr) minmax(0, 67fr); } :root .po .po-said h1, .po[data-s] .po-said h1, .po:not([data-s]) .po-said h1 { font-size: clamp(27px, min(8.6vw, 5.1vh), 40px) !important; } :root .po .po-said > p { margin-top: 10px; font-size: 16px; line-height: 1.38; } .po-said > .po-max { margin-bottom: 10px; } .po-said > .po-max .po-face { width: 44px; height: 44px; } .po-list { margin-top: 12px; gap: 7px; } .po-list li { font-size: 17px; } :root .po .po-said > :is(.po-late, .po-turn) { margin-top: 12px; font-size: 17px; } :root .po .po-go { min-height: 54px; } .po-bar { padding: 6px 0 14px; } }
@media (max-height: 560px) and (min-aspect-ratio: 1/1) { .po-txt { padding-left: 24px; grid-template-rows: minmax(0, 1fr) auto; } .po-brand, .po-said > .po-max { display: none; } .po-said { padding: 14px 0 4px; } :root .po .po-said h1, .po[data-s] .po-said h1, .po:not([data-s]) .po-said h1 { font-size: 27px !important; } :root .po .po-said > :is(p, .po-late, .po-turn) { margin-top: 8px; font-size: 16px; line-height: 1.36; max-width: 44ch; } .po-list { margin-top: 10px; gap: 6px; } .po-list li { font-size: 17px; } .po-list .ic { width: 24px; height: 24px; padding: 5px; } .po-bar { padding: 6px 0 12px; } :root .po .po-go { min-height: 48px; min-width: 220px; font-size: 18px; } }
.po.calm *, .po.calm { animation: none !important; transition: none !important; }
`;

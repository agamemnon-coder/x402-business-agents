// The first minute of a pilot (24 Dec 2026, the owner about the page before it: "this design looks horrible"). The key goes in
// and the firm is in: its own white card turns into the light, ten practice invoices come in as paper, one that asks for the
// wrong account is read from close by, and every sheet goes to its place: stopped, to sign, or Purser's to pay. Then one
// button: sign one. Nothing to type, "Skip" always in sight, once per company in a browser and again from Help.
//
//   openingView    the film. Where the portal is served in parts it is a file of its own, asked for when a key opens the company:
//                  the sign-in page never carries it. Until it is in, the first picture stands (pwPlay); if it does not come,
//                  the Welcome page goes on without it, with the same ten invoices.
//   pwOpening(o)   plays it over the whole page; resolves when it closes. o.make: let ten invoices come in (POST
//                  /v1/sandbox/generate); without it, and where some are there already, it plays the company's first ten.
//
// What is on the desk is what the record holds (GET /v1/engine/invoices): a sheet lands when its invoice is read, it goes where
// wlLane (./consoleWelcome.ts) says it stands, and while the engine is busy the desk waits. "Paid" is said only of an invoice
// whose status is paid. It decides nothing: signing is on the invoice's own page, with the passkey, as always.
//
// Two ways to draw it: ./openingStage.ts (WebGL), or, for a person who asked for less motion and where there is no good WebGL,
// the last picture with the page's own elements.

export const OPENING_WORDS = {
  en: {
    n: ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"], label: "Your first ten invoices", skip: "Skip the film", look: "Open my portal", on: "Show me around", or: "Or sign {amt} now", of: "{a} of {b}",
    story: ["Your first ten invoices are coming in.", "Purser reads each one.", "Its own code checks every payment.", "Some of these ten have a trap in them.", "And nothing big is paid without you."], again: "Play the first minute again",
    in: "Purser checks your invoices and pays what you approve.", came: "{n} invoices came in.", came1: "One invoice came in.", asks: "It asks for account", file: "On file is", so: "So Purser stopped it.",
    stop: "Purser stopped {n}", sign: "You sign {n}", signed: "You signed {n}", pays: "Purser pays {n}", can: "Purser can pay {n}", paid: "Purser paid {n}", bank: "It asks for account {a}, not {b}.",
    pays_p: "Small amounts, every check passed.", can_p: "Nothing yet. Switch it on, and Purser pays these small ones by itself.", paid_p: "Small amounts, every check passed.", to: "To {who}, account ending {acc}", to1: "The first goes to {who}, account ending {acc}", to0: "To {who}", back: "To your first steps", fail: "The invoices did not come in. Try it once more.",
    p_inv: "Invoice", p_to: "To", p_no: "Number", p_date: "Date", p_due: "Due", p_total: "Total", p_pay: "Pay to", p_acc: "Account ending", p_test: "Test money", p_from: "From",
  },
  nl: {
    n: ["Geen", "Eén", "Twee", "Drie", "Vier", "Vijf", "Zes", "Zeven", "Acht", "Negen", "Tien"], label: "Je eerste tien facturen", skip: "Film overslaan", look: "Open mijn portaal", on: "Laat me rondkijken", or: "Of teken nu {amt}", of: "{a} van {b}",
    story: ["Je eerste tien facturen komen binnen.", "Purser leest ze een voor een.", "De eigen code controleert elke betaling.", "In een paar van deze tien zit een valstrik.", "En iets groots wordt nooit betaald zonder jou."], again: "Speel de eerste minuut opnieuw af",
    in: "Purser controleert je facturen en betaalt wat jij goedkeurt.", came: "{n} facturen binnen.", came1: "Eén factuur binnen.", asks: "Deze vraagt om rekening", file: "Bekend is", so: "Dus hield Purser hem tegen.",
    stop: "Purser hield er {n} tegen", sign: "Jij tekent er {n}", signed: "Jij tekende er {n}", pays: "Purser betaalt er {n}", can: "Purser kan er {n} betalen", paid: "Purser betaalde er {n}", bank: "Vraagt om rekening {a}, niet {b}.",
    pays_p: "Kleine bedragen, alles klopt.", can_p: "Nog niets. Zet het aan, dan betaalt Purser deze kleine zelf.", paid_p: "Kleine bedragen, alles klopt.", to: "Aan {who}, rekening eindigt op {acc}", to1: "De eerste gaat naar {who}, rekening eindigt op {acc}", to0: "Aan {who}", back: "Naar je eerste stappen", fail: "De facturen kwamen niet binnen. Probeer het nog een keer.",
    p_inv: "Factuur", p_to: "Aan", p_no: "Nummer", p_date: "Datum", p_due: "Vervalt", p_total: "Totaal", p_pay: "Betalen aan", p_acc: "Rekening eindigt op", p_test: "Testgeld", p_from: "Van",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

const first = ({ in: say, skip, label, again }: { in: string; skip: string; label: string; again: string }) => ({ in: say, skip, label, again });
const FIRST = { en: first(OPENING_WORDS.en), nl: first(OPENING_WORDS.nl) };

export const OPENING_JS = String.raw`
${/* --- The first minute (./consoleOpening.ts) --------------------------------------------------------------------------------
   The first picture's words come with the page, the film's with the film. */""}
const PO_S=` + json(FIRST) + String.raw`,poS=(k)=>PO_S[NL?'nl':'en'][k];
const PO_W=` + json(OPENING_WORDS) + String.raw`;
const pwT=(k,v)=>{let s=PO_W[NL?'nl':'en'][k];for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const poN=(n)=>{const w=PO_W[NL?'nl':'en'].n[n];return w?w.toLowerCase():String(n)},poN1=(n)=>PO_W[NL?'nl':'en'].n[n]||String(n);
${/** The two account endings a check compared: what the invoice asks for, and what is on file. Null when that is not why it was stopped. */""}
const poBank=(i)=>{const s=(i.findings||[]).flatMap((f)=>f.signals||[]).find((x)=>x.code==='bank_details_changed'),e=(v)=>(/([A-Z0-9]{4})(?:\s|$)/.exec(String(v||'').replace(/^.*\.\.\./,''))||[])[1],a=s&&e(s.asked),b=s&&e(s.on_file);return a&&b&&a!==b?{a,b}:null};
const poWhy=(i)=>{const b=poBank(i);return b?pwT('bank',b):heldWhy(i)+'.'};
${/** The same reason once, with the invoices it is said of, in the order they came. */""}
const poGroups=(xs,why)=>{const m=new Map();for(const x of xs){const k=why(x);m.has(k)?m.get(k).push(x):m.set(k,[x])}return [...m]};
${/** The firm's pass: the white card of ./agentCardArt.ts without a number or a network, with the firm's own name where an agent's stands. */""}
async function pwCard(name,w,h,stop){
  const defs=document.querySelector('#pc-defs defs'),svg='<svg xmlns="http://www.w3.org/2000/svg" width="1498" height="945" viewBox="0 0 428 270">'+new XMLSerializer().serializeToString(defs)+'<use href="#pc-ground"/><use href="#pc-rel-lines" stroke="url(#pc-i-aurora)"/><use href="#pc-frame"/><use href="#pc-word"/></svg>';
  const im=new Image(),u=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));try{await new Promise((ok,no)=>{im.onload=ok;im.onerror=no;im.src=u})}finally{URL.revokeObjectURL(u)}
  const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d',{willReadFrequently:true});x.fillStyle='#fff';x.fillRect(0,0,w,h);x.scale(w/428,h/270);
  ${/* In strips, one to a frame and each finished in its own frame: the lines of the drawing are the one heavy thing here, and a press on Skip gets in between. */""}
  const N=+(12);for(let i=0;i<N;i++){x.save();x.beginPath();x.rect(0,Math.floor(h*i/N)*270/h,428,(Math.floor(h*(i+1)/N)-Math.floor(h*i/N))*270/h);x.clip();x.drawImage(im,0,0,428,270);x.restore();x.getImageData(0,Math.floor(h*i/N),1,1);await pwGap();if(stop&&stop())return null}
  const F='"Mona Sans",system-ui,sans-serif',set=(z,wt)=>{x.font=wt+' '+z+'px '+F};let z=22;do{set(z,680);z-=.5}while(x.measureText(name).width>286&&z>9);
  x.fillStyle='#0b1c2c';x.fillText(name,32,50);set(17,560);x.fillStyle='#46596a';x.fillText(pwT('p_test'),32,236);return c}

let PO=null,PO_OFF=false;
${/** Plays the first minute. Answers {run}: the ten still coming in when it was skipped, or null. One at a time. */""}
function pwOpening(o){return PO||(PO=pwPlay(o).finally(()=>{PO=null}))}
${/** From Help: the practice invoices that are there, once more. Where there are none, or no film, the first steps. */""}
function playAgain(){if(!ME)return;if(PO_OFF)return go('#/welcome');pwOpening({name:wlFirm(ME.tenant.name)}).then((r)=>{if(r.bad||PO_OFF)go('#/welcome')})}
${/** The film itself (openingView): where the portal is served in parts, a file of its own, and then this brings it (docs/portal-parts.md). */ ""}
const pwFilm=(name)=>typeof partsOf==='function'?partsOf(name).then(()=>PART_VIEW[name]):Promise.resolve(openingView);
${/** The first picture, which is there at once: the night, one sentence and Skip. The film goes on in the same window when it is in; without it the page under it is the page. */""}
async function pwPlay(o){
  const calm=WL_CALM(),say=el('p','po-say what on',poS('in')),skip=el('button','po-skip',poS('skip')),d=el('dialog','po',[say,skip]);if(!calm||matchMedia('(prefers-color-scheme: dark)').matches)d.classList.add('night');
  say.setAttribute('role','status');d.id='opening';d.setAttribute('aria-label',poS('label'));skip.type='button';
  let over=()=>{};const closed=new Promise((ok)=>{over=ok}),fm={d,say,skip,calm,closed,shut:false,run:null,bad:null,end(){}};
  const close=fm.close=()=>{if(fm.shut)return;fm.shut=true;removeEventListener('hashchange',away);fm.end();const gone=()=>{d.close();d.remove();over()};if(calm)gone();else{d.classList.add('out');setTimeout(gone,120)}};
  const away=()=>{if(!/^#\/(?:welcome|tour|start|sign-in)?(?:$|\?)/.test(location.hash))close()};addEventListener('hashchange',away);
  skip.onclick=close;d.oncancel=(e)=>{e.preventDefault();close()};
  document.body.append(d);d.tabIndex=-1;d.showModal();d.focus({preventScroll:true});wlMark('opened');
  const film=pwFilm('openingView');film.catch(()=>{});
  ${/* The ten come in whether or not the film does, and never ten more where some are there already. */""}
  if(o.make){const ev=await api('/v1/engine/invoices',{bg:true}).catch(()=>null);if(!((ev&&ev.items)||[]).some((i)=>wlLane(i,{}))){try{localStorage.setItem(wlKey(),JSON.stringify(Object.assign(wlMarks(),{gen:Date.now()})))}catch(e){}fm.run=api('/v1/sandbox/generate',{method:'POST',body:{pack:'mixed',n:10}});fm.run.catch(()=>{})}}
  try{const play=await Promise.race([film,closed,new Promise((ok,no)=>setTimeout(()=>no(new Error('late')),12000))]);if(play&&!fm.shut)await play(fm,o)}catch(e){PO_OFF=true;close()}
  await closed;return {run:fm.run,bad:fm.bad}}

${/** The film. Its name ends in View and route() names it: so it comes in a file of its own, never with the sign-in. */ ""}
async function openingView(fm,o){
  const {d,say,skip,calm,close,closed}=fm,NIGHT=matchMedia('(prefers-color-scheme: dark)').matches,cv=el('canvas','po-cv'),still=el('div','po-still'),asks=el('div','po-asks'),head=el('h1','vh'),end=el('div','po-end');
  cv.setAttribute('aria-hidden','true');still.setAttribute('aria-hidden','true');head.tabIndex=-1;end.hidden=true;d.prepend(still);say.after(asks,end);
  let st=null,raf=0,onSize=()=>{};fm.end=()=>{cancelAnimationFrame(raf);removeEventListener('resize',onSize);if(st)st.end()};

  ${/* The record: asked for at once, looked at while it fills. An invoice comes in when it has been read. */""}
  const seen=new Set(),got=[];let all=false,by={},alone=false;// alone: the practice limit, as the engine has it now
  const limit=engineStatus().then((e)=>{alone=!!(e&&e.practice_limit)},()=>{});const wait=(ms)=>new Promise((ok)=>setTimeout(ok,ms));
  const look=async()=>{const ev=await api('/v1/engine/invoices',{bg:true}).catch(()=>null);for(const i of [...((ev&&ev.items)||[])].reverse())if(!seen.has(i.id)&&got.length<10&&wlLane(i,by)){seen.add(i.id);got.push(i)}};
  const make=!!fm.run;
  const feed=(async()=>{await limit;if(!make){const H=await wlSoft('/v1/home').catch(()=>null);by=Object.fromEntries(((H&&H.paid)||[]).filter((x)=>x.invoice_id).map((x)=>[x.invoice_id,x.by]));await look();if(!got.length)fm.bad=new Error(pwT('fail'));all=true;return}
    let on=true;const done=fm.run.then((r)=>{if(!r.filed.length)fm.bad=new Error(r.not_filed.length?r.not_filed[0].reason:pwT('fail'))},(e)=>{fm.bad=e}).finally(()=>{on=false});
    while(on&&!fm.shut){await look();await Promise.race([done,wait(600)])}if(!fm.shut&&!fm.bad){await look();if(!got.length)fm.bad=new Error(pwT('fail'))}all=true;if(!fm.shut)fm.run=null})().catch((e)=>{fm.bad=e;all=true});

  const seenTour=!!wlMarks().tour,name=o.name,fonts=Promise.all(['700 40px "Mona Sans"','500 20px "Mona Sans"'].map((f)=>document.fonts.load(f))).catch(()=>{}),day=(v)=>v?new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',year:'numeric'}).format(new Date(v+'T12:00:00')):'';
  const W=Object.fromEntries(['inv','to','no','date','due','total','pay','acc','test'].map((k)=>[k,pwT('p_'+k)]));
  ${/** One invoice on paper. The words in it are the supplier's: painted, never read as anything else. */""}
  const sheet=(i,big)=>{const f=(i.findings||[]),q=f.map((x)=>/"([^"]{12,})"/.exec(x.message||'')).find(Boolean),k=heldKey(i),lane=wlLane(i,by),point=lane!=='stop'?null:poBank(i)?'account':k==='w_dup'?'number':q&&(k==='w_pressure'||k==='w_text')?'quote':'amount';
    return Object.assign({point},pwPaper({id:i.id,vendor:String(i.vendor||i.id).slice(0,60),no:String(i.invoice_no||'').slice(0,30),date:day(i.issue_date),due:day(i.due_date),amount:maI(i),ending:i.account_ending||'',to:name.slice(0,44),point,quote:q?q[1].slice(0,150):''},W,big))};

  ${/* Who lies where at the end, and the words beside it. Every heading counts what is there. */""}
  const lanes=()=>{const L={stop:[],sign:[],pays:[]};for(const i of got)L[wlLane(i,by)].push(i);L.stop.sort((a,b)=>(poBank(b)?1:0)-(poBank(a)?1:0));L.sign.sort((a,b)=>(a.status==='paid'?1:0)-(b.status==='paid'?1:0)||toCents(b.total)-toCents(a.total));return L};
  const href=(i)=>'#/invoices/'+encodeURIComponent(i.id),open=(i)=>{if(wlHeld(i))wlMark('held');location.hash=href(i);close()};
  let L=null,lift=null;const secs={};
  const words=()=>{L=lanes();const paid=(k)=>L[k].length&&L[k].every((i)=>i.status==='paid'),sec=(k,kids)=>{if(!L[k].length)return null;return secs[k]=el('section','po-'+k,kids)},h=(w,k)=>el('h2','',pwT(w,{n:poN(L[k].length)}));
    const link=(i,cls,kids)=>{const a=el('a',cls,kids);a.href=href(i);a.onclick=(e)=>{if(e.metaKey||e.ctrlKey||e.shiftKey)return;e.preventDefault();open(i)};a.onpointerenter=a.onfocus=()=>{lift=i.id;wake()};a.onpointerleave=a.onblur=()=>{lift=null;wake()};return a};
    const first=L.sign.find((i)=>i.status!=='paid'),n=got.length,back=el('button','po-go',[pwT(seenTour?'back':'on'),ic('arrow-right')]);back.type='button';back.id='po-on';back.onclick=()=>{location.hash=seenTour?'#/welcome':'#/tour';close()};head.textContent=n===1?pwT('came1'):pwT('came',{n:poN1(n)});
    end.replaceChildren(...[head,sec('stop',[h('stop','stop'),el('ul','',poGroups(L.stop,poWhy).map(([why,xs])=>el('li','',xs.length===1?link(xs[0],'',why):el('details','',[el('summary','',[why+' ',el('b','num',String(xs.length))]),el('div','',xs.map((i)=>link(i,'',[el('span','',String(i.vendor||i.id)),el('span','num',maI(i))])))]))))]),
      sec('pays',[h(paid('pays')?'paid':alone?'pays':'can','pays'),el('p','',pwT(paid('pays')?'paid_p':alone?'pays_p':'can_p'))]),
      sec('sign',[h(paid('sign')?'signed':'sign','sign'),first?el('p','',pwT(!first.account_ending?'to0':L.sign.filter((i)=>i.status!=='paid').length>1?'to1':'to',{who:String(first.vendor||first.id),acc:first.account_ending})):null,el('div','po-acts',[back,first?link(first,'po-or',[ic('scan-face'),pwT('or',{amt:maI(first)})]):null].filter(Boolean))]),L.sign.length?null:secs.sign=el('section','po-sign',back)].filter(Boolean));end.hidden=false};
  const finish=()=>{skip.textContent=pwT('look');say.textContent='';say.classList.remove('on');for(const x of end.children)x.classList.add('on');for(const x of end.querySelectorAll('li'))x.classList.add('on');if([d,skip].includes(document.activeElement))head.focus({preventScroll:true})};

  ${/* The desk, in its own measure. Wide: the card above, the sheet to sign out from under it, the two piles beside it. Tall: the
     same picture in the upper half, the words under it. s: CSS pixels to one measure; (cx, cy): where its middle is on the screen. */""}
  const K=.5751,PW=.84,PH=PW*1.4145,mix=(a,b,x)=>a+(b-a)*x,cl=(x)=>Math.max(0,Math.min(1,x)),seg=(t,a,b)=>cl((t-a)/(b-a)),rnd=(i,n)=>((pwHash(i.id+n)%1000)/1000-.5);
  const frame=()=>{const w=innerWidth,h=innerHeight,wide=w>=1000&&h>=600&&w/h>=1.28;const side=!wide&&h<520&&w>h*1.3;d.classList.toggle('wide',wide);d.classList.toggle('side',side);if(side)return {wide,side,w,h,s:h/3.3,cx:w*.27,cy:h*.5,half:1.5};if(wide)return {wide,w,h,s:h/4,cx:w/2,cy:h/2,half:Math.min(w/h*2-.32,3.15)};const s=Math.min(w/3.3,h*.46/2.75);return {wide,w,h,s,cx:w/2,cy:h*.075+s*1.42,half:1.5}};
  let F=frame();
  const cardEnd=()=>F.wide?{w:1.9,x:0,y:1.14}:{w:1.36,x:0,y:.92};
  const place=(k,n,of,i)=>{const r=rnd(i,'z');if(F.wide){if(k==='sign')return n?{x:-.13*n,y:.12,rz:.055*n,z:.05-n*.01,s:1.42}:{x:0,y:-.02,rz:-.012,z:.16,s:1.5};
      const sc=1.24,sw=sc*PW,room=Math.max(0,F.half-1.12-sw),step=of>1?Math.min(.27,room/(of-1)):0,m=of-1-n,fan=of>1?m/(of-1):0;return {x:k==='stop'?-F.half+sw/2+m*step:F.half-room+m*step-sw/2+0,y:.88-fan*.13,rz:.045-fan*.085+r*.02,z:.02+m*.012,s:sc}}
    if(k==='sign')return n?{x:-.07*n,y:-.1,rz:.05*n,z:.05-n*.01,s:1.18}:{x:0,y:-.2,rz:-.012,z:.16,s:1.24};const m=of-1-n;return {x:(k==='stop'?-1:1)*1.1+(m-(of-1)/2)*.07,y:-.12-m*.03,rz:.05-(of>1?m/(of-1):0)*.09+r*.02,z:.02+m*.01,s:.84}};
  ${/* The hero of a pile lies on top, so it is put down last: n counts from the top. */""}
  const put=()=>{if(!F.wide){end.style.top=F.side?'':Math.round(F.cy+F.s*1.02)+'px';for(const x of Object.values(secs))for(const p of ['left','top','width'])x.style[p]='';return}end.style.top='';
    const X=(x)=>Math.round(F.cx+x*F.s),Y=(y)=>Math.round(F.cy-y*F.s),col=(F.half-.98)*F.s;for(const [k,l,t,w] of [['stop',X(-F.half),Y(-.08),col],['pays',X(F.half)-col,Y(-.08),col],['sign',X(-1.05),Y(-.98),2.1*F.s]]){const x=secs[k];if(x){x.style.left=Math.round(l)+'px';x.style.top=t+'px';x.style.width=Math.round(w)+'px'}}};
  const tell=(t)=>{if(say.textContent!==t){say.textContent=t;say.classList.remove('on');void say.offsetWidth;say.classList.toggle('on',!!t);say.classList.toggle('what',t===pwT('in'))}};
  ${/* While the ten are read: one line after another, each said once and the last one stays; what moves is the count under it (27 Dec 2026, the owner saw "invoices are coming" and "Purser is reading them" five times over). */""}
  const tally=el('p','po-tally',[...Array(10)].map(()=>el('i','')).concat(el('span','num','')));tally.setAttribute('aria-hidden','true');say.after(tally);let told=-1,since=-9;
  const tale=(sec)=>{const all=PO_W[NL?'nl':'en'].story;if(told<all.length-1&&sec-since>=4.4){since=sec;tell(all[++told])}};
  const count=(n,on)=>{tally.classList.toggle('on',on);[...tally.children].forEach((x,k)=>k<10?x.className=k<n?'on':'':x.textContent=pwT('of',{a:n,b:10}))};
  const cameN=()=>got.length===1?pwT('came1'):pwT('came',{n:poN1(got.length)});

  ${/* Less motion, or no good WebGL: the card, a line that says what is going on, and then the whole picture at once. */""}
  async function quiet(){d.classList.toggle('night',NIGHT);await fonts;const face=await pwCard(name,1498,945).catch(()=>null);if(fm.shut)return;const E=[];
    const lay=()=>{F=frame();put();const C=end.hidden?{w:F.wide?2.3:2.2,x:0,y:F.wide?.25:0}:cardEnd(),box=(c,x,y,w,h,r)=>{for(const [k,v] of [['left',F.cx+(x-w/2)*F.s],['top',F.cy-(y+h/2)*F.s],['width',w*F.s],['height',h*F.s]])c.style[k]=v.toFixed(1)+'px';c.style.transform='rotate('+(-r).toFixed(4)+'rad)'};
      for(const [c,q] of E)box(c,q().x,q().y,PW*q().s,PH*q().s,q().rz);if(face){box(face,C.x,C.y,C.w,C.w*.6308,0);face.style.borderRadius=(C.w*.05*F.s).toFixed(1)+'px'}};
    if(face){face.className='po-card';still.append(face)}onSize=lay;addEventListener('resize',onSize);lay();tell(pwT('in'));await wait(2800);if(fm.shut)return;for(let k=0;!all&&!fm.shut;k++){tale(k*.6);count(got.length,true);await Promise.race([feed,wait(600)])}count(10,false);await feed;if(fm.shut)return;if(fm.bad)return close();
    words();for(const k of ['stop','pays','sign'])[...L[k]].forEach((i,n)=>{const p=sheet(i);if(p.point){const x=p.c.getContext('2d'),[a,b,c,e]=p.ring;x.strokeStyle=NIGHT?'#ed4d24':'#c42f08';x.lineWidth=5;x.beginPath();x.ellipse(a*760,b*1075,c*760,e*1075,-.01,0,6.3);x.stroke()}p.c.className='po-paper';E.push([p.c,()=>place(k,n,L[k].length,i)])});
    E.sort((a,b)=>a[1]().z-b[1]().z);still.prepend(...E.map((x)=>x[0]));lay();finish()}

  let wake=()=>{};
  if(!calm)try{st=await pwStage(cv)}catch(e){st=null}if(fm.shut){if(st)st.end();return closed}
  if(!st){quiet().catch(()=>close());return closed}

  ${/* The stage. Every moving thing has keys on one clock; what is not known yet has none, so nothing plays ahead of the record. */""}
  await fonts;let face;try{const big=innerWidth>=700,c=await pwCard(name,big?2048:1024,big?1024:512,()=>fm.shut);if(c){await pwGap();if(!fm.shut)face=st.tex(c)}}catch(e){close()}if(fm.shut){return closed}await pwGap();
  let ratio=Math.min(devicePixelRatio||1,2),t0=performance.now(),last=0,slow=0,T={},hero=null,ended=false,busy=1e9;const things=[],mouse={x:0,y:0,tx:0,ty:0};
  const COL={nightA:[.020,.045,.072],nightB:[.070,.135,.190],dayA:[.915,.937,.943],dayB:[.735,.785,.803]},LAY=4;
  const card=pwThing({x:0,y:.12,z:.5,rx:.34,ry:-1.45,sweep:-1.1,w:F.wide?1.9:1.7});card.go(0,2.4,{ry:0,rx:0,sweep:.25},{e:'out5'});const cardHome=()=>{const C=cardEnd();card.keys.length=1;card.p.w=F.wide?1.9:1.7;card.go(LAY,1.5,{x:C.x,y:C.y,z:.42,w:C.w,sweep:.75})};cardHome();
  onSize=()=>{F=frame();st.size(F.w,F.h,ratio);cardHome();if(T.sort)sorted();put();wake()};addEventListener('resize',onSize);st.size(F.w,F.h,ratio);
  const heap=(i,n)=>({x:(F.wide?1.95:0)+rnd(i,'x')*(F.wide?.9:1.1),y:(F.wide?-.2:F.side?-.5:-1.25)+rnd(i,'y')*.35,z:.01+n*.006,rx:0,ry:0,rz:rnd(i,'r')*.5,k:.12+.08*rnd(i,'k'),ka:1.2+rnd(i,'k'),s:F.wide||F.side?1.05:1.3});
  ${/* One sheet is printed at a time, from the moment the card stands still, and goes to the graphics card two frames later: no
     frame does the work of two. */""}
  let nextLand=LAY+.6,rest=0,turn=null;
  const arrive=(t)=>{if(t<1.2||(rest=(rest+1)%2))return;const l=things[things.length-1];if(l&&!l.tx){l.tx=st.tex(l.p.c);return}if(things.length<got.length){const i=got[things.length],n=things.length,p=sheet(i),a=Math.max(t+.05,nextLand),h=heap(i,n);nextLand=a+.24;const th=pwThing({x:(n%2?1:-1)*(F.wide?F.half+1.6:3),y:h.y-.5,z:2.2,rx:.85,ry:rnd(i,'x')*1.3,rz:h.rz*3,k:1,ka:rnd(i,'k')*3,s:h.s});th.go(a,1.05,h,{e:'out',bend:.45});things.push({i,n,th,a,p,tx:null,hv:0})}};
  ${/* All are in: the one with the changed account first, from close by; then each to its place. */""}
  const plan=(t)=>{turn=null;words();const landed=Math.max(t,nextLand+1.0);hero=things.find((x)=>x.i===L.stop[0])||null;T.came=landed-.5;
    if(hero){T.dive=landed+.5;T.near=T.dive+1.5;T.ring=T.near+1.5;T.hit=T.ring+.75;T.file=T.hit+1.3;T.so=T.file+1.1;T.back=T.so+1.5;hero.th.go(T.dive-.1,1.2,{x:F.wide?-1.3:0,y:F.wide?-.2:-2.9,z:.55,rz:.035,k:.05,ka:.4});hero.up=T.dive+.35;T.sort=T.back+.5}else T.sort=landed+.6;sorted()};
  const sorted=()=>{let t=T.sort;const rows=[...L.stop.slice(1).reverse().map((i)=>['stop',i]),...L.stop.slice(0,1).map((i)=>['stop',i]),...L.pays.slice().reverse().map((i)=>['pays',i]),...L.sign.slice().reverse().map((i)=>['sign',i])];
    for(const [k,i] of rows){const x=things.find((y)=>y.i===i),n=L[k].indexOf(i),to=place(k,n,L[k].length,i),isHero=x===hero;x.th.keys.length=isHero?2:1;x.k=k;
      if(!isHero)x.th.go(t,.36,{z:.62+n*.02,rz:to.rz*.5,k:.1},{e:'out'});x.th.go(t+(isHero?0:.3),.85,Object.assign({rx:0,ry:0,k:.06+.05*rnd(i,'k'),ka:1.3},to),{e:'io',arc:.1,bend:.2});x.at=t+(isHero?.8:1.05);x.up=x.up||t;t+=k==='sign'?.42:.3}
    T.end=t+1.2};

  const camera=(t)=>{const dE=F.h/(F.s*K),out=1-pwE.io(seg(t,LAY-.1,LAY+1.6)),TX=3.4777,as=F.w/F.h,dI=Math.max(F.wide||F.side?4.3:0,1.7/((F.side?.46:.86)*K*as)+.5),d0=mix(dE,dI,out);
    const z=hero&&T.dive?pwE.io(seg(t,T.dive,T.near))*(1-pwE.io(seg(t,T.back,T.back+1.7))):0,home=[(F.cx/F.w)*2-1,1-(F.cy/F.h)*2],sx=mouse.x*.035*(1-z),sy=mouse.y*.03*(1-z);
    const base=[mix(home[0],F.side?home[0]:0,out),mix(home[1],F.wide||F.side?0:.12,out)];if(!z)return {fov:.56,at:[0,0,0],eye:[sx*d0,(-.05*(1-out)+sy)*d0,d0],shift:base,bg:COL.nightA};
    const q=hero.th.at(T.near),P=st.on(q,PW*q.s,PH*q.s,hero.p.ring[0],hero.p.ring[1]),near=Math.min(F.w*(F.wide?.40:F.side?.38:F.h<720?.64:.86)/(hero.p.ring[2]*2*q.s*PW),F.h*1.9/(q.s*PW)),dM=F.h/(near*K)+P[2],dd=Math.exp(mix(Math.log(d0),Math.log(dM*mix(1.05,.97,seg(t,T.near,T.back))),z)),goal=F.wide?[.44,-.02]:F.side?[-.5,0]:[0,F.h<720?.68:.56];
    const wideAt=[base[0]+P[0]*TX/(as*d0),base[1]+P[1]*TX/d0],n=[mix(wideAt[0],goal[0],z),mix(wideAt[1],goal[1],z)],a=[P[0]*z,P[1]*z];
    return {fov:.56,at:[a[0],a[1],P[2]*z],eye:[a[0]+(.05*z+sx)*dd,a[1]+(mix(-.05,-.14,z)+sy)*dd,dd+0],shift:[n[0]-(P[0]-a[0])*TX/(as*dd),n[1]-(P[1]-a[1])*TX/dd],bg:COL.nightA}};
  ${/* While the ten are read (28 Dec 2026, the owner: "upgrade the welcome vid"): the one being read comes out of the pile, a line of
     light goes over it, and beside it stands what was read there, each line as the light passes it. Then the next. Only what
     the record holds; whether something is wrong with it is told later, when all ten are in. */""}
  const PER=3.4,HOLD=make?LAY+1+PER*2:0;
  const reading=(t)=>{if(T.came||t<=LAY+1)return turn=null;const n=Math.floor((t-LAY-1)/PER);if(!turn||turn.n!==n){const lie=things.filter((y)=>y.tx&&t>y.a+1.25&&(!turn||y!==turn.x));if(!lie.length)return turn=null;turn={n,x:lie[(n*3)%lie.length]}}turn.u=(t-LAY-1)/PER-n;turn.scan=mix(-.02,1.05,cl((turn.u-.16)/.56));return turn};
  const reads=(x,q,t)=>{const r=turn&&turn.x===x?turn:null,to=r?pwE.io(Math.min(1,r.u/.2,(1-r.u)/.16)):0;${/* By the clock, not by the frame: a slow screen shows it as fast. */""}x.rd=(x.rd||0)+(to-(x.rd||0))*(1-Math.exp(-Math.min(.5,t-(x.rt||t))*14));x.rt=t;if(x.rd<.002)return;const k=x.rd;if(F.wide){q.x=mix(q.x,-2.02,k);q.y=mix(q.y,.3,k);q.s=mix(q.s,1.72,k);q.rz=mix(q.rz,.02,k);q.k*=1-.6*k}else{q.y+=k*.16;q.rz*=1-.75*k;q.s*=1+.12*k}q.z+=k*.42;q.rx-=k*.05;if(r)q.scan=r.scan};
  const ROWS=[['p_from',.10,(i)=>String(i.vendor||'').slice(0,40)],['p_due',.31,(i)=>day(i.due_date)],['p_total',.50,(i)=>maI(i)],['p_acc',.71,(i)=>i.account_ending||'']],facts=el('dl','po-read');facts.setAttribute('aria-hidden','true');say.before(facts);
  const show=(t)=>{const r=reading(t),on=!!r&&r.u<.9&&r.x.rd>.8;facts.classList.toggle('on',on);if(!r)return;if(facts.of!==r.n){facts.of=r.n;facts.replaceChildren(...ROWS.map(([k,,v])=>[k,v(r.x.i)]).filter(([,v])=>v).map(([k,v])=>el('div','r-'+k,[el('dt','',pwT(k)),el('dd','',[v,ic('check')])])));facts.at=ROWS.filter(([,,v])=>v(r.x.i)).map((x)=>x[1])}
    if(F.wide){const C=cardEnd();facts.style.left=Math.round(F.cx-.98*F.s)+'px';facts.style.width=Math.round(1.96*F.s)+'px';facts.style.top=Math.round(F.cy-(C.y-C.w*.3154-.16)*F.s)+'px'}else facts.removeAttribute('style');[...facts.children].forEach((x,n)=>x.classList.toggle('in',r.scan>facts.at[n]))};
  const draw=(t)=>{const cam=camera(t),k=pwE.io(seg(t,LAY-.1,LAY+1.6)),dy=NIGHT?0:pwE.io(seg(t,LAY-.1,LAY+1.7)),ink=NIGHT?[0,.008,.016]:[.05,.11,.16],str=NIGHT?1.05:mix(.9,.60,dy);
    const hz=hero&&T.dive?pwE.io(seg(t,T.dive,T.near))*(1-pwE.io(seg(t,T.back,T.back+1.7))):0,hp=hz?hero.th.at(T.near):{x:0,y:0};st.begin(cam,[mix(mix(-1.2,-.5,k),hp.x-.5,hz),mix(mix(1.3,1.0,k),hp.y+.7,hz),mix(4.2,4.6,k),mix(2.1,NIGHT?4.6:3.4,k)],dy);st.desk(COL);
    const c=card.at(t),sw=mouse.x*.35;c.sweep+=sw+.05*Math.sin(t*.7)*(ended?0:1);c.ry+=mouse.x*.05*k;c.rx+=-mouse.y*.04*k;
    const rows=things.filter((x)=>x.tx&&t>x.a).map((x)=>{const q=x.th.at(t);q.z+=x.hv*.16;reads(x,q,t);q.ring=x.p.ring;q.ringC=NIGHT?[.93,.30,.14]:[.77,.18,.03];q.ringP=!x.p.point?0:pwE.sine(x===hero?seg(t,T.ring,T.ring+.5):T.end?seg(t,x.at-.1,x.at+.4):0);
      if(x===hero&&T.dive)q.scan=t<T.ring?mix(.30,.705,pwE.sine(seg(t,T.near-.5,T.ring-.35))):-1;else if(T.sort&&x.up)q.scan=mix(-.02,1.05,seg(t,x.up+.08,x.up+.6));if(q.scan<=.301&&x===hero)q.scan=-1;return {x,q,z:q.z}});
    rows.push({c,z:c.z});rows.sort((a,b)=>a.z-b.z);
    for(const r of rows){if(r.c){const w=c.w,h=w*.6308;st.shadow(c,w,h,mix(-.6,.03,k),k*str*1.15,ink);st.card(c,face,w,h,2048,1024)}else{const s=r.q.s;st.shadow(r.q,PW*s,PH*s,Math.max(0,Math.min(r.q.z-.004,.03)),str,ink);st.paper(r.q,r.x===hero&&hero.big&&t<T.back+1.7?hero.big:r.x.tx,PW*s,PH*s)}}
    return {dy,rows}};

  ${/* The words, when their moment comes: each is set once. */""}
  const near=()=>{const b=poBank(hero.i);asks.replaceChildren(...(b?[el('p','k1',pwT('asks')),el('b','k1',b.a),el('p','k2',pwT('file')),el('b','k2',b.b)]:[el('h2','k1',heldWhy(hero.i)+'.')]),el('p','po-red k3',pwT('so')))};
  const on=(q,v)=>{for(const x of asks.querySelectorAll(q))x.classList.toggle('on',v)};
  const cues=(t)=>{if(t<.9)return;d.classList.toggle('night',NIGHT||t<LAY+.75);
    if(!T.came||t<T.came){if(t<LAY-.1)return tell(pwT('in'));if(t<LAY+.7)return tell('');tale(t-LAY-.7);if(make||!all)count(things.length,true);show(t);return}count(10,false);facts.classList.remove('on');if(!ended&&t<(T.dive||T.sort)+.2)tell(cameN());else tell('');
    if(hero){if(!asks.firstChild)near();d.classList.toggle('near',t>T.dive+.7&&t<T.back+.6);on('.k1',t>T.hit-.3&&t<T.back);on('.k2',t>T.file&&t<T.back);on('.k3',t>T.so&&t<T.back)}
    ${/* A heading comes when the last sheet of its pile lies there; on a phone, where the paper crosses the words, when all of it does. */""}
    const lies=(ks)=>Math.max(...ks.flatMap((k)=>L[k]).map((i)=>things.find((x)=>x.i===i).at));['stop','pays','sign'].forEach((k,n)=>{if(!secs[k]||!L[k].length)return;const a=F.wide?lies([k])-.15:lies(['stop','pays','sign'])-.1+n*.16;secs[k].classList.toggle('on',t>a);if(k==='stop')[...secs[k].querySelectorAll('li')].forEach((li,m)=>li.classList.toggle('on',t>a+.12+m*.09))});
    if(!ended&&t>T.end){ended=true;finish();busy=t+1.5}};
  const hit=(e)=>{if(!ended)return null;const q=[...lastRows].reverse();for(const r of q){const w=r.c?c0(r).w:PW*r.q.s,h=r.c?w*.6308:PH*r.q.s,P=[[0,0],[1,0],[1,1],[0,1]].map(([u,v])=>st.at(st.on(r.c||r.q,w,h,u,v)));let inn=true;for(let k=0;k<4;k++){const a=P[k],b=P[(k+1)%4];if((b[0]-a[0])*(e.clientY-a[1])-(b[1]-a[1])*(e.clientX-a[0])<0)inn=false}if(inn)return r.x||null}return null};
  const c0=(r)=>r.c;let lastRows=[];
  cv.onpointermove=d.onpointermove=(e)=>{if(e.pointerType==='touch')return;mouse.tx=e.clientX/F.w*2-1;mouse.ty=1-e.clientY/F.h*2;if(e.target===cv){const x=hit(e);lift=x?x.i.id:null;cv.style.cursor=x?'pointer':''}wake()};
  cv.onclick=(e)=>{const x=hit(e);if(x)open(x.i)};
  const step=(now)=>{raf=0;if(fm.shut)return;const t=(now-t0)/1000,dt=Math.min(.1,Math.max(0,t-last));last=t;
    ${/* The desk is only as sharp as the machine can keep up with: eight slow frames in a row and it draws fewer pixels. */""}
    if(t>1.5&&!document.hidden){slow=dt>.024?slow+1:Math.max(0,slow-1);if(slow>7&&ratio>.8){ratio=Math.max(.8,ratio*.8);st.size(F.w,F.h,ratio);slow=-20}}
    if(fm.bad){close();return}
    arrive(t);if(all&&!T.came&&t>LAY+.3&&t>HOLD&&things.length===got.length&&things.every((x)=>x.tx))plan(t);if(hero&&!hero.big&&t>T.dive-.35){if(hero.fine){hero.big=st.tex(hero.fine);hero.fine=null}else hero.fine=sheet(hero.i,true).c}if(T.came&&!put.done){put();put.done=true}
    const e=1-Math.exp(-dt*7);let move=0;for(const a of ['x','y']){const g=mouse['t'+a]-mouse[a];mouse[a]+=g*e;move+=Math.abs(g)}for(const x of things){const g=(ended&&lift===x.i.id?1:0)-x.hv;x.hv+=g*(1-Math.exp(-dt*12));move+=Math.abs(g)}
    lastRows=draw(t).rows;cues(t);if(!ended||t<busy||move>.004)raf=requestAnimationFrame(step)};
  wake=()=>{if(!raf&&!fm.shut){last=(performance.now()-t0)/1000;raf=requestAnimationFrame(step)}};
  ${/* The canvas comes in with its first frame, so nothing black stands there before. */""}
  t0=performance.now();raf=requestAnimationFrame((now)=>{step(now);if(!fm.shut)d.prepend(cv)});
  await closed}
`;

export const OPENING_CSS = `
${/* --- The first minute of a pilot (./consoleOpening.ts): the whole screen, night first, then the day --------------------------- */""}
dialog#opening { position: fixed; inset: 0; width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; overflow: hidden; border: 0 !important; border-radius: 0 !important; background: #dfe8ea !important; color: #0b1c2c !important; font-family: var(--face); animation: po-in .4s both; } dialog#opening.night { background: #050c14 !important; color: #eef4f6 !important; } dialog#opening::backdrop { background: #050c14; } dialog#opening.out { opacity: 0; transition: opacity .12s; }
@keyframes po-in { from { opacity: 0; } to { opacity: 1; } }
.po-cv { position: absolute; inset: 0; width: 100%; height: 100%; display: block; animation: po-in .5s both; }
.po-say, .po-asks > *, .po-end > section, .po-end li { opacity: 0; transform: translateY(14px); transition: opacity .3s, transform .5s cubic-bezier(.2, .7, .2, 1); } .po-say { transition: none; } .po .on { opacity: 1; transform: none; } .po-say.on { animation: po-up .5s cubic-bezier(.2, .7, .2, 1) both; } @keyframes po-up { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
:root .po .po-say.what { font-size: clamp(25px, 2.7vw, 42px); line-height: 1.16; letter-spacing: -.03em; } :root .po .po-say { position: absolute; left: 24px; right: 24px; bottom: 7vh; margin: 0; text-align: center; font-size: clamp(34px, 4.6vw, 68px); line-height: 1.04; font-weight: 720; font-stretch: 112%; letter-spacing: -.04em; text-wrap: balance; pointer-events: none; color: inherit; }
:root .po .po-skip { cursor: pointer; position: absolute; top: 14px; right: 16px; min-height: 48px; padding: 0 20px; border: 1.5px solid currentColor !important; border-radius: 11px; background: rgba(255, 255, 255, .5); box-shadow: none; color: inherit; font: 620 17px/1 var(--face); transition: background-color .3s; } :root .po.near .po-skip { background: #e6edee; } :root .po.near.night .po-skip { background: #0b1826; } :root .po.night:not(.near) .po-skip { background: rgba(5, 12, 20, .45); } :root .po .po-skip:hover { background: #0b1c2c; color: #eef3f4; } :root .po.night .po-skip:hover { background: #eef3f4; color: #07121d; }
:root .po .po-say { bottom: calc(7vh + 54px); } :root .po .po-tally { position: absolute; left: 0; right: 0; bottom: 7vh; display: flex; justify-content: center; align-items: center; gap: 9px; margin: 0; color: inherit; opacity: 0; transition: opacity .4s; pointer-events: none; } .po-tally i { width: 22px; height: 5px; border-radius: 3px; background: currentColor; opacity: .22; transition: opacity .5s; } .po-tally i.on { opacity: 1; background: #2cc9b0; } .po-tally .num { margin-left: 10px; min-width: 76px; font-size: 18px; font-weight: 640; } .po.side .po-tally { left: 54% !important; justify-content: flex-start; bottom: 24px !important; } :root .po .po-tally.on { opacity: 1; } :root .po.near .po-tally { opacity: 0; }
.po-read { position: absolute; margin: 0; display: grid; gap: 2px; opacity: 0; transition: opacity .25s; pointer-events: none; } .po-read.on { opacity: 1; } .po-read div { display: grid; grid-template-columns: minmax(92px, .5fr) minmax(0, 1fr); align-items: baseline; gap: 14px; padding: 9px 0; opacity: 0; transform: translateX(-10px); transition: opacity .25s, transform .35s cubic-bezier(.2, .7, .2, 1); } .po-read .in { opacity: 1; transform: none; } .po-read dt { font-size: clamp(14px, 1.05vw, 18px); opacity: .7; } .po-read dd { display: flex; align-items: center; gap: 10px; margin: 0; font-size: clamp(17px, 1.45vw, 26px); font-weight: 660; letter-spacing: -.02em; } .po-read dd .ic { flex: none; margin-left: auto; width: 1.15em; height: 1.15em; color: #007f78; } .po.night .po-read dd .ic { color: #2cc9b0; } .po-read dd svg { display: block; width: 100%; height: 100%; }
@media (max-width: 480px) { :root .po:not(.side) .po-tally { gap: 6px; } .po:not(.side) .po-tally i { width: 17px; } .po:not(.side) .po-tally .num { min-width: 64px; margin-left: 6px; font-size: 16px; } }
.po:not(.wide) .po-read { left: 24px; right: 24px; bottom: 2.4vh; display: flex; justify-content: center; gap: 0 16px; } .po:not(.wide) .po-read div { display: block; padding: 0; } .po:not(.wide) .po-read :is(dt, .ic, .r-p_due) { display: none; } .po:not(.wide) .po-read .r-p_due { display: none; } .po:not(.wide) .po-read dd { font-size: 16px; white-space: nowrap; } .po.side .po-read { display: none; }
:root .po .po-acts { display: flex; flex-direction: column; align-items: center; gap: 4px; } :root .po .po-or { display: inline-flex; align-items: center; gap: 9px; min-height: 48px; padding: 0 14px; color: inherit; font: 620 17px/1.2 var(--face); text-underline-offset: 5px; text-decoration-thickness: 1px; } .po-or svg { width: 20px; height: 20px; }
.po :focus-visible { outline: 3px solid #007f78 !important; outline-offset: 3px; border-radius: 8px; } .po.night :focus-visible { outline-color: #3fd0bf !important; } dialog#opening:focus-visible, .po h1:focus-visible { outline: none !important; }
.po-asks { position: absolute; left: 24px; right: 24px; bottom: 6vh; pointer-events: none; } :root .po .po-asks :is(p, b, h2) { display: block; margin: 0; color: inherit; font-stretch: 112%; letter-spacing: -.03em; } :root .po .po-asks p { font-size: clamp(22px, 2.5vw, 36px); line-height: 1.15; font-weight: 640; } :root .po .po-asks b { font-size: clamp(76px, 10.5vw, 160px); line-height: 1; font-weight: 740; letter-spacing: -.045em; font-variant-numeric: normal !important; font-feature-settings: normal !important; margin-bottom: 14px; } :root .po .po-asks h2 { font-size: clamp(36px, 4.4vw, 64px); line-height: 1.04; font-weight: 720; margin-bottom: 20px; } :root .po :is(.po-red, .po-stop h2) { color: #c42f08 !important; } :root .po.night :is(.po-red, .po-stop h2) { color: #ff7a52 !important; }
.po.wide .po-asks { left: max(56px, 5vw); right: auto; width: 40vw; top: 50%; bottom: auto; transform: translateY(-50%); }
.po.side :is(.po-say, .po-asks) { left: 54% !important; right: 20px; text-align: left !important; bottom: auto !important; top: 50%; translate: 0 -50%; } .po.side .po-asks { top: 0; bottom: 0 !important; right: 0; translate: none; padding: 0 20px 0 28px; display: grid; align-content: center; background: transparent; transition: background-color .3s; } .po.side.near .po-asks { background: #e6edee; } .po.side.near.night .po-asks { background: #0b1826; } .po.side .po-skip { z-index: 1; } :root .po.side .po-say { font-size: 34px; } :root .po.side .po-asks b { font-size: 68px; margin-bottom: 6px; } .po.side .po-end { left: 54%; top: 60px; gap: 8px; } .po.side .po-end li:nth-child(n+2) { display: none; } :root .po.side .po-end h2 { font-size: 21px; } :root .po.side .po-end :is(p, li a, summary) { font-size: 16px; } .po.side .po-end ul { margin: 0; } :root .po.side .po-go { min-height: 50px; margin-top: 8px; }
${/* The end: three headings where the paper lies, and one button. */""}
.po-end { position: absolute; left: 20px; right: 20px; bottom: 0; display: flex; flex-direction: column; gap: 18px; padding-bottom: max(18px, env(safe-area-inset-bottom)); } .po-end[hidden] { display: none; }
:root .po .po-end h2 { margin: 0; font-size: 25px; line-height: 1.12; font-weight: 710; font-stretch: 110%; letter-spacing: -.03em; color: inherit; } :root .po .po-end p { margin: 5px 0 0; font-size: 17px; line-height: 1.4; color: inherit; text-wrap: balance; } .po-end ul { list-style: none; margin: 5px 0 0; padding: 0; } .po-end li { transform: none; } :root .po .po-end li a { display: block; padding: 3px 0; font-size: 17px; line-height: 1.35; color: inherit; text-decoration: none; } :root .po .po-end li a:hover { text-decoration: underline; text-underline-offset: 4px; }
.po-end details { position: relative; } :root .po .po-end summary { display: block; width: fit-content; min-height: 0; padding: 3px 0; font-size: 17px; line-height: 1.35; font-weight: 400 !important; letter-spacing: normal; color: inherit; list-style: none; cursor: pointer; text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 4px; } .po-end summary::-webkit-details-marker, .po-end summary::marker, .po-end summary::before { content: none; display: none; } .po-end summary b { margin-left: 4px; font-weight: 720; } .po-end details[open] { z-index: 2; } .po-end details > div { position: absolute; left: -14px; top: calc(100% + 4px); min-width: 280px; padding: 8px 14px; border-radius: 10px; background: #fff; box-shadow: 0 1px 2px rgba(5, 25, 35, .22), 0 14px 26px -10px rgba(5, 25, 35, .34); } .po.night .po-end details > div { background: #132536; } :root .po .po-end details a { display: flex; justify-content: space-between; gap: 20px; padding: 9px 0; }
.po .po-sign { margin-top: auto; } :root .po .po-go { border: 0; box-sizing: border-box; cursor: pointer; display: flex; width: 100%; min-height: 60px; margin-top: 14px; padding: 0 28px; justify-content: center; align-items: center; gap: 12px; border-radius: 12px; background: #0b1c2c; color: #eef3f4; font: 660 20px/1 var(--face); text-decoration: none; box-shadow: 0 1px 2px rgba(5, 25, 35, .3), 0 14px 30px -12px rgba(5, 25, 35, .55); transition: transform .16s; } :root .po .po-go:hover { transform: translateY(-1px); } :root .po .po-go:active { transform: scale(.985); } :root .po.night .po-go { background: #eef3f4; color: #07121d; } .po .po-go svg { width: 22px; height: 22px; }
.po.wide .po-end { left: 0; right: 0; top: 0; padding: 0; pointer-events: none; } .po.wide .po-end > section { position: absolute; margin: 0; pointer-events: auto; } :root .po.wide .po-end h2 { font-size: clamp(25px, 2.3vw, 40px); } :root .po.wide .po-end :is(p, li a, summary) { font-size: clamp(17px, 1.15vw, 22px); } .po.wide .po-sign { text-align: center; } :root .po.wide .po-go { width: auto; display: inline-flex; min-width: 260px; }
@media (max-width: 999px) and (max-height: 779px) { .po-end li:nth-child(n+2) { display: none; } .po-end { gap: 12px; } :root .po .po-end h2 { font-size: 22px; } }
.po-still > * { position: absolute; } .po-paper { box-shadow: 0 1px 2px rgba(5, 25, 35, .22), 0 14px 26px -10px rgba(5, 25, 35, .34); } .po-card { box-shadow: 0 1px 2px rgba(5, 25, 35, .22), 0 14px 26px -10px rgba(5, 25, 35, .34); }
@media (prefers-reduced-motion: reduce) { dialog#opening, .po-say.on { animation: none; } .po-asks > *, .po-end > section, .po-end li, .po .po-go { transition: none; transform: none; } }
`;

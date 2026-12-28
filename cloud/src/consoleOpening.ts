// The first minute of a pilot (24 Dec 2026, the owner about the page before it: "this design looks horrible"). The key goes in
// and the firm is in; no firm's name is in the film. A story in five parts (28 Dec 2026, Max: "it is too simple, share the vision, and then a real thank you
// and a clear start"): it is night and invoices bury the company's white card; the light comes on and Purser reads them; one that
// asks for the wrong account is looked at from close by; every sheet goes to its place, stopped, to sign, or Purser's to pay;
// then the desk is empty, and Max says why Purser exists, says thank you, and there is one button: start.
// Nothing to type; "Skip" always in sight, and it leads to the thank-you, so nobody misses where to start.
//
//   openingView    the film. Where the portal is served in parts it is a file of its own, asked for when a key opens the company:
//                  the sign-in page never carries it. Until it is in, the first picture stands (pwPlay); if it does not come,
//                  the Welcome page goes on without it.
//   pwOpening()    plays it over the whole page; resolves when it closes.
//
// The ten are examples (./consoleExamples.ts, since 28 Dec 2026), and the film says so: it makes nothing, reads no record and
// asks the server for nothing. Where each sheet goes is still decided by the page's own rule for real ones (wlLane, ./consoleWelcome.ts).
//
// Two ways to draw it: ./openingStage.ts (WebGL), or, for a person who asked for less motion and where there is no good WebGL,
// the last picture with the page's own elements.

export const OPENING_WORDS = {
  en: {
    n: ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"], label: "How Purser works", skip: "Skip the film", again: "Play the first minute again", in: "Welcome to Purser.",
    story: ["Invoices keep coming.", "Somebody has to check them. Often in the evening.", "And one wrong account number is enough."], dawn: "Purser does that work for you.", read: ["It reads every invoice.", "Its own code checks every payment."],
    came: "Some of these ten have a trap in them.", asks: "It asks for account", file: "On file is", so: "So Purser stops it.", stop: "Purser stops {n}", sign: "You sign {n}", pays: "Purser pays {n}", stop_p: "Something is wrong, and you see why.", pays_p: "Small amounts, every check passed.", sign_p: "Larger amounts wait for you.", next: "Go on",
    v1: "I want paying bills to be safe and easy. For every company.", v2: "Big companies have a whole team for it. You should not need one.",
    ty: "Thank you.", ty_p: "You are one of the first to try Purser. I build it on my own, so your honest opinion helps me more than anything.", ty_p2: "The film was an example. Nothing is made or paid until you ask for it, and it is all test money.", start: "Start", on: "Show me around first",
    p_inv: "Invoice", p_to: "To", p_no: "Number", p_date: "Date", p_due: "Due", p_total: "Total", p_pay: "Pay to", p_acc: "Account ending", p_test: "Test money", p_from: "From",
  },
  nl: {
    n: ["Geen", "Eén", "Twee", "Drie", "Vier", "Vijf", "Zes", "Zeven", "Acht", "Negen", "Tien"], label: "Zo werkt Purser", skip: "Film overslaan", again: "Speel de eerste minuut opnieuw af", in: "Welkom bij Purser.",
    story: ["Facturen blijven komen.", "Iemand moet ze controleren. Vaak in de avond.", "En één verkeerd rekeningnummer is genoeg."], dawn: "Purser neemt dat werk over.", read: ["Het leest elke factuur.", "De eigen code controleert elke betaling."],
    came: "In een paar van deze tien zit een valstrik.", asks: "Deze vraagt om rekening", file: "Bekend is", so: "Dus houdt Purser hem tegen.", stop: "Purser houdt er {n} tegen", sign: "Jij tekent er {n}", pays: "Purser betaalt er {n}", stop_p: "Er klopt iets niet, en je ziet waarom.", pays_p: "Kleine bedragen, alles klopt.", sign_p: "Grotere bedragen wachten op jou.", next: "Verder",
    v1: "Ik wil dat facturen betalen veilig en makkelijk is. Voor elk bedrijf.", v2: "Grote bedrijven hebben er een heel team voor. Jij zou dat niet nodig moeten hebben.",
    ty: "Dank je wel.", ty_p: "Jullie zijn een van de eersten die Purser proberen. Ik bouw het in mijn eentje, dus je eerlijke mening helpt me meer dan wat ook.", ty_p2: "De film was een voorbeeld. Er wordt niets gemaakt of betaald tot jij erom vraagt, en alles is testgeld.", start: "Start", on: "Laat me eerst rondkijken",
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
const poN=(n)=>{const w=PO_W[NL?'nl':'en'].n[n];return w?w.toLowerCase():String(n)};
${/** The two account endings a check compared: what the invoice asks for, and what is on file. Null when that is not why it was stopped. */""}
const poBank=(i)=>{const s=(i.findings||[]).flatMap((f)=>f.signals||[]).find((x)=>x.code==='bank_details_changed'),e=(v)=>(/([A-Z0-9]{4})(?:\s|$)/.exec(String(v||'').replace(/^.*\.\.\./,''))||[])[1],a=s&&e(s.asked),b=s&&e(s.on_file);return a&&b&&a!==b?{a,b}:null};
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
${/** Plays the first minute. One at a time. */""}
function pwOpening(){return PO||(PO=pwPlay().finally(()=>{PO=null}))}
${/** From Help, once more. Where there is no film, the first steps. */""}
function playAgain(){if(!ME)return;if(PO_OFF)return go('#/welcome');pwOpening().then(()=>{if(PO_OFF)go('#/welcome')})}
${/** The film itself (openingView): where the portal is served in parts, a file of its own, and then this brings it (docs/portal-parts.md). */ ""}
const pwFilm=(name)=>typeof partsOf==='function'?partsOf(name).then(()=>PART_VIEW[name]):Promise.resolve(openingView);
${/** The first picture, which is there at once: the night, one sentence and Skip. The film goes on in the same window when it is in; without it the page under it is the page. */""}
async function pwPlay(){
  const calm=WL_CALM(),say=el('p','po-say what on',poS('in')),skip=el('button','po-skip',poS('skip')),d=el('dialog','po',[say,skip]);if(!calm||matchMedia('(prefers-color-scheme: dark)').matches)d.classList.add('night');
  say.setAttribute('role','status');d.id='opening';d.setAttribute('aria-label',poS('label'));skip.type='button';
  let over=()=>{};const closed=new Promise((ok)=>{over=ok}),fm={d,say,skip,calm,closed,shut:false,end(){}};
  const close=fm.close=()=>{if(fm.shut)return;fm.shut=true;removeEventListener('hashchange',away);fm.end();const gone=()=>{d.close();d.remove();over()};if(calm)gone();else{d.classList.add('out');setTimeout(gone,120)}};
  const away=()=>{if(!/^#\/(?:welcome|tour|start|sign-in)?(?:$|\?)/.test(location.hash))close()};addEventListener('hashchange',away);
  skip.onclick=close;d.oncancel=(e)=>{e.preventDefault();close()};
  document.body.append(d);d.tabIndex=-1;d.showModal();d.focus({preventScroll:true});wlMark('opened');
  const film=pwFilm('openingView');film.catch(()=>{});
  try{const play=await Promise.race([film,closed,new Promise((ok,no)=>setTimeout(()=>no(new Error('late')),12000))]);if(play&&!fm.shut)await play(fm)}catch(e){PO_OFF=true;close()}
  await closed}

${/** The film. Its name ends in View and route() names it: so it comes in a file of its own, never with the sign-in. */ ""}
async function openingView(fm){
  const {d,say,skip,calm,close,closed}=fm,NIGHT=matchMedia('(prefers-color-scheme: dark)').matches,cv=el('canvas','po-cv'),still=el('div','po-still'),asks=el('div','po-asks'),head=el('h1','vh'),end=el('div','po-end');
  cv.setAttribute('aria-hidden','true');still.setAttribute('aria-hidden','true');head.tabIndex=-1;end.hidden=true;d.prepend(still);say.after(asks,end);
  let st=null,raf=0,onSize=()=>{};fm.end=()=>{cancelAnimationFrame(raf);removeEventListener('resize',onSize);if(st)st.end()};

  ${/* The ten examples: shown, never sent. */""}
  const got=pxItems(),by={},wait=(ms)=>new Promise((ok)=>setTimeout(ok,ms)),STORY=PO_W[NL?'nl':'en'].story;

  const name=wlp('co_ph'),fonts=Promise.all(['700 40px "Mona Sans"','500 20px "Mona Sans"'].map((f)=>document.fonts.load(f))).catch(()=>{}),day=(v)=>v?new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',year:'numeric'}).format(new Date(v+'T12:00:00')):'';
  const W=Object.fromEntries(['inv','to','no','date','due','total','pay','acc','test'].map((k)=>[k,pwT('p_'+k)]));
  ${/** One invoice on paper. The words in it are the supplier's: painted, never read as anything else. */""}
  const sheet=(i,big)=>{const f=(i.findings||[]),q=f.map((x)=>/"([^"]{12,})"/.exec(x.message||'')).find(Boolean),k=heldKey(i),lane=wlLane(i,by),point=lane!=='stop'?null:poBank(i)?'account':k==='w_dup'?'number':q&&(k==='w_pressure'||k==='w_text')?'quote':'amount';
    return Object.assign({point},pwPaper({id:i.id,vendor:String(i.vendor||i.id).slice(0,60),no:String(i.invoice_no||'').slice(0,30),date:day(i.issue_date),due:day(i.due_date),amount:maI(i),ending:i.account_ending||'',to:name.slice(0,44),point,quote:q?q[1].slice(0,150):''},W,big))};

  ${/* Who lies where at the end, and the words beside it. Every heading counts what is there. */""}
  const lanes=()=>{const L={stop:[],sign:[],pays:[]};for(const i of got)L[wlLane(i,by)].push(i);L.stop.sort((a,b)=>(poBank(b)?1:0)-(poBank(a)?1:0));L.sign.sort((a,b)=>(a.status==='paid'?1:0)-(b.status==='paid'?1:0)||toCents(b.total)-toCents(a.total));return L};
  let L=null,lift=null;const secs={};
  const words=()=>{L=lanes();const sec=(k,kids)=>L[k].length?secs[k]=el('section','po-'+k,kids):null,h=(k)=>el('h2','',pwT(k,{n:poN(L[k].length)}));
    const back=el('button','po-go',[pwT('next'),ic('arrow-right')]);back.type='button';back.id='po-next';back.onclick=()=>onward();head.textContent=pwT('label');
    end.replaceChildren(...[head,sec('stop',[h('stop'),el('p','',pwT('stop_p'))]),sec('pays',[h('pays'),el('p','',pwT('pays_p'))]),sec('sign',[h('sign'),el('p','',pwT('sign_p')),el('div','po-acts',back)])].filter(Boolean));end.hidden=false};
  ${/** The end: who made this and why, then thank you and one button. at once: the thank-you, as somebody who skips gets it. */""}
  const thx=el('div','po-thx'),slot=el('div','po-slot');let onward=()=>letter(true);thx.hidden=true;d.append(thx);
  const said=(kids)=>{slot.replaceChildren(...kids);slot.classList.remove('in');void slot.offsetWidth;slot.classList.add('in')};
  const vision=()=>{thx.replaceChildren(poMax(),slot);thx.hidden=false;said([el('p','po-v1',pwT('v1')),el('p','po-v2',pwT('v2'))])};
  let alone=false;const letter=(solo)=>{if(thx.classList.contains('end'))return;if(solo){alone=true;cancelAnimationFrame(raf);d.classList.add('solo','night');for(const x of [cv,still,say,asks,end])x.remove();onSize=()=>{}}if(thx.hidden)thx.replaceChildren(poMax(),slot);thx.hidden=false;thx.classList.add('end');skip.hidden=true;d.classList.remove('near');
    const h=el('h1','',pwT('ty')),b=el('button','po-go',[pwT('start'),ic('arrow-right')]),a=el('button','po-or',pwT('on')),to=(x)=>()=>{location.hash=x;close()};h.tabIndex=-1;b.type=a.type='button';b.id='po-start';a.id='po-on';b.onclick=to('#/welcome');a.onclick=to('#/tour');
    said([h,el('p','',pwT('ty_p')),el('p','po-fine',pwT('ty_p2')),el('div','po-acts',[b,a])]);h.focus({preventScroll:true})};
  skip.onclick=()=>letter(true);
  ${/* Escape does what Skip does, and once more closes: nobody misses where to start. */""}
  d.oncancel=(e)=>{e.preventDefault();if(thx.classList.contains('end'))close();else letter(true)};

  ${/* The desk, in its own measure. Wide: the card above, the sheet to sign out from under it, the two piles beside it. Tall: the
     same picture in the upper half, the words under it. s: CSS pixels to one measure; (cx, cy): where its middle is on the screen. */""}
  const K=.5751,PW=.84,PH=PW*1.4145,mix=(a,b,x)=>a+(b-a)*x,cl=(x)=>Math.max(0,Math.min(1,x)),seg=(t,a,b)=>cl((t-a)/(b-a)),rnd=(i,n)=>((pwHash(i.id+n)%1000)/1000-.5);
  const frame=()=>{const w=innerWidth,h=innerHeight,wide=w>=1000&&h>=600&&w/h>=1.28;const side=!wide&&h<520&&w>h*1.3;d.classList.toggle('wide',wide);d.classList.toggle('side',side);if(side)return {wide,side,w,h,s:h/3.3,cx:w*.27,cy:h*.5,half:1.5};if(wide)return {wide,w,h,s:h/4,cx:w/2,cy:h/2,half:Math.min(w/h*2-.32,3.15)};const s=Math.min(w/3.3,h*.46/2.75);return {wide,w,h,s,cx:w/2,cy:h*.075+s*1.42,half:1.5}};
  let F=frame();
  const cardEnd=()=>F.wide?{w:1.9,x:0,y:1.14}:{w:1.36,x:0,y:.92};
  const place=(k,n,of,i)=>{const r=rnd(i,'z');if(F.wide){if(k==='sign')return n?{x:-.17*n,y:.6,rz:.055*n,z:.05-n*.01,s:1.3}:{x:0,y:.5,rz:-.012,z:.16,s:1.36};
      const sc=1.24,sw=sc*PW,room=Math.max(0,F.half-1.12-sw),step=of>1?Math.min(.27,room/(of-1)):0,m=of-1-n,fan=of>1?m/(of-1):0;return {x:k==='stop'?-F.half+sw/2+m*step:F.half-room+m*step-sw/2+0,y:.62-fan*.1,rz:.045-fan*.085+r*.02,z:.02+m*.012,s:sc}}
    if(k==='sign')return n?{x:-.07*n,y:-.1,rz:.05*n,z:.05-n*.01,s:1.18}:{x:0,y:-.2,rz:-.012,z:.16,s:1.24};const m=of-1-n;return {x:(k==='stop'?-1:1)*1.1+(m-(of-1)/2)*.07,y:-.12-m*.03,rz:.05-(of>1?m/(of-1):0)*.09+r*.02,z:.02+m*.01,s:.84}};
  ${/* The hero of a pile lies on top, so it is put down last: n counts from the top. */""}
  const put=()=>{if(!F.wide){end.style.top=F.side?'':Math.round(F.cy+F.s*1.02)+'px';for(const x of Object.values(secs))for(const p of ['left','top','width'])x.style[p]='';return}end.style.top='';
    const X=(x)=>Math.round(F.cx+x*F.s),Y=(y)=>Math.round(F.cy-y*F.s),col=(F.half-.98)*F.s;for(const [k,l,t,w] of [['stop',X(-F.half),Y(-.62),col],['pays',X(F.half)-col,Y(-.62),col],['sign',X(-.85),Y(-.62),1.7*F.s]]){const x=secs[k];if(x){x.style.left=Math.round(l)+'px';x.style.top=t+'px';x.style.width=Math.round(w)+'px'}}};
  const tell=(t)=>{if(say.textContent!==t){say.textContent=t;say.classList.remove('on');void say.offsetWidth;say.classList.toggle('on',!!t);say.classList.toggle('what',t===pwT('in'))}};
  ${/* What is said, and from when: each line once, the last one stays until the next. */""}
  const LAY=3.4,DAWN=LAY+8.6,RD=DAWN+2.2,PER=3.4,HOLD=RD+PER*2;
  const SAYS=[[.7,pwT('in')],[LAY-.3,''],...STORY.map((x,k)=>[LAY+.4+k*2.7,x]),[DAWN+.4,pwT('dawn')],...PO_W[NL?'nl':'en'].read.map((x,k)=>[RD+.6+k*PER,x])];

  ${/* Less motion, or no good WebGL: the card, a line that says what is going on, and then the whole picture at once. */""}
  async function quiet(){d.classList.toggle('night',NIGHT);await fonts;const face=await pwCard(name,1498,945).catch(()=>null);if(fm.shut)return;if(alone)return;const E=[];
    const lay=()=>{F=frame();put();const C=end.hidden?{w:F.wide?2.3:2.2,x:0,y:F.wide?.25:0}:cardEnd(),box=(c,x,y,w,h,r)=>{for(const [k,v] of [['left',F.cx+(x-w/2)*F.s],['top',F.cy-(y+h/2)*F.s],['width',w*F.s],['height',h*F.s]])c.style[k]=v.toFixed(1)+'px';c.style.transform='rotate('+(-r).toFixed(4)+'rad)'};
      for(const [c,q] of E)box(c,q().x,q().y,PW*q().s,PH*q().s,q().rz);if(face){box(face,C.x,C.y,C.w,C.w*.6308,0);face.style.borderRadius=(C.w*.05*F.s).toFixed(1)+'px'}};
    if(face){face.className='po-card';still.append(face)}onSize=lay;addEventListener('resize',onSize);lay();for(const x of [pwT('in'),...STORY,pwT('dawn')]){tell(x);await wait(2600);if(fm.shut||alone)return}
    words();for(const k of ['stop','pays','sign'])[...L[k]].forEach((i,n)=>{const p=sheet(i);if(p.point){const x=p.c.getContext('2d'),[a,b,c,e]=p.ring;x.strokeStyle=NIGHT?'#ed4d24':'#c42f08';x.lineWidth=5;x.beginPath();x.ellipse(a*760,b*1075,c*760,e*1075,-.01,0,6.3);x.stroke()}p.c.className='po-paper';E.push([p.c,()=>place(k,n,L[k].length,i)])});
    E.sort((a,b)=>a[1]().z-b[1]().z);still.prepend(...E.map((x)=>x[0]));lay();tell('');for(const x of end.children)x.classList.add('on');if(face)face.remove();end.querySelector('#po-next').focus({preventScroll:true})}

  let wake=()=>{};
  if(!calm)try{st=await pwStage(cv)}catch(e){st=null}if(fm.shut){if(st)st.end();return closed}
  if(alone)return closed;if(!st){quiet().catch(()=>close());return closed}

  ${/* The stage. Every moving thing has keys on one clock; each has its keys before it plays. */""}
  await fonts;let face;try{const big=innerWidth>=700,c=await pwCard(name,big?2048:1024,big?1024:512,()=>fm.shut);if(c){await pwGap();if(!fm.shut)face=st.tex(c)}}catch(e){close()}if(fm.shut){return closed}await pwGap();
  let ratio=Math.min(devicePixelRatio||1,2),t0=performance.now(),last=0,slow=0,T={},hero=null,ended=false,busy=1e9;const things=[],mouse={x:0,y:0,tx:0,ty:0};
  const COL={nightA:[.020,.045,.072],nightB:[.070,.135,.190],dayA:[.915,.937,.943],dayB:[.735,.785,.803]};
  const card=pwThing({x:0,y:.12,z:.5,rx:.34,ry:-1.45,sweep:-1.1,w:F.wide?1.9:1.7});card.go(0,2.4,{ry:0,rx:0,sweep:.25},{e:'out5'});const cardHome=()=>{const C=cardEnd();card.keys.length=1;card.p.w=F.wide?1.9:1.7;card.go(LAY,1.5,{x:C.x,y:C.y,z:.02,w:C.w,sweep:.75});card.go(DAWN+.5,1.3,{y:4.2,z:.4},{e:'in'});if(T.go)card.go(T.go+.3,2.2,F.wide?{x:F.half*.5,y:.06,z:.5,w:Math.min(2.2,F.half*.76),ry:-.2,rx:.05,rz:.02,sweep:2.1}:F.side?{x:0,y:0,z:.5,w:1.9,sweep:2.1}:{x:0,y:1.02,z:.5,w:1.62,ry:-.1,sweep:2.1})};cardHome();
  onSize=()=>{F=frame();st.size(F.w,F.h,ratio);for(const x of things){x.th.keys[0].to=chaos(x.i,x.n);x.th.keys[1].to=heap(x.i,x.n)}cardHome();if(T.sort)sorted();put();wake()};addEventListener('resize',onSize);st.size(F.w,F.h,ratio);
  const heap=(i,n)=>({x:(F.wide?F.half+.35:0)+rnd(i,'x')*(F.wide?.5:1.1),y:(F.wide?-.2:F.side?-.5:-1.25)+rnd(i,'y')*.35,z:.01+n*.006,rx:0,ry:0,rz:rnd(i,'r')*.5,k:.12+.08*rnd(i,'k'),ka:1.2+rnd(i,'k'),s:F.wide||F.side?1.05:1.3});
  ${/* First they bury the card, any way they fall; when the light comes on they become a pile. */""}
  const chaos=(i,n)=>({x:(F.wide?rnd(i,'x')*F.half*1.25:rnd(i,'x')*1.5),y:(F.wide?.62:F.side?.1:.2)+rnd(i,'y')*(F.wide?1.15:1),z:.05+n*.012,rx:0,ry:0,rz:rnd(i,'r')*2.1,k:.1+.1*rnd(i,'k'),ka:1.2+rnd(i,'k'),s:F.wide?1.08:F.side?1.05:1.15});
  ${/* One sheet is printed at a time, from the moment the card stands still, and goes to the graphics card two frames later: no
     frame does the work of two. */""}
  let nextLand=LAY+.5,rest=0,turn=null;
  const arrive=(t)=>{if(t<1.2||(rest=(rest+1)%2))return;const l=things[things.length-1];if(l&&!l.tx){l.tx=st.tex(l.p.c);return}if(things.length<got.length){const i=got[things.length],n=things.length,p=sheet(i),a=Math.max(t+.05,nextLand),h=heap(i,n),c=chaos(i,n);nextLand=a+.46;const th=pwThing({x:(n%2?1:-1)*(F.wide?F.half+1.6:3),y:c.y-.5,z:2.2,rx:.85,ry:rnd(i,'x')*1.3,rz:c.rz*2,k:1,ka:rnd(i,'k')*3,s:c.s});th.go(a,1.05,c,{e:'out',bend:.45});th.go(Math.max(a+1.1,DAWN+.2+n*.06),1.25,h,{e:'io',arc:.25,bend:.2});things.push({i,n,th,a,p,tx:null,hv:0})}};
  ${/* All are in: the one with the changed account first, from close by; then each to its place. */""}
  const plan=(t)=>{turn=null;words();const landed=Math.max(t,nextLand+1.0);hero=things.find((x)=>x.i===L.stop[0])||null;T.came=landed-.5;
    if(hero){T.dive=landed+.5;T.near=T.dive+1.5;T.ring=T.near+1.5;T.hit=T.ring+.75;T.file=T.hit+1.3;T.so=T.file+1.1;T.back=T.so+1.5;hero.th.go(T.dive-.1,1.2,{x:F.wide?-1.3:0,y:F.wide?-.2:-2.9,z:.55,rz:.035,k:.05,ka:.4});hero.up=T.dive+.35;T.sort=T.back+.5}else T.sort=landed+.6;sorted()};
  const sorted=()=>{let t=T.sort;const rows=[...L.stop.slice(1).reverse().map((i)=>['stop',i]),...L.stop.slice(0,1).map((i)=>['stop',i]),...L.pays.slice().reverse().map((i)=>['pays',i]),...L.sign.slice().reverse().map((i)=>['sign',i])];
    for(const [k,i] of rows){const x=things.find((y)=>y.i===i),n=L[k].indexOf(i),to=place(k,n,L[k].length,i),isHero=x===hero;x.th.keys.length=isHero?3:2;x.k=k;
      if(!isHero)x.th.go(t,.36,{z:.62+n*.02,rz:to.rz*.5,k:.1},{e:'out'});x.th.go(t+(isHero?0:.3),.85,Object.assign({rx:0,ry:0,k:.06+.05*rnd(i,'k'),ka:1.3},to),{e:'io',arc:.1,bend:.2});x.at=t+(isHero?.8:1.05);x.up=x.up||t;t+=k==='sign'?.42:.3}
    T.end=t+1.2;T.go=T.end+4.6;cardHome();
    for(const x of things){const q=x.th.at(T.end),up=x.k==='sign';x.th.go(T.go+.05*x.n,1.05,{x:up?q.x*2:Math.sign(q.x||1)*(F.half+3.2),y:up?(F.wide?-4.4:-7.5):q.y+rnd(x.i,'y')*1.4,z:1.1,rz:q.rz+rnd(x.i,'r')*3,k:.5},{e:'in'})}};
  onward=()=>{const t=(performance.now()-t0)/1000;if(T.go&&t<T.go){t0-=(T.go-t)*1000;last+=T.go-t;wake()}};

  const camera=(t)=>{const dE=F.h/(F.s*K),out=1-pwE.io(seg(t,LAY-.1,LAY+1.6)),TX=3.4777,as=F.w/F.h,dI=Math.max(F.wide||F.side?4.3:0,1.7/((F.side?.46:.86)*K*as)+.5),d0=mix(dE,dI,out);
    const z=hero&&T.dive?pwE.io(seg(t,T.dive,T.near))*(1-pwE.io(seg(t,T.back,T.back+1.7))):0,home=[(F.cx/F.w)*2-1,1-(F.cy/F.h)*2],sx=mouse.x*.035*(1-z),sy=mouse.y*.03*(1-z);
    const base=[mix(home[0],F.side?home[0]:0,out),mix(home[1],F.wide||F.side?0:.12,out)];if(!z)return {fov:.56,at:[0,0,0],eye:[sx*d0,(-.05*(1-out)+sy)*d0,d0],shift:base,bg:COL.nightA};
    const q=hero.th.at(T.near),P=st.on(q,PW*q.s,PH*q.s,hero.p.ring[0],hero.p.ring[1]),near=Math.min(F.w*(F.wide?.40:F.side?.38:F.h<720?.64:.86)/(hero.p.ring[2]*2*q.s*PW),F.h*1.9/(q.s*PW)),dM=F.h/(near*K)+P[2],dd=Math.exp(mix(Math.log(d0),Math.log(dM*mix(1.05,.97,seg(t,T.near,T.back))),z)),goal=F.wide?[.44,-.02]:F.side?[-.5,0]:[0,F.h<720?.68:.56];
    const wideAt=[base[0]+P[0]*TX/(as*d0),base[1]+P[1]*TX/d0],n=[mix(wideAt[0],goal[0],z),mix(wideAt[1],goal[1],z)],a=[P[0]*z,P[1]*z];
    return {fov:.56,at:[a[0],a[1],P[2]*z],eye:[a[0]+(.05*z+sx)*dd,a[1]+(mix(-.05,-.14,z)+sy)*dd,dd+0],shift:[n[0]-(P[0]-a[0])*TX/(as*dd),n[1]-(P[1]-a[1])*TX/dd],bg:COL.nightA}};
  ${/* While the ten are read (28 Dec 2026, the owner: "upgrade the welcome vid"): the one being read comes out of the pile, a line of
     light goes over it, and beside it stands what was read there, each line as the light passes it. Then the next. Whether
     something is wrong with it is told later, when all ten are in. */""}
  const reading=(t)=>{if(T.came||t<=RD)return turn=null;const n=Math.floor((t-RD)/PER);if(!turn||turn.n!==n){const lie=things.filter((y)=>y.tx&&t>y.a+1.25&&(!turn||y!==turn.x));if(!lie.length)return turn=null;turn={n,x:lie[(n*3)%lie.length]}}turn.u=(t-RD)/PER-n;turn.scan=mix(-.02,1.05,cl((turn.u-.16)/.56));return turn};
  const reads=(x,q,t)=>{const r=turn&&turn.x===x?turn:null,to=r?pwE.io(Math.min(1,r.u/.2,(1-r.u)/.16)):0;${/* By the clock, not by the frame: a slow screen shows it as fast. */""}x.rd=(x.rd||0)+(to-(x.rd||0))*(1-Math.exp(-Math.min(.5,t-(x.rt||t))*14));x.rt=t;if(x.rd<.002)return;const k=x.rd;if(F.wide){q.x=mix(q.x,-1.12,k);q.y=mix(q.y,.33,k);q.s=mix(q.s,1.95,k);q.rz=mix(q.rz,.02,k);q.k*=1-.6*k}else{q.y+=k*.16;q.rz*=1-.75*k;q.s*=1+.12*k}q.z+=k*.42;q.rx-=k*.05;if(r)q.scan=r.scan};
  const ROWS=[['p_from',.10,(i)=>String(i.vendor||'').slice(0,40)],['p_due',.31,(i)=>day(i.due_date)],['p_total',.50,(i)=>maI(i)],['p_acc',.71,(i)=>i.account_ending||'']],facts=el('dl','po-read');facts.setAttribute('aria-hidden','true');say.before(facts);
  const show=(t)=>{const r=reading(t),on=!!r&&r.u<.9&&r.x.rd>.8;facts.classList.toggle('on',on);if(!r)return;if(facts.of!==r.n){facts.of=r.n;facts.replaceChildren(...ROWS.map(([k,,v])=>[k,v(r.x.i)]).filter(([,v])=>v).map(([k,v])=>el('div','r-'+k,[el('dt','',pwT(k)),el('dd','',[v,ic('check')])])));facts.at=ROWS.filter(([,,v])=>v(r.x.i)).map((x)=>x[1])}
    if(F.wide){facts.style.left=Math.round(F.cx+.12*F.s)+'px';facts.style.width=Math.round(1.95*F.s)+'px';facts.style.top=Math.round(F.cy-1.12*F.s)+'px'}else facts.removeAttribute('style');[...facts.children].forEach((x,n)=>x.classList.toggle('in',r.scan>facts.at[n]))};
  const draw=(t)=>{const cam=camera(t),k=pwE.io(seg(t,LAY-.1,LAY+1.6)),sun=pwE.io(seg(t,DAWN,DAWN+1.9))*(1-(T.go?pwE.io(seg(t,T.go+.1,T.go+1.7)):0)),dy=NIGHT?0:sun,ink=NIGHT?[0,.008,.016]:[.05,.11,.16],str=NIGHT?1.05:mix(.9,.60,dy);
    const hz=hero&&T.dive?pwE.io(seg(t,T.dive,T.near))*(1-pwE.io(seg(t,T.back,T.back+1.7))):0,hp=hz?hero.th.at(T.near):{x:0,y:0};st.begin(cam,[mix(mix(-1.2,-.5,k),hp.x-.5,hz),mix(mix(1.3,1.0,k),hp.y+.7,hz),mix(4.2,4.6,k),mix(2.1,NIGHT?4.6:3.4,sun)],dy);st.desk(COL);
    const c=card.at(t),sw=mouse.x*.35;c.sweep+=sw+.05*Math.sin(t*.7)+(T.go?.5*Math.sin((t-T.go)*.35)*seg(t,T.go,T.go+3):0);if(T.go)c.ry+=.07*Math.sin((t-T.go)*.6)*seg(t,T.go+1,T.go+4);c.ry+=mouse.x*.05*k;c.rx+=-mouse.y*.04*k;
    const rows=things.filter((x)=>x.tx&&t>x.a).map((x)=>{const q=x.th.at(t);q.z+=x.hv*.16;reads(x,q,t);q.ring=x.p.ring;q.ringC=NIGHT?[.93,.30,.14]:[.77,.18,.03];q.ringP=!x.p.point?0:pwE.sine(x===hero?seg(t,T.ring,T.ring+.5):T.end?seg(t,x.at-.1,x.at+.4):0);
      if(x===hero&&T.dive)q.scan=t<T.ring?mix(.30,.705,pwE.sine(seg(t,T.near-.5,T.ring-.35))):-1;else if(T.sort&&x.up)q.scan=mix(-.02,1.05,seg(t,x.up+.08,x.up+.6));if(q.scan<=.301&&x===hero)q.scan=-1;return {x,q,z:q.z}});
    rows.push({c,z:c.z});rows.sort((a,b)=>a.z-b.z);
    for(const r of rows){if(r.c){const w=c.w,h=w*.6308;st.shadow(c,w,h,mix(-.6,.03,k),k*str*1.15,ink);st.card(c,face,w,h,2048,1024)}else{const s=r.q.s;st.shadow(r.q,PW*s,PH*s,Math.max(0,Math.min(r.q.z-.004,.03)),str,ink);st.paper(r.q,r.x===hero&&hero.big&&t<T.back+1.7?hero.big:r.x.tx,PW*s,PH*s)}}
    return {dy,rows}};

  ${/* The words, when their moment comes: each is set once. */""}
  const near=()=>{const b=poBank(hero.i);asks.replaceChildren(...(b?[el('p','k1',pwT('asks')),el('b','k1',b.a),el('p','k2',pwT('file')),el('b','k2',b.b)]:[el('h2','k1',heldWhy(hero.i)+'.')]),el('p','po-red k3',pwT('so')))};
  const on=(q,v)=>{for(const x of asks.querySelectorAll(q))x.classList.toggle('on',v)};
  const cues=(t)=>{if(t<.7)return;d.classList.toggle('night',NIGHT||t<DAWN+.95||!!T.go&&t>T.go+.7);
    if(!T.came||t<T.came){let s='';for(const [a,x] of SAYS)if(t>=a)s=x;tell(s);show(t);return}facts.classList.remove('on');if(t<(T.dive||T.sort)+.2)tell(pwT('came'));else tell('');
    if(t>T.go){end.hidden=true;for(const x of end.children)x.classList.remove('on');if(t>T.go+1.1&&thx.hidden)vision();if(t>T.go+8.4)letter();if(!ended&&t>T.go+9){ended=true;busy=t+24}return}
    if(hero){if(!asks.firstChild)near();d.classList.toggle('near',t>T.dive+.7&&t<T.back+.6);on('.k1',t>T.hit-.3&&t<T.back);on('.k2',t>T.file&&t<T.back);on('.k3',t>T.so&&t<T.back)}
    ${/* A heading comes when the last sheet of its pile lies there; on a phone, where the paper crosses the words, when all of it does. */""}
    const lies=(ks)=>Math.max(...ks.flatMap((k)=>L[k]).map((i)=>things.find((x)=>x.i===i).at));['stop','pays','sign'].forEach((k,n)=>{if(!secs[k]||!L[k].length)return;const a=F.wide?lies([k])-.15:lies(['stop','pays','sign'])-.1+n*.16;secs[k].classList.toggle('on',t>a);});
    };
  const hit=(e)=>{if(!T.end||performance.now()-t0<T.end*1000||T.go&&performance.now()-t0>T.go*1000)return null;const q=[...lastRows].reverse();for(const r of q){const w=r.c?c0(r).w:PW*r.q.s,h=r.c?w*.6308:PH*r.q.s,P=[[0,0],[1,0],[1,1],[0,1]].map(([u,v])=>st.at(st.on(r.c||r.q,w,h,u,v)));let inn=true;for(let k=0;k<4;k++){const a=P[k],b=P[(k+1)%4];if((b[0]-a[0])*(e.clientY-a[1])-(b[1]-a[1])*(e.clientX-a[0])<0)inn=false}if(inn)return r.x||null}return null};
  const c0=(r)=>r.c;let lastRows=[];
  cv.onpointermove=d.onpointermove=(e)=>{if(e.pointerType==='touch')return;mouse.tx=e.clientX/F.w*2-1;mouse.ty=1-e.clientY/F.h*2;if(e.target===cv){const x=hit(e);lift=x?x.i.id:null}wake()};
  const step=(now)=>{raf=0;if(fm.shut||alone)return;const t=(now-t0)/1000,dt=Math.min(.1,Math.max(0,t-last));last=t;
    ${/* The desk is only as sharp as the machine can keep up with: eight slow frames in a row and it draws fewer pixels. */""}
    if(t>1.5&&!document.hidden){slow=dt>.024?slow+1:Math.max(0,slow-1);if(slow>7&&ratio>.8){ratio=Math.max(.8,ratio*.8);st.size(F.w,F.h,ratio);slow=-20}}
    arrive(t);if(!T.came&&t>HOLD&&things.length===got.length&&things.every((x)=>x.tx))plan(t);if(hero&&!hero.big&&t>T.dive-.35){if(hero.fine){hero.big=st.tex(hero.fine);hero.fine=null}else hero.fine=sheet(hero.i,true).c}if(T.came&&!put.done){put();put.done=true}
    const e=1-Math.exp(-dt*7);let move=0;for(const a of ['x','y']){const g=mouse['t'+a]-mouse[a];mouse[a]+=g*e;move+=Math.abs(g)}for(const x of things){const g=(lift===x.i.id?1:0)-x.hv;x.hv+=g*(1-Math.exp(-dt*12));move+=Math.abs(g)}
    lastRows=draw(t).rows;cues(t);if(!ended||t<busy||move>.004)raf=requestAnimationFrame(step)};
  wake=()=>{if(!raf&&!fm.shut&&!alone){last=(performance.now()-t0)/1000;raf=requestAnimationFrame(step)}};
  ${/* The canvas comes in with its first frame, so nothing black stands there before. */""}
  t0=performance.now();raf=requestAnimationFrame((now)=>{step(now);if(!fm.shut&&!alone)d.prepend(cv)});
  await closed}
`;

export const OPENING_CSS = `
${/* --- The first minute of a pilot (./consoleOpening.ts): the whole screen, night first, then the day --------------------------- */""}
dialog#opening { position: fixed; inset: 0; width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; overflow: hidden; border: 0 !important; border-radius: 0 !important; background: #dfe8ea !important; color: #0b1c2c !important; font-family: var(--face); animation: po-in .4s both; } dialog#opening.night { background: #050c14 !important; color: #eef4f6 !important; } dialog#opening::backdrop { background: #050c14; } dialog#opening.out { opacity: 0; transition: opacity .12s; }
@keyframes po-in { from { opacity: 0; } to { opacity: 1; } }
.po-cv { position: absolute; inset: 0; width: 100%; height: 100%; display: block; animation: po-in .5s both; }
.po-say, .po-asks > *, .po-end > section { opacity: 0; transform: translateY(14px); transition: opacity .3s, transform .5s cubic-bezier(.2, .7, .2, 1); } .po-say { transition: none; } .po .on { opacity: 1; transform: none; } .po-say.on { animation: po-up .5s cubic-bezier(.2, .7, .2, 1) both; } @keyframes po-up { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
:root .po .po-say.what { font-size: clamp(30px, 3.6vw, 54px); } :root .po .po-say { position: absolute; left: 24px; right: 24px; bottom: 7vh; margin: 0; text-align: center; font-size: clamp(34px, 4.6vw, 68px); line-height: 1.04; font-weight: 720; font-stretch: 112%; letter-spacing: -.04em; text-wrap: balance; pointer-events: none; color: inherit; }
:root .po .po-skip { cursor: pointer; position: absolute; top: 14px; right: 16px; min-height: 48px; padding: 0 20px; border: 1.5px solid currentColor !important; border-radius: 11px; background: rgba(255, 255, 255, .5); box-shadow: none; color: inherit; font: 620 17px/1 var(--face); transition: background-color .3s; } :root .po.near .po-skip { background: #e6edee; } :root .po.near.night .po-skip { background: #0b1826; } :root .po.night:not(.near) .po-skip { background: #0b1826; } :root .po .po-skip:hover { background: #0b1c2c; color: #eef3f4; } :root .po.night .po-skip:hover { background: #eef3f4; color: #07121d; }
.po-read { position: absolute; margin: 0; display: grid; gap: 2px; opacity: 0; transition: opacity .25s; pointer-events: none; } .po-read.on { opacity: 1; } .po-read div { display: grid; grid-template-columns: minmax(92px, .42fr) minmax(0, 1fr); align-items: baseline; gap: 14px; padding: 13px 0; opacity: 0; transform: translateX(-10px); transition: opacity .25s, transform .35s cubic-bezier(.2, .7, .2, 1); } .po-read .in { opacity: 1; transform: none; } .po-read dt { font-size: clamp(16px, 1.2vw, 21px); opacity: .7; } .po-read dd { display: flex; align-items: center; gap: 10px; margin: 0; font-size: clamp(19px, 1.9vw, 34px); font-weight: 680; letter-spacing: -.02em; } .po-read dd .ic { flex: none; margin-left: auto; width: 1.15em; height: 1.15em; color: #007f78; } .po.night .po-read dd .ic { color: #2cc9b0; } .po-read dd svg { display: block; width: 100%; height: 100%; }
.po:not(.wide) .po-read { left: 24px; right: 24px; bottom: 2.4vh; display: flex; justify-content: center; gap: 0 16px; } .po:not(.wide) .po-read div { display: block; padding: 0; } .po:not(.wide) .po-read :is(dt, .ic, .r-p_due) { display: none; } .po:not(.wide) .po-read .r-p_due { display: none; } .po:not(.wide) .po-read dd { font-size: 16px; white-space: nowrap; } .po.side .po-read { display: none; }
:root .po .po-acts { display: flex; flex-direction: column; align-items: center; gap: 4px; } :root .po .po-or { display: inline-flex; align-items: center; gap: 9px; min-height: 48px; padding: 0 14px; color: inherit; font: 620 17px/1.2 var(--face); text-underline-offset: 5px; text-decoration-thickness: 1px; } .po-or svg { width: 20px; height: 20px; }
.po :focus-visible { outline: 3px solid #007f78 !important; outline-offset: 3px; border-radius: 8px; } .po.night :focus-visible { outline-color: #3fd0bf !important; } dialog#opening:focus-visible, .po h1:focus-visible { outline: none !important; }
.po-asks { position: absolute; left: 24px; right: 24px; bottom: 6vh; pointer-events: none; } :root .po .po-asks :is(p, b, h2) { display: block; margin: 0; color: inherit; font-stretch: 112%; letter-spacing: -.03em; } :root .po .po-asks p { font-size: clamp(22px, 2.5vw, 36px); line-height: 1.15; font-weight: 640; } :root .po .po-asks b { font-size: clamp(76px, 10.5vw, 160px); line-height: 1; font-weight: 740; letter-spacing: -.045em; font-variant-numeric: normal !important; font-feature-settings: normal !important; margin-bottom: 14px; } :root .po .po-asks h2 { font-size: clamp(36px, 4.4vw, 64px); line-height: 1.04; font-weight: 720; margin-bottom: 20px; } :root .po :is(.po-red, .po-stop h2) { color: #c42f08 !important; } :root .po.night :is(.po-red, .po-stop h2) { color: #ff7a52 !important; }
.po.wide .po-asks { left: max(56px, 5vw); right: auto; width: 40vw; top: 50%; bottom: auto; transform: translateY(-50%); }
.po.side :is(.po-say, .po-asks) { left: 54% !important; right: 20px; text-align: left !important; bottom: auto !important; top: 50%; translate: 0 -50%; } .po.side .po-asks { top: 0; bottom: 0 !important; right: 0; translate: none; padding: 0 20px 0 28px; display: grid; align-content: center; background: transparent; transition: background-color .3s; } .po.side.near .po-asks { background: #e6edee; } .po.side.near.night .po-asks { background: #0b1826; } .po.side .po-skip { z-index: 1; } :root .po.side .po-say { font-size: 34px; } :root .po.side .po-asks b { font-size: 68px; margin-bottom: 6px; } .po.side .po-end { left: 54%; top: 76px; gap: 8px; } :root .po.side .po-end h2 { font-size: 21px; } :root .po.side .po-end p { font-size: 16px; } :root .po.side .po-go { min-height: 50px; margin-top: 8px; }
${/* The last scene: Max, why, thank you, and one button. */""}
.po-thx { position: absolute; z-index: 1; left: max(56px, 6vw); top: 50%; width: min(46vw, 760px); transform: translateY(-50%); color: #eef4f6; } .po-thx[hidden] { display: none; } .po.solo .po-thx { left: 50%; width: min(720px, calc(100vw - 48px)); transform: translate(-50%, -50%); }
.po-thx > .po-max { animation: po-up .7s cubic-bezier(.2, .7, .2, 1) both; } .po-slot.in > * { animation: po-up .7s cubic-bezier(.2, .7, .2, 1) both; } .po-slot.in > :nth-child(2) { animation-delay: .5s; } .po-thx.end .po-slot.in > :nth-child(2) { animation-delay: .1s; } .po-thx.end .po-slot.in > :nth-child(3) { animation-delay: .2s; } .po-thx.end .po-slot.in > :nth-child(4) { animation-delay: .3s; } .po-slot:not(:has(h1)) > .po-v2 { animation-delay: 2.6s !important; }
:root .po .po-slot :is(h1, .po-v1) { margin: 34px 0 0; font-size: clamp(34px, 4.5vw, 72px); line-height: 1.04; font-weight: 720; font-stretch: 112%; letter-spacing: -.04em; text-wrap: balance; overflow-wrap: anywhere; color: inherit; } :root .po .po-slot p:not(.po-v1) { margin: 22px 0 0; font-size: clamp(18px, 1.45vw, 23px); line-height: 1.5; max-width: 40ch; color: inherit; text-wrap: pretty; } :root .po .po-slot .po-v2 { font-size: clamp(21px, 2vw, 32px) !important; line-height: 1.3 !important; font-weight: 600; max-width: 26ch !important; } :root .po .po-slot .po-fine { font-size: 16px !important; opacity: .82; margin-top: 14px !important; }
:root .po .po-thx .po-acts { flex-direction: row; flex-wrap: wrap; align-items: center; gap: 10px 22px; margin-top: 34px; } :root .po .po-thx .po-go { width: auto; min-width: 190px; min-height: 64px; margin: 0; font-size: 22px; background: #eef3f4; color: #07121d; } :root .po .po-thx .po-or { border: 0; background: none; cursor: pointer; text-decoration: underline; }
@media (max-width: 999px) { .po:not(.side):not(.solo) .po-thx { left: 24px; right: 24px; width: auto; top: auto; bottom: max(26px, env(safe-area-inset-bottom)); transform: none; } :root .po:not(.side) .po-slot :is(h1, .po-v1) { margin-top: 20px; } :root .po:not(.side) .po-slot p:not(.po-v1) { margin-top: 14px; } :root .po:not(.side) .po-thx .po-acts { margin-top: 22px; } :root .po:not(.side) .po-thx .po-go { width: 100%; min-height: 58px; } :root .po:not(.side) .po-thx .po-or { width: 100%; justify-content: center; min-height: 44px; } }
.po.side .po-thx { left: 48%; right: 20px; width: auto; } :root .po.side .po-slot :is(h1, .po-v1) { margin-top: 10px; font-size: 26px; } :root .po.side .po-slot p:not(.po-v1) { margin-top: 8px; font-size: 16px !important; } .po.side .po-fine { display: none; } :root .po.side .po-thx .po-acts { margin-top: 12px; } :root .po.side .po-thx .po-go { min-height: 48px; font-size: 18px; }
${/* The end: three headings where the paper lies, and one button. */""}
.po-end { position: absolute; left: 20px; right: 20px; bottom: 0; display: flex; flex-direction: column; gap: 18px; padding-bottom: max(18px, env(safe-area-inset-bottom)); } .po-end[hidden] { display: none; }
:root .po .po-end h2 { margin: 0; font-size: 25px; line-height: 1.12; font-weight: 710; font-stretch: 110%; letter-spacing: -.03em; color: inherit; } :root .po .po-end p { margin: 5px 0 0; font-size: 17px; line-height: 1.4; color: inherit; text-wrap: balance; }
.po .po-sign { margin-top: auto; } :root .po .po-go { border: 0; box-sizing: border-box; cursor: pointer; display: flex; width: 100%; min-height: 60px; margin-top: 14px; padding: 0 28px; justify-content: center; align-items: center; gap: 12px; border-radius: 12px; background: #0b1c2c; color: #eef3f4; font: 660 20px/1 var(--face); text-decoration: none; box-shadow: 0 1px 2px rgba(5, 25, 35, .3), 0 14px 30px -12px rgba(5, 25, 35, .55); transition: transform .16s; } :root .po .po-go:hover { transform: translateY(-1px); } :root .po .po-go:active { transform: scale(.985); } :root .po.night .po-go { background: #eef3f4; color: #07121d; } .po .po-go svg { width: 22px; height: 22px; }
.po.wide .po-end { left: 0; right: 0; top: 0; padding: 0; pointer-events: none; } .po.wide .po-end > section { position: absolute; margin: 0; pointer-events: auto; } :root .po.wide .po-end h2 { font-size: clamp(25px, 2.3vw, 40px); } :root .po.wide .po-end p { font-size: clamp(17px, 1.15vw, 22px); } .po.wide .po-sign { text-align: center; } :root .po.wide .po-go { width: auto; display: inline-flex; min-width: 260px; }
@media (max-width: 999px) and (max-height: 779px) { .po-end { gap: 12px; } :root .po .po-end h2 { font-size: 22px; } }
.po-still > * { position: absolute; } .po-paper { box-shadow: 0 1px 2px rgba(5, 25, 35, .22), 0 14px 26px -10px rgba(5, 25, 35, .34); } .po-card { box-shadow: 0 1px 2px rgba(5, 25, 35, .22), 0 14px 26px -10px rgba(5, 25, 35, .34); }
@media (prefers-reduced-motion: reduce) { dialog#opening, .po-say.on, .po-thx > .po-max, .po-slot.in > * { animation: none !important; } .po-asks > *, .po-end > section, .po .po-go { transition: none; transform: none; } }
`;

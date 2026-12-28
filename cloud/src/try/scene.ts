// The picture beside a first screen (24 Dec 2026): one sample invoice in relief that is read, checked, signed and paid.
// Two pages draw it from this one text: the trial (./pilotFivePage.ts) and the full demo (./oneSlip.ts). An example, and
// called one: it asks no server and signs nothing.
//
// SCENE_JS is plain script inside a page's own. It needs, in the scope it stands in: el(tag, cls, kids), icon('ok'), main
// (the element it is drawn in), PurserSeal (src/ui/seal.ts), CFG.example { sha, payee, amount, due } and the words
// C.sceneInvoice, sceneTotal, sceneDue, sceneRead, sceneChecked, sceneSigned, scenePaid, sceneSays.

export const SCENE_CSS = `.scene{--rx:0;--ry:0;position:relative;margin:0;perspective:1400px}
.sc-room{position:relative;height:500px;transform-style:preserve-3d;transform:rotateX(calc(8deg - var(--ry)*5deg)) rotateY(calc(-14deg + var(--rx)*8deg));transition:transform .5s var(--ease)}
.sc-paper,.sc-card{position:absolute;border:1px solid var(--line);border-radius:16px;background:var(--card);box-shadow:0 40px 60px -40px rgba(4,14,24,.6)}
.sc-paper{left:0;top:0;width:76%;padding:26px 26px 24px;transform:translateZ(-110px) rotateZ(-3deg)}.sc-top{display:flex;flex-direction:column-reverse;gap:2px}.sc-top b{font-size:18px;font-weight:700}.sc-top span{color:var(--muted);font-size:15px}
.sc-lines{display:grid;gap:12px;margin:26px 0 30px}.sc-lines i{height:8px;border-radius:4px;background:var(--raise)}.sc-lines i:nth-child(2){width:82%}.sc-lines i:nth-child(3){width:58%}
.sc-paper dl{margin:0;padding-top:16px;border-top:1px solid var(--line);display:flex;justify-content:space-between}.sc-paper dl>div+div{text-align:right}.sc-paper dt{font-size:14px;color:var(--muted)}.sc-paper dd{margin:0;font-weight:640;font-size:16px}.sc-paper dd.big{font-size:24px;font-weight:700;letter-spacing:-.02em}
.sc-card{right:0;bottom:0;width:80%;padding:24px;display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:22px;align-items:center;transform:translateZ(0)}.sc-seal{position:relative;aspect-ratio:1;width:100%}
.sc-card ol{list-style:none;margin:0;padding:0;display:grid;gap:18px}.sc-card li{display:grid;grid-template-columns:26px minmax(0,1fr);gap:12px;align-items:center;font-size:17px;font-weight:600;line-height:1.25;color:var(--muted);transition:color .4s}
.sc-card li .ic{width:26px;height:26px;padding:4px;border-radius:50%;border:1.5px solid var(--line);color:transparent;transition:background-color .4s,color .4s,border-color .4s}.sc-card li.on{color:var(--text)}.sc-card li.on .ic{background:var(--accent);border-color:var(--accent);color:var(--bg)}
`;

/** One column: the two papers as a flat stack. For inside a page's own media rule. */
export const SCENE_NARROW_CSS = `.scene{max-width:480px}.sc-room{height:auto;display:grid;transform:none}.sc-paper,.sc-card{position:relative;width:100%;transform:none}.sc-paper{width:90%}.sc-card{justify-self:end;width:94%;margin-top:-18px;padding:18px;gap:16px;grid-template-columns:minmax(0,.8fr) minmax(max-content,1fr)}`;

export const SCENE_JS = String.raw`let sceneRun=0,sceneSeal=null;
function scene(){
  const E=CFG.example,ring=el('div','sc-seal'),step=(w)=>el('li','',[icon('ok'),w]);
  const paper=el('div','sc-paper',[el('div','sc-top',[el('b','',E.payee),el('span','',C.sceneInvoice)]),el('div','sc-lines',[el('i'),el('i'),el('i')]),el('dl','',[el('div','',[el('dt','',C.sceneDue),el('dd','',E.due)]),el('div','',[el('dt','',C.sceneTotal),el('dd','big',E.amount)])])]);
  const f=el('figure','scene',[el('div','sc-room',[paper,el('div','sc-card',[ring,el('ol','',[step(C.sceneRead),step(C.sceneChecked),step(C.sceneSigned),step(C.scenePaid)])])])]);
  f.setAttribute('role','img');f.setAttribute('aria-label',C.sceneSays);return f}
function runScene(){
  const f=main.querySelector('.scene'),run=++sceneRun;if(!f)return;const li=[...f.querySelectorAll('li')],still=matchMedia('(prefers-reduced-motion: reduce)').matches,o={sha:CFG.example.sha,signatures:'passkey'};
  try{sceneSeal=PurserSeal.seal(f.querySelector('.sc-seal'),{...o,state:still?'signed':'waiting'})}catch(e){sceneSeal=null}
  li.forEach((x,i)=>{const on=()=>{if(run!==sceneRun||!f.isConnected)return;x.className='on';if(i===2&&!still&&sceneSeal)sceneSeal.print({...o,state:'signed'})};if(still)on();else setTimeout(on,700+i*800+(i>2?700:0))});
${/* The papers turn a little toward the pointer: only with a mouse, and never for someone who asked for less motion. */""}
  if(!still&&matchMedia('(hover: hover)').matches)f.addEventListener('pointermove',(e)=>{const b=f.getBoundingClientRect();f.style.setProperty('--rx',((e.clientX-b.left)/b.width-.5).toFixed(3));f.style.setProperty('--ry',((e.clientY-b.top)/b.height-.5).toFixed(3))});
}
`;

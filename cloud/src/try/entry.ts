// The full demo's start (/try/full): two rows, the CFO's run and agent to agent, each with its Start (21 Dec 2026, the
// owner's new design; the two cinematic previews and the key numbers are gone). Plain script strings the page
// (cloud/src/tryPage.ts) places in its one nonced script; words from cloud/src/tryCopy.ts (START, CHOOSE). A company starts
// only on a press, and with one already running (Home's demo leaves its own in this tab) no new one is made.
// #agents (linked from /for-agents) puts agent to agent first. Inside either run a small link goes back to the start.

export const ENTRY_JS = String.raw`
${/* 0 Start: the choice. */""}
screen('start',{heading:C.start.heading,band:false,draw(box){
  const T=C.start,CH=C.choose;box.classList.add('start');
  const order=AGENTS_FIRST?['agents','cfo']:['cfo','agents'];
  const said=el('div','start-said');said.setAttribute('role','status');
  const rows=order.map((key,i)=>{const D=CH[key];const b=btn(CH.agents.button,i===0);b.classList.remove('big');b.setAttribute('aria-label',CH.agents.button+': '+D.title);
    b.addEventListener('click',()=>launch(key,b,said));return el('div','row',[el('div','t',[el('b','',D.title),el('span','',D.line)]),b])});
  box.append(el('p','lede',T.text),el('div','card rows',rows),said,...(T.fine?[el('p','fine',T.fine)]:[]));
}});
${/* The run starts: the company first (or the one already running), then its first screen. */""}
let launching=false;
async function launch(key,b,said){
  if(launching)return;launching=true;said.replaceChildren();
  const label=b.textContent;b.disabled=true;b.textContent=C.start.starting;
  const r=S.session?{ok:true}:await startCompany();
  launching=false;
  if(r.ok){show(key==='cfo'?'invoice':'agents');return}
  b.disabled=false;b.textContent=label;
  said.append(note(typeof r.json.message==='string'&&r.json.message?r.json.message:C.start.failed));
  if(r.status===429||r.status===503){const a=el('a','',C.start.runs);a.href=RUNS;a.rel='noopener';said.append(el('p','',a))}
}
${/* Inside a run: the small way back to the start, and which run this is. */""}
function crumb(key){
  const b=el('button','link cb-back',[icon('arrow-right',14),C.choose.back]);b.type='button';b.addEventListener('click',()=>show('start'));
  const n=el('nav','crumb',[b,el('span','cb-now',[C.choose.current+' ',el('b','',C.choose[key].title)])]);n.setAttribute('aria-label',C.choose.label);
  return n;
}
`;

export const ENTRY_CSS = `
.start .lede { margin: 16px 0 28px !important; max-width: none; text-align: left; font-size: 18px; color: var(--muted); }
.start .rows > .row { display: flex; align-items: center; gap: 20px; padding: 20px 22px; } .start .rows > * + * { border-top: 1px solid var(--line); }
.start .rows .t { flex: 1; min-width: 0; } .start .rows .t b { display: block; } .start .rows .t span { display: block; font-size: 14px; color: var(--muted); }
.start .rows .btn { flex: none; min-width: 96px; }
.start .card { background: var(--card); border: 1px solid var(--line); border-radius: 18px; padding: 0; }
.start .fine, .start-said p { margin: 14px 4px 0; font-size: 14px; color: var(--muted); }
.crumb { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; margin: 0 0 12px; font-size: 14px; color: var(--muted); }
.cb-back .i { transform: rotate(180deg); }
@media (max-width: 560px) { .start .rows > .row { flex-direction: column; align-items: stretch; gap: 14px; padding: 16px; } }
`;

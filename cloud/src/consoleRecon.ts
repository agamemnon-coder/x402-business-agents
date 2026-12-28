// The differences between the books and the bank that nobody closed yet, on the Payments page (P25-027; the engine's queue:
// ../../src/finance/exceptions.ts). Above the list of payments, and only when there are any. One person takes one, another
// closes it with a note; the page says which day it should be dealt with. Where nobody else can sign, the one who took it
// closes it a day later with their passkey over what this row says (./holdActions.ts). Nothing here moves money. Text is text.

export const RECON_WORDS = {
  en: {
    h1: "One payment is not the same at the bank", hn: "{n} payments are not the same at the bank", p: "One of you looks into it, someone else closes it. No money moves here.",
    books: "Your books", bank: "The bank", by: "Deal with it by {day}", late: "This should have been dealt with by {day}", taken: "{who} looks into it", mine: "You look into it. Someone else closes it.",
    b_take: "I look into it", b_close: "Close it", b_yes: "It is dealt with", note: "What was it, and what did you do?", closed: "Closed.", more: "{n} more", ref: "Reference",
    alone: "Nobody else can sign here. You can close it yourself from {when}.", alone_now: "Nobody else can sign here. Close it yourself with your passkey (Face ID). The record says one person closed it.", b_face: "Close with Face ID",
  },
  nl: {
    h1: "Eén betaling is bij de bank anders", hn: "{n} betalingen zijn bij de bank anders", p: "Een van jullie zoekt het uit, iemand anders sluit het af. Hier gaat geen geld heen of weer.",
    books: "Jullie boeken", bank: "De bank", by: "Regel dit voor {day}", late: "Dit had voor {day} geregeld moeten zijn", taken: "{who} zoekt het uit", mine: "Jij zoekt het uit. Iemand anders sluit het af.",
    b_take: "Ik zoek het uit", b_close: "Afsluiten", b_yes: "Het is geregeld", note: "Wat was het, en wat is er gedaan?", closed: "Afgesloten.", more: "Nog {n}", ref: "Kenmerk",
    alone: "Hier kan niemand anders tekenen. Je kunt het zelf afsluiten vanaf {when}.", alone_now: "Hier kan niemand anders tekenen. Sluit het zelf af met je passkey (Face ID). Er staat dan bij dat één persoon het afsloot.", b_face: "Afsluiten met Face ID",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const RECON_JS = String.raw`
${/* --- Differences with the bank (cloud/src/consoleRecon.ts) ----------------------------------------------------------------- */""}
const RX_W=` + json(RECON_WORDS) + String.raw`;
const rxw=(k,v)=>{let s=RX_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/** Who may take and close one: signed in with their own passkey, an owner, the CFO or the AP clerk. Pure. */ ""}
const rxMay=(m)=>!!(m&&m.kind==='session'&&!m.demo&&!m.via&&['owner','cfo','clerk'].includes(m.role));
${/** What the passkey signs: this row as it is shown (src/finance/exceptions.ts differenceSha256). */ ""}
const rxSha=async(x)=>hoHex(await hoSha('purser/difference/v1\n'+JSON.stringify([x.id,x.area,x.ref,x.ledger,x.outside])));
function rxRow(x,m,redraw){
  const said=el('div','');said.setAttribute('role','status');const acts=el('div','acts'),at='/v1/engine/reconciliation/'+encodeURIComponent(x.id);
  const run=(b,f,done)=>{b.disabled=true;said.replaceChildren();return f().then(()=>redraw(done)).catch((e)=>{b.disabled=false;if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))})};
  if(rxMay(m)&&!x.owner){const b=btn(rxw('b_take'),'primary');b.onclick=()=>run(b,()=>api(at+'/take',{method:'POST',body:{}}));acts.append(b)}
  else if(rxMay(m)&&x.alone_ready){const b=btn(rxw('b_close'));b.onclick=()=>{const i=el('textarea','field');i.rows=2;i.maxLength=500;const n=btn(how('next'),'primary');n.disabled=true;i.oninput=()=>{n.disabled=i.value.trim().length<3};
    ${/* First what it does, in the server's words over exactly this row; the passkey is asked on its own tap. */ ""}
    n.onclick=async()=>{n.disabled=true;said.replaceChildren();const a=holdAct({action:'close_difference',target:x.id,other:await rxSha(x),path:at+'/sign-off',body:(note)=>({note}),live:()=>acts.isConnected,read:async()=>String(((await api('/v1/engine/reconciliation',{bg:true})).items||[]).some((d)=>d.id===x.id))});
      try{const h=await a.ask(i.value.trim());if(!h)return;const y=btn(rxw('b_face'),'sign','scan-face');y.onclick=()=>run(y,async()=>{const r=await a.confirm();if(!r.done)throw r.refused?r.error:new Error(how(r.lost?'lost':'cancelled'))},rxw('closed'));acts.replaceChildren(el('p','',h.says),y);y.focus()}
      catch(e){n.disabled=false;if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}};acts.replaceChildren(fld(rxw('note'),i),n);i.focus()};acts.append(b)}
  else if(rxMay(m)&&!x.mine){const b=btn(rxw('b_close'));b.onclick=()=>{const i=el('textarea','field');i.rows=2;i.maxLength=500;const y=btn(rxw('b_yes'),'primary');y.disabled=true;i.oninput=()=>{y.disabled=i.value.trim().length<3};
    y.onclick=()=>run(y,()=>api(at+'/sign-off',{method:'POST',body:{note:i.value.trim()}}),rxw('closed'));acts.replaceChildren(fld(rxw('note'),i),y);i.focus()};acts.append(b)}
  return el('li','',[el('b','',rxw(x.late?'late':'by',{day:dday(x.due_at.slice(0,10))})),dl([[rxw('books'),x.ledger],[rxw('bank'),x.outside],[rxw('ref'),x.ref,'mono']]),x.owner?el('p','sub',x.alone_ready?rxw('alone_now'):x.alone_from?rxw('alone',{when:stamp(x.alone_from)}):x.mine?rxw('mine'):rxw('taken',{who:x.owner})):null,acts,said])}
${/** The card; hidden while there is nothing, and where the company has no engine or it does not answer. */ ""}
function reconCard(){let m=null;const box=el('section','card panel');box.id='bank-differences';box.hidden=true;let most=5;
  const draw=async(said)=>{const xs=(await api('/v1/engine/reconciliation',{bg:true})).items||[];box.hidden=!xs.length&&!said;const rest=xs.length-most,b=rest>0?btn(rxw('more',{n:rest})):null;if(b)b.onclick=()=>{most+=20;draw().catch(()=>{})};
    box.replaceChildren(...[xs.length?el('h2','',rxw(xs.length===1?'h1':'hn',{n:xs.length})):null,xs.length?el('p','sub',rxw('p')):null,said?note(said,'ok'):null,xs.length?el('ul','rx',xs.slice(0,most).map((x)=>rxRow(x,m,draw))):null,b].filter(Boolean))};
  if(CFG.engine)me().then((x)=>{m=x;return m.demo?null:draw()}).catch(()=>{});return box}
`;

export const RECON_CSS = `
#bank-differences { margin-bottom: 20px; } .rx { list-style: none; margin: 0; padding: 0; } .rx > li { padding: 16px 0; border-top: 1px solid var(--border); } .rx > li:first-child { border-top: 0; } .rx > li:last-child { padding-bottom: 0; }
`;

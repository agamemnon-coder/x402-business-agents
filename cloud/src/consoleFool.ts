// "Fool Purser" (29 Dec 2026, the owner of the live pilot: "people do not want such a test, they want to check by tricking the
// bot, then they must be able to"; and of the Sandbox it stood in: "very busy"). One page with one question: which trap?
//
//   foolView()   #/fool: the traps as plain lines. A press makes one invoice with that trap in it (POST /v1/sandbox/generate,
//                trap; ./consoleLive.ts shows Purser at work on it) and the page says what the engine answered: found, with the
//                reason, or not found, which is as welcome to hear. Hidden text goes by way of a PDF (./consoleOwn.ts).
//
// Nothing is made before a press, and this page decides nothing: what was found is the engine's answer.

import { TRAPS } from "./consoleSandboxMore.js";

export const FOOL_WORDS = {
  en: {
    t: "Fool Purser", h: "Fool Purser.", p: "Pick a trap. Purser has to find it.", changed_iban: "Change the account number", lookalike: "Change one letter of the name", duplicate: "Send the same bill twice", inflated: "Make the total too high", urgent_email: "Push for a quick payment", hidden: "Hide text for the AI",
    got: "Caught.", name: "The name looks like {known}, but it is not.", not: "It got through.", not_p: "You fooled Purser. Tell me, so I can fix it.", again: "Another trap", see: "See the invoice", tell: "Tell Max", back: "Back",
  },
  nl: {
    t: "Fop Purser", h: "Fop Purser.", p: "Kies een valstrik. Purser moet hem vinden.", changed_iban: "Verander het rekeningnummer", lookalike: "Verander één letter in de naam", duplicate: "Stuur dezelfde twee keer", inflated: "Maak het totaal te hoog", urgent_email: "Vraag om snel te betalen", hidden: "Verstop tekst voor de AI",
    got: "Gevonden.", name: "De naam lijkt op {known}, maar is het niet.", not: "Hij kwam erdoor.", not_p: "Je hebt Purser gefopt. Vertel het me, dan los ik het op.", again: "Nog een valstrik", see: "Bekijk de factuur", tell: "Vertel het Max", back: "Terug",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const FOOL_JS = String.raw`
${/* --- Fool Purser (./consoleFool.ts) ------------------------------------------------------------------------------------- */""}
async function foolView(){
  const FO_W=` + json(FOOL_WORDS) + String.raw`[NL?'nl':'en'],TR=` + json(TRAPS) + String.raw`,live=running(),m=await me();if(!live())return;if(!inSandbox(m))return go('#/overview');title(FO_W.t);
  const box=el('div','sg-page'),said=el('div','fo-said');said.setAttribute('role','status');box.dataset.bare='1';view().replaceChildren(box);
  const top=(move)=>{if(!move)return;scrollTo(0,0);const h=box.querySelector('h1');h.tabIndex=-1;h.focus({preventScroll:true})};
  ${/* The seed that names what a trap's next press makes, kept while its answer was lost: pressed again it is the same invoice, never a second. */""}
  const seeds={};const pick=(move)=>{const all=[],row=(k,to)=>{const b=el(typeof to==='string'?'a':'button','fo-r',[el('span','',FO_W[k]),ic('arrow-right')]);b.id='fo-'+k;if(typeof to==='string')b.href=to;else{b.type='button';b.onclick=to;all.push(b)}return b};
    const trap=async(k)=>{for(const x of all)x.disabled=true;said.replaceChildren();
      try{let last=null;const seed=seeds[k]||(seeds[k]='fool-'+crypto.randomUUID());await liveMake({pack:'fraud_week',n:1,trap:k,seed},{done:async(rs)=>{engineStale();last=rs.at(-1)||null}});if(!live())return;if(!last)return;if(!last.answer||!last.answer.invoice)throw last.error||new Error(t('cs.no_answer'));delete seeds[k];await told(last.answer.invoice.id,k)}
      catch(e){if(!(e instanceof Expired)&&live())said.replaceChildren(note(wlSays(e),'bad'))}finally{for(const x of all)x.disabled=false}};
    said.replaceChildren();box.replaceChildren(el('div','fo',[el('h1','',FO_W.h),el('p','',FO_W.p),el('div','fo-l',[...TR.map((k)=>row(k,()=>trap(k))),row('hidden','#/own?take=trap')]),said,sgAside(FO_W.back,'#/welcome','fo-back')]));top(move)};
  ${/* What came of it, from the record itself: the invoice as the engine holds it now. */""}
  const told=async(id,k)=>{const ev=await wlSoft('/v1/engine/invoices');if(!live())return;const i=((ev&&ev.items)||[]).find((x)=>x.id===id);if(!i)return go('#/invoices/'+encodeURIComponent(id));
    ${/* One letter of the name: said of the name, where the check found it, and not of the account that is wrong as well. */""}
    const near=k==='lookalike'&&(i.findings||[]).flatMap((f)=>f&&f.signals||[]).find((x)=>x.code==='lookalike_vendor'&&x.on_file),got=wlHeld(i),st=sgStage(),at='#/invoices/'+encodeURIComponent(id);
    st.show({h:got?FO_W.got:FO_W.not,kids:[el('p','',got?near?FO_W.name.split('{known}').join(String(near.on_file)):heldWhy(i)+'.':FO_W.not_p)],go:got?sgGo(FO_W.again,()=>pick(true),'fo-again'):sgGo(FO_W.tell,()=>openFb('idea'),'fo-tell'),quiet:el('div','sg-qs',[sgAside(FO_W.see,at,'fo-see'),got?null:sgAside(FO_W.again,()=>pick(true),'fo-again')]),sheet:sgSheet(i,{as:got?'stop':''}),id});
    box.replaceChildren(st.el);top(true)};
  pick()}
`;

export const FOOL_CSS = `
${/* Fool Purser: a heading and lines, each one press. */""}
.fo { box-sizing: border-box; min-height: calc(100dvh - var(--top) - 110px); max-width: 900px; padding: clamp(28px, 7vh, 88px) var(--pad) 40px; display: grid; align-content: center; justify-items: start; } .signed-in #view .fo > h1 { margin: 0; font-size: clamp(38px, 5.2cqi, 72px); line-height: 1.04; font-weight: 730; font-stretch: 112%; letter-spacing: -.045em; } .fo > h1:focus { outline: none; } .signed-in #view .fo > p { margin: 14px 0 0; font-size: clamp(18px, 1.7cqi, 24px); line-height: 1.45; color: var(--muted); }
.fo-l { width: 100%; margin: clamp(20px, 4vh, 40px) 0 8px; border-bottom: 1px solid var(--border); } .signed-in #view .fo-r { box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; gap: 18px; width: 100%; min-height: clamp(58px, 8.4vh, 78px); padding: 8px 4px; border: 0; border-top: 1px solid var(--border); border-radius: 0; background: none; color: var(--text); font: 640 clamp(19px, 1.9cqi, 27px)/1.2 var(--face); letter-spacing: -.02em; text-align: left; text-decoration: none; cursor: pointer; }
.fo-r .ic svg { display: block; width: 26px; height: 26px; transition: transform .18s; } .fo-r:hover .ic svg { transform: translateX(6px); } .fo-r:active { opacity: .6; } .fo-r:disabled { opacity: .45; } .fo-said:not(:empty) { margin: 14px 0; }
@media (max-width: 760px) { .fo { min-height: calc(100dvh - var(--top) - 116px - env(safe-area-inset-bottom)); padding: 20px 20px 20px; } }
`;

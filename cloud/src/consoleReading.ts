// Look and reading (27 Dec 2026, the owner: "dark or light mode, and more accessibility options"): one card on Settings with
// what a person can set for their own eyes. Light, dark or as the device has it; the size of the words; more contrast; no
// movement; lines under links; and the Easy reading switch, which is several of these at once (./everyone.ts).
//
// Kept in this browser only (localStorage purser.look), sent to nobody, and put on <html> before anything is drawn
// (LOOK_KEPT_JS). The rules that read it stand in ./everyone.ts and, for the colours, wherever [data-theme] is read.

export const READING_WORDS = {
  en: {
    h: "Look and reading", theme: "Colours", theme_p: "As your device has them, or always light or dark.", t_: "As my device", t_light: "Light", t_dark: "Dark",
    size: "Size of the words", s_: "Normal", s_large: "Larger", s_huge: "Largest", contrast: "More contrast", contrast_p: "Grey words become full ink, and lines and the focus ring get heavier.",
    calm: "No movement", calm_p: "Nothing slides, fades or draws itself. The first minute shows its last picture at once.", links: "Underline links", links_p: "So a link never depends on colour.",
    kept: "Kept in this browser only, for this device.",
  },
  nl: {
    h: "Weergave en lezen", theme: "Kleuren", theme_p: "Zoals je apparaat ze heeft, of altijd licht of donker.", t_: "Zoals mijn apparaat", t_light: "Licht", t_dark: "Donker",
    size: "Grootte van de tekst", s_: "Normaal", s_large: "Groter", s_huge: "Grootst", contrast: "Meer contrast", contrast_p: "Grijze woorden worden volle inkt, en lijnen en de focusrand worden dikker.",
    calm: "Geen beweging", calm_p: "Niets schuift, vervaagt of tekent zichzelf. De eerste minuut toont meteen het laatste beeld.", links: "Links onderstrepen", links_p: "Dan hangt een link nooit af van kleur.",
    kept: "Alleen in deze browser bewaard, voor dit apparaat.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const READING_JS = String.raw`
${/* --- Look and reading (cloud/src/consoleReading.ts) ---------------------------------------------------------------------- */""}
const RD_W=` + json(READING_WORDS) + String.raw`,rdw=(k)=>RD_W[NL?'nl':'en'][k];
function readingCard(){
  const read=()=>{try{const o=JSON.parse(localStorage.getItem('purser.look')||'{}');return o&&typeof o==='object'?o:{}}catch(e){return {}}};
  const set=(k,v)=>{const o=read();if(v)o[k]=v;else delete o[k];try{localStorage.setItem('purser.look',JSON.stringify(o))}catch(e){}lookKept()};
  ${/* One of a few, as radio buttons: the arrow keys and a screen reader get them for free. */""}
  const few=(k,all)=>{const now=read()[k]||'',f=el('fieldset','rd-few',[el('legend','vh',rdw(k)),...all.map(([v,h])=>{const i=el('input','');i.type='radio';i.name='rd-'+k;i.value=v;i.checked=v===now;i.onchange=()=>set(k,v);return el('label','',[i,el('span','',h)])})]);return f};
  const flip=(k)=>{const i=settingsToggle('set-'+k,!!read()[k]);i.onchange=()=>set(k,i.checked?'on':'');return settingsRow(rdw(k),rdw(k+'_p'),i,{for:'set-'+k})};
  const e=settingsToggle('set-easy',easyOn());e.onchange=()=>easySet(e.checked);
  return settingsCard([settingsRow(rdw('theme'),rdw('theme_p'),few('theme',['','light','dark'].map((v)=>[v,rdw('t_'+v)]))),settingsRow(rdw('size'),null,few('size',['','large','huge'].map((v)=>[v,rdw('s_'+v)]))),
    flip('contrast'),flip('calm'),flip('links'),settingsRow(evw('easy'),evw('easy_sub'),e,{for:'set-easy',id:'easy-reading'}),el('p','sub',rdw('kept'))])}
`;

export const READING_CSS = `
.rd-few { display: inline-flex; flex-wrap: wrap; margin: 0; padding: 3px; border: 1px solid var(--border); border-radius: 11px; min-inline-size: 0; }
.rd-few label { position: relative; cursor: pointer; } .rd-few input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.rd-few span { display: grid; place-items: center; min-height: 38px; padding: 0 14px; border-radius: 8px; font-weight: 600; } .rd-few input:checked + span { background: var(--text); color: var(--bg); } .rd-few input:focus-visible + span { outline: 3px solid var(--accent); outline-offset: 2px; }
@media (forced-colors: active) { .rd-few input:checked + span { background: Highlight; color: HighlightText; } }
`;

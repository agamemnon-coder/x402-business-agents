// The piece of ./scanName.ts on an invoice's own page (../../src/console.ts MORE_IN_CONSOLE.invoice): the line of the scan as white
// paper, and under it the name on file, as large, so that two eyes go from letter to letter. It stands with the reasons why the
// invoice is held, before what to do about it; a page without those has it as a card. No button: it only shows. A reader of the
// screen hears what was read; the letters themselves take eyes.
const WORDS = {
  en: { h: "Are these the same letters?", h1: "Is every letter right?", scan: "On the scan", file: "On file", read: "Purser read", p: "One other letter is another company. If you see one, do not pay it.", p1: "This supplier is not on file. Look before you add it.", alt: "The supplier's name, cut out of the scan" },
  nl: { h: "Zijn dit dezelfde letters?", h1: "Klopt elke letter?", scan: "Op de scan", file: "Bij ons bekend", read: "Purser las", p: "Eén andere letter is een ander bedrijf. Zie je er een, betaal dan niet.", p1: "Deze leverancier is nog niet bekend. Kijk voor je hem toevoegt.", alt: "De naam van de leverancier, uit de scan geknipt" },
} as const;

const JS = String.raw`
const SCN_W=` + JSON.stringify(WORDS) + String.raw`;
async function scanNameCard(i,split){
  if(!S||S.guest||!['needs_review','blocked','needs_vendor'].includes(i.status)||!(i.findings||[]).some((f)=>f.code==='read_from_scan'))return;
  let d=null;try{d=await api('/v1/scan-name/invoices/'+encodeURIComponent(i.id))}catch(e){if(e instanceof Expired)throw e;return}
  const st=split.querySelector('.stack');if(!d||!d.png||!st||!split.isConnected)return;
  const w=SCN_W[NL?'nl':'en'],img=el('img','scn-i');img.src='data:image/png;base64,'+d.png;img.alt=w.alt;
  const line=(a,b,c)=>el('div',c,[el('dt','',a),el('dd','',b)]);
  const why=document.querySelector('#ways .ways-why'),card=el(why?'li':'section',why?'scn':'card panel scn',[el(why?'h3':'h2','scn-h',d.on_file?w.h:w.h1),el('dl','',[line(w.scan,img,'scn-p'),d.on_file?line(w.file,d.on_file,'scn-n'):null,d.read&&d.read!==d.on_file?line(w.read,d.read,d.on_file?'scn-r':'scn-n'):null].filter(Boolean)),el('p','',d.on_file?w.p:w.p1)]);
  card.id='scan-name';if(why)why.append(card);else st.prepend(card)}
async function moreInvoice(i,doc,split){__BEFORE__;await scanNameCard(i,split)}
`;
/** The page's script with this card on it, beside what another part put there. */
export const withScanName = (before: string): string => before.replace("function moreInvoice(", "function moreInvoiceBefore(") + JS.replace("__BEFORE__", before ? "moreInvoiceBefore(i,doc,split)" : "");

export const SCAN_NAME_CSS = `
.ways-why li.scn{display:block;margin-top:8px;padding:20px 0 4px}.signed-in #view .scn-h{margin:0;font-size:21px;line-height:1.25}
.scn dl{margin:14px 0 0;display:grid;gap:16px}.scn dt{color:var(--muted);font-size:15px;line-height:1.3}.scn dd{margin:6px 0 0}
.scn-p dd{background:#fff;border-radius:10px;padding:10px 12px;box-shadow:0 1px 2px rgba(10,24,38,.16),0 8px 22px rgba(10,24,38,.12)}.scn-i{display:block;width:100%;height:auto;max-height:96px;object-fit:contain;object-position:left center}
.scn-n dd{padding:0 12px;font-size:clamp(20px,6.2vw,30px);line-height:1.2;font-weight:600;letter-spacing:.015em;font-variant-ligatures:none;overflow-wrap:anywhere}.scn-r dd{padding:0 12px;font-size:18px;overflow-wrap:anywhere}.signed-in #view .scn>p{margin:16px 0 0;font-size:17px;line-height:1.45}
@media (forced-colors:active){.scn-p dd{border:1px solid CanvasText}}`;

// Max, founder of Purser, small: the photo in a ring, the name, and what they are. The thank-you of the welcome (./consoleOpening.ts)
// and "Your pilot" (./consolePilotHub.ts) show it. (Until 29 Dec 2026 ten example invoices stood here too, for the film and the
// tour; the owner found them staged, and the film shows a practice invoice as the Sandbox really makes it.)
import { MAKER_PHOTO } from "./makerPhoto.js";

export const FOUNDER_JS = String.raw`
${/** Max, small: the photo in a ring, the name, and what they are. */""}
const PX_MAX="` + MAKER_PHOTO + String.raw`";
const poMax=()=>{const i=el('img','');i.src=PX_MAX;i.alt='';i.width=i.height=72;return el('div','po-max',[el('span','po-face',i),el('span','po-who',[el('b','','Max Geurtsen'),el('span','',NL?'Oprichter van Purser':'Founder of Purser')])])};
`;

export const FOUNDER_CSS = `
.po-max { display: flex; align-items: center; gap: 16px; } .po-face { flex: none; display: block; width: 78px; height: 78px; padding: 3px; border-radius: 50%; background: var(--line); } .po-face img { display: block; width: 100%; height: 100%; border-radius: 50%; object-fit: cover; } .po-who { display: grid; gap: 2px; } .po-who b { font-size: 20px; font-weight: 680; letter-spacing: -.02em; } .po-who span { font-size: 16px; }
`;

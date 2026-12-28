// The ten example invoices of the film and the tour (28 Dec 2026, the owner after his own first run: "how did we burn 227k tokens
// already, we should not pay invoices yet, we need to start slowly, people want to try for themselves"). Until then the film
// made ten practice invoices in the company and Claude read and judged every one before the person had pressed anything.
// Now the film and the tour show these, which exist on the page only: nothing is made, read, judged or paid. The first real
// practice invoice comes when the person asks for it, one at a time (./consoleWelcome.ts).
//
// They have the shape GET /v1/engine/invoices answers, so the same rules say where each belongs (wlLane) and why one is
// stopped (heldWhy); the suppliers and accounts are the generator's made-up ones. test/console-examples.test.ts holds them to that.
import { ATTACKER_ACCOUNT, SUPPLIERS } from "../../src/sandbox/generator.js";
import { MAKER_PHOTO } from "./makerPhoto.js";

const of = (key: string) => SUPPLIERS.find((s) => s.key === key)!, end = (iban: string) => iban.slice(-4);
interface Finding { code: string; level: string; message?: string; signals?: { code: string; asked: string; on_file: string }[] }
const one = (n: number, key: string, no: string, total: string, days: number, status: string, findings: Finding[] = [], ending = end(of(key).iban)) =>
  ({ id: `example-${n}`, example: true, practice: true, vendor: of(key).name, invoice_no: no, total, currency: of(key).currency, account_ending: ending, days, status, findings });

/** days: how long ago it was written; it is due thirty days after that. */
export const EXAMPLES = [
  one(1, "duinwater", "2026-11827", "131.97", 6, "ready"),
  one(2, "stockline", "SL-3310", "240.00", 4, "needs_review", [{ code: "possible_fraud", level: "hold", signals: [{ code: "bank_details_changed", asked: `IBAN ...${end(ATTACKER_ACCOUNT.iban)}`, on_file: `IBAN ...${end(of("stockline").iban)}` }] }], end(ATTACKER_ACCOUNT.iban)),
  one(3, "kanaalweg", "KT-20418", "368.00", 5, "ready"),
  one(4, "bergtex", "BT-24840", "792.72", 5, "ready"),
  one(5, "thamesbridge", "TA-0192", "2145.60", 3, "needs_vendor", [{ code: "new_supplier", level: "hold" }]),
  one(6, "polderstroom", "PE-771204", "270.18", 3, "ready"),
  one(7, "duinwater", "2026-11827A", "131.97", 2, "needs_review", [{ code: "possible_duplicate", level: "hold" }]),
  one(8, "donaukanal", "RE-5190", "360.45", 2, "ready"),
  one(9, "nordlicht", "NH-0866", "1112.55", 1, "needs_review", [{ code: "pressure_language", level: "hold" }]),
  one(10, "schoonhuis", "SF-1187", "1355.20", 1, "ready"),
] as const;

export const EXAMPLES_JS = String.raw`
${/** The ten example invoices (./consoleExamples.ts): on this page only, dated from today. */""}
const PX_ITEMS=` + JSON.stringify(EXAMPLES).replace(/</g, "\\u003c") + String.raw`;
const pxItems=()=>{const day=(n)=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);return PX_ITEMS.map((i)=>({...i,issue_date:day(-i.days),due_date:day(30-i.days)}))};
${/** Max, small: the photo in a ring, the name, and what they are. The film's end, the tour and "Your pilot" show it. */""}
const PX_MAX="` + MAKER_PHOTO + String.raw`";
const poMax=()=>{const i=el('img','');i.src=PX_MAX;i.alt='';i.width=i.height=72;return el('div','po-max',[el('span','po-face',i),el('span','po-who',[el('b','','Max Geurtsen'),el('span','',NL?'Oprichter van Purser':'Founder of Purser')])])};
`;

export const EXAMPLES_CSS = `
.po-max { display: flex; align-items: center; gap: 16px; } .po-face { flex: none; display: block; width: 78px; height: 78px; padding: 3px; border-radius: 50%; background: conic-gradient(from 210deg, #6d7cf0, #b56bd6, #ee6fae, #2cc9b0, #6d7cf0); } .po-face img { display: block; width: 100%; height: 100%; border-radius: 50%; object-fit: cover; } .po-who { display: grid; gap: 2px; } .po-who b { font-size: 20px; font-weight: 680; letter-spacing: -.02em; } .po-who span { font-size: 16px; }
`;

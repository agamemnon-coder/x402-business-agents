// What each made-up supplier prints around its invoices (29 Dec 2026, the owner: "I want to see real invoices, not fake slick
// ones"): its house style, its registration, its phone and small print, and what it says of each thing it sells. The same
// supplier always prints the same, so a lookalike or a changed account is found the way a person finds it: beside the
// supplier's other invoices. Data only; src/engine/sandboxLayouts.ts draws with it.
//
// Nothing here can belong to a real firm: company numbers no register has given out, telephone numbers no network can
// connect (the ranges kept for film and television, or a subscriber number that starts with a nought), .example
// addresses. No bank account stands here: the only one on a document is the invoice's own (src/sandbox/generator.ts).
import { rng, type SandboxInvoice } from "./generator.js";

export const STYLES = ["letter", "waybill", "word", "utility", "receipt", "conseil", "partner", "plain"] as const;
export type Style = (typeof STYLES)[number];

export interface House {
  style: Style;
  /** Its one colour, for its mark and little else. */
  ink: string;
  /** Which drawn mark (src/engine/sandboxLayouts.ts MARKS). */
  mark: "weave" | "bars" | "frame" | "lanes" | "hex" | "drop" | "bolt" | "stack" | "chevron" | "ring" | "none";
  phone: string;
  web: string;
  mail: string;
  /** Its registrations, a line each. */
  register: readonly string[];
  /** Who runs it or signs for it. */
  person?: string;
  /** The small print, a line each; {days}: how many days the invoice itself gives, from its own dates. */
  small: readonly string[];
  /** Of each thing it sells: its article number, its unit (one|several), and what stands under it in small letters. */
  sells: Readonly<Record<string, { art?: string; unit?: string; more?: string }>>;
}

/** By the VAT number, which an impostor copies with the rest of the letterhead. */
const HOUSES: Readonly<Record<string, House>> = {
  DE123456789: { style: "letter", ink: "#2f4a3c", mark: "weave", phone: "0176 04069 012", web: "www.bergtex-textil.example", mail: "rechnung@bergtex-textil.example", register: ["Amtsgericht Stuttgart", "HRB 998214", "Steuernummer: 78/099/04417"], person: "Geschäftsführerin: Petra Lindner",
    small: ["Zahlungsbedingungen: {days} Tage netto, ohne Abzug", "Mängel bitte innerhalb von 8 Tagen melden.", "Die Ware bleibt bis zur vollständigen Bezahlung unser Eigentum."],
    sells: {
      "Leinenstoff natur, 50 m Rolle": { art: "LN-1502", unit: "Rolle|Rollen", more: "Breite 150 cm, 245 g/m²" }, "Leinenstoff sand, 50 m Rolle": { art: "LN-1504", unit: "Rolle|Rollen", more: "Breite 150 cm, 245 g/m²" },
      "Leinenstoff anthrazit, 50 m Rolle": { art: "LN-1511", unit: "Rolle|Rollen", more: "Breite 150 cm, 245 g/m²" }, "Leinenstoff weiß, 50 m Rolle": { art: "LN-1501", unit: "Rolle|Rollen", more: "Breite 150 cm, 245 g/m²" },
      "Baumwollköper schwarz, 50 m Rolle": { art: "BK-0390", unit: "Rolle|Rollen", more: "Breite 148 cm, 310 g/m²" }, "Baumwollköper marine, 50 m Rolle": { art: "BK-0372", unit: "Rolle|Rollen", more: "Breite 148 cm, 310 g/m²" },
      "Baumwollköper oliv, 50 m Rolle": { art: "BK-0365", unit: "Rolle|Rollen", more: "Breite 148 cm, 310 g/m²" }, "Leinengarn Nm 12, 1-kg-Kone": { art: "LG-0120", unit: "Kone|Konen" },
      "Leinengarn Nm 12, 1-kg-Kone, gebleicht": { art: "LG-0121", unit: "Kone|Konen" }, "Leinengarn Nm 12, 1-kg-Kone, schwarz": { art: "LG-0129", unit: "Kone|Konen" },
      "Leinengarn Nm 12, 1-kg-Kone, dunkelblau": { art: "LG-0127", unit: "Kone|Konen" },
    } },
  DE287654321: { style: "letter", ink: "#a8231c", mark: "bars", phone: "0176 04069 048", web: "www.nordlicht-hardware.example", mail: "buchhaltung@nordlicht-hardware.example", register: ["Amtsgericht Bremen", "HRB 99817 HB", "Steuernummer: 60/099/02817"], person: "Geschäftsführer: H. Behrens",
    small: ["Zahlungsbedingungen: {days} Tage netto, kein Skonto", "Reklamationen bitte innerhalb von 8 Tagen."],
    sells: { 'Notebook 14", 32 GB, Testgerät': { art: "10-4417", unit: "Stück", more: "i5, 512 GB SSD, Tastatur DE" }, "USB-C Dockingstation": { art: "10-2208", unit: "Stück", more: "2 x HDMI, 96 W" }, 'Monitor 27" QHD': { art: "10-3127", unit: "Stück", more: "2560 x 1440, höhenverstellbar" }, "Patchkabel Cat 6, 3 m": { art: "20-0603", unit: "Stück" }, "Tastatur USB, DE": { art: "20-1140", unit: "Stück" }, "Headset USB": { art: "20-1722", unit: "Stück" }, Versandkosten: { art: "90-0001", unit: "psch" } } },
  ATU12345675: { style: "letter", ink: "#6a4a1f", mark: "frame", phone: "+43 1 012 48 17", web: "www.donaukanal-buero.example", mail: "rechnung@donaukanal-buero.example", register: ["Handelsgericht Wien", "FN 998417 k", "Gerichtsstand Wien"],
    small: ["Zahlungsbedingungen: {days} Tage netto", "Vielen Dank für Ihren Auftrag."],
    sells: { "Bürostuhl ergonomisch": { art: "BS-220", unit: "Stk", more: "Stoff anthrazit, Rollen für Hartboden" }, "Schreibtisch höhenverstellbar": { art: "ST-160", unit: "Stk", more: "160 x 80 cm, Eiche" }, "Lieferung und Montage": { art: "LM-1", unit: "psch" }, "Rollcontainer, 3 Laden": { art: "RC-030", unit: "Stk", more: "abschließbar, lichtgrau" }, "Schreibtischlampe LED": { art: "SL-014", unit: "Stk" }, "Kopierpapier A4, 80 g": { art: "KP-080", unit: "Krt", more: "Karton zu 2.500 Blatt" } } },
  NL123456782B01: { style: "waybill", ink: "#1d3f73", mark: "lanes", phone: "030 - 012 34 18", web: "www.kanaalweg-transport.example", mail: "facturen@kanaalweg-transport.example", register: ["KvK 99812047"],
    small: ["Betalingstermijn: {days} dagen na factuurdatum", "Vervoersvoorwaarden: AVC 2002, CMR", "Reclames binnen 8 dagen."],
    sells: { "Internationaal palletvervoer Utrecht–Antwerpen": { unit: "rit|ritten" }, "Laad- en lostijd": { unit: "uur" }, Brandstoftoeslag: { unit: "post" }, "Tolheffing België": { unit: "post" }, "Internationaal palletvervoer Antwerpen–Utrecht": { unit: "rit|ritten" }, "Omruil europallets": { unit: "stuk|stuks" } } },
  BE0123456749: { style: "waybill", ink: "#0d5c75", mark: "hex", phone: "+32 3 012 48 17", web: "www.scheldefrigo.example", mail: "invoices@scheldefrigo.example", register: ["RPR Antwerpen 0123.456.749"],
    small: ["Payment terms: {days} days from invoice date"],
    sells: { "Refrigerated groupage, Antwerp to Rotterdam": { unit: "trip|trips" }, "Cold storage": { unit: "pallet/wk" }, "Diesel surcharge": { unit: "lot" }, "Toll charges, Belgium": { unit: "lot" }, "Waiting time": { unit: "hour|hours" }, "Temperature report": { unit: "pc" } } },
  NL862349510B01: { style: "word", ink: "#1f5f9e", mark: "none", phone: "071 - 012 34 88", web: "www.schoonhuis.example", mail: "administratie@schoonhuis.example", register: ["KvK 99840316"], person: "Marjan van Dalen, administratie",
    small: ["Betalingstermijn: {days} dagen na factuurdatum"],
    sells: { Kantoorschoonmaak: { unit: "uur" }, "Glasbewassing buitenzijde": { unit: "keer" }, "Handzeep, papier en vuilniszakken": { unit: "doos|dozen" }, "Dieptereiniging keuken": { unit: "keer" }, "Schoonloopmatten": { unit: "mat|matten" } } },
  NL004495445B01: { style: "utility", ink: "#0f6f9c", mark: "drop", phone: "071 - 012 34 01", web: "www.duinwater.example", mail: "klantenservice@duinwater.example", register: ["KvK 99806651"],
    small: ["Vragen over deze factuur? Bel 071 012 34 01.", "Zie www.duinwater.example voor onze voorwaarden."],
    sells: { Drinkwater: { unit: "m³" }, "Belasting op leidingwater": { unit: "m³" }, "Vastrecht aansluiting": { unit: "mnd" }, "Huur watermeter": { unit: "mnd" } } },
  NL859635227B01: { style: "utility", ink: "#b4570c", mark: "bolt", phone: "0320 - 01 23 41", web: "www.polderstroom.example", mail: "facturen@polderstroom.example", register: ["KvK 99827733"],
    small: ["Vragen over deze factuur? Bel 0320 01 23 41.", "Zie www.polderstroom.example voor onze voorwaarden."],
    sells: { Elektriciteit: { unit: "kWh" }, Energiebelasting: { unit: "kWh" }, Netbeheerkosten: { unit: "mnd" }, "Vaste leveringskosten": { unit: "mnd" }, "Huur meter": { unit: "mnd" } } },
  DE811234567: { style: "receipt", ink: "#3b3f8f", mark: "stack", phone: "+49 30 23125 014", web: "stockline-data.example", mail: "billing@stockline-data.example", register: ["Amtsgericht Charlottenburg HRB 990417 B"],
    small: ["Payment terms: {days} days net", "Questions? billing@stockline-data.example"],
    sells: { "Stock data licence, monthly": { more: "Licence no. SD-20418, daily feed" } } },
  IE6388047V: { style: "receipt", ink: "#0f7a5a", mark: "chevron", phone: "+353 20 910 0418", web: "cloudvane.example", mail: "billing@cloudvane.example", register: ["Registered in Ireland no. 998204"],
    small: ["Payment terms: {days} days net", "This invoice was generated automatically."],
    sells: {} },
  FR40123456789: { style: "conseil", ink: "#7a2f3b", mark: "ring", phone: "04 65 71 20 18", web: "atelier-lumiere.example", mail: "facturation@atelier-lumiere.example", register: ["SARL au capital de 8 000 €", "RCS Lyon 123 456 789", "Code APE 7022Z"], person: "Claire Aubrac",
    small: ["Conditions de paiement : {days} jours, sans escompte", "Pénalités de retard : 3 fois le taux légal", "Indemnité forfaitaire de recouvrement : 40 €"],
    sells: { "Conseil en organisation financière": { unit: "jour|jours" }, "Atelier de clôture mensuelle": { unit: "demi-j." }, "Revue du plan de trésorerie": { unit: "jour|jours" }, "Hébergement à Utrecht": { unit: "nuit|nuits" }, "Frais de déplacement Lyon–Utrecht": { unit: "forfait" } } },
  GB123456789: { style: "partner", ink: "#22314f", mark: "none", phone: "020 7946 0182", web: "www.thamesbridge.example", mail: "accounts@thamesbridge.example", register: ["Registered in England and Wales no. 99081427"], person: "E. Whitcombe",
    small: ["Payment terms: {days} days from invoice date"],
    sells: { "Treasury analytics": { unit: "day|days" }, "Written report and presentation": { unit: "item" }, "Cash forecast model review": { unit: "day|days" }, "Travel and subsistence": { unit: "item" } } },
};
/** An invoice somebody typed, or another program sent: as a bookkeeping program prints it. It borrows nobody's letterhead. */
const PLAIN: House = { style: "plain", ink: "#3c4654", mark: "none", phone: "", web: "", mail: "", register: [], small: [], sells: {} };

export const houseOf = (i: SandboxInvoice): House => (i.scenario === "submitted" ? PLAIN : HOUSES[i.supplier.vatId] ?? PLAIN);

/** What a document names beside its amounts: made up, and the same whenever this invoice is printed. */
export interface Particulars {
  /** The customer's number at this supplier: the same on every invoice of it to this company. */
  customer: string; order: string; delivery: string; delivered: string; plate: string; trailer: string; pallets: number; kilos: number; meter: string; ean: string; from: number; period: { from: string; to: string };
}
const DAY = 86_400_000, isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A copy under a new number (src/sandbox/generator.ts duplicate) names the same order and the same delivery: that is how a person sees it is one. */
export function particularsOf(i: SandboxInvoice, billTo: string): Particulars {
  const c = rng(`customer|${i.supplier.vatId}|${billTo}`), r = rng(`paper|${i.supplier.vatId}|${i.issueDate}|${i.lines.map((l) => `${l.description}|${l.qty}|${l.unitCents}`).join("|")}`);
  const n = (f: () => number, lo: number, hi: number) => lo + Math.floor(f() * (hi - lo + 1)), issued = Date.parse(`${i.issueDate}T00:00:00Z`), [y, m] = i.issueDate.split("-").map(Number) as [number, number];
  // A bill for a month is made after it: the one before the invoice's own.
  const last = Date.UTC(y, m - 1, 0), months = i.supplier.vatId === "NL004495445B01" ? 3 : 1, first = Date.UTC(new Date(last).getUTCFullYear(), new Date(last).getUTCMonth() - months + 1, 1);
  return {
    customer: String(n(c, 10_200, 48_900)), meter: `${n(c, 10, 99)}0${n(c, 10_000, 99_999)}`, ean: `871600 ${n(c, 1000, 9999)} ${n(c, 1000, 9999)} ${n(c, 1000, 9999)}`,
    order: String(n(r, 4_100, 9_800)), delivery: String(n(r, 81_000, 89_900)), delivered: isoDay(issued - n(r, 1, 4) * DAY),
    // Letters no country puts on a plate of this kind.
    plate: `BQ-${n(r, 10, 99)}-CX`, trailer: `OQ-${n(r, 10, 99)}-CB`, pallets: n(r, 6, 22), kilos: n(r, 210, 890) * 10, from: n(r, 11_000, 84_000),
    period: { from: isoDay(first), to: isoDay(last) },
  };
}

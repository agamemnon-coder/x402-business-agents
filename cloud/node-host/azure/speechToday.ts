// "Read me what waits today" (./speech.ts), for a CFO who is walking or cannot see well: written by code from the company's own
// records, with no model, the same rule as Ask Purser's own answer (../../src/ask/own.ts). Each line belongs to one invoice, so the
// page shows the one that is being read. A supplier's name is text and nothing more; no account number is in it.
import { INVOICES_MOST, waitsNow, type Waiting } from "../../src/ask/own.js";
import type { TenantDb } from "../../src/tenant.js";
import type { SpeechLang } from "./speechAzure.js";

export interface TodayItem extends Waiting { /** unsure: it was sent and no answer came, so it may be paid already. Never called held, or not paid. sent_back: the own bank sent the money back; never called that either. */ state: "sign" | "unsure" | "sent_back" | "held" }
export interface TodayLine { text: string; item?: TodayItem }
export interface TodayRead { lines: TodayLine[]; sign: number; unsure: number; back: number; held: number; /** There are more invoices than were looked at, so the counts may be too low. */ more: boolean }

const EACH = { sign: 5, unsure: 3, back: 3, held: 3 };
const day = (iso: string, l: SpeechLang): string => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString(l === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
export const money = (cur: string, cents: number, l: SpeechLang): string => `${cur === "EUR" ? "€" : `${cur} `}${(cents / 100).toLocaleString(l === "nl" ? "nl-NL" : "en-GB", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const NUMBER = { en: ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"], nl: ["Geen", "Eén", "Twee", "Drie", "Vier", "Vijf", "Zes", "Zeven", "Acht", "Negen", "Tien"] } as const;
const count = (n: number, l: SpeechLang): string => NUMBER[l][n] ?? String(n);

/** `today`: YYYY-MM-DD, for what is late. */
export async function readToday(db: TenantDb, l: SpeechLang, today: string): Promise<TodayRead> {
  const { sign, unsure, back, held, more } = await waitsNow(db, l), nl = l === "nl", lines: TodayLine[] = [];
  const most = INVOICES_MOST.toLocaleString(nl ? "nl-NL" : "en-GB"), bound = !more ? "" : nl ? ` Ik keek naar de eerste ${most} facturen, dus het kunnen er meer zijn.` : ` I looked at the first ${most} invoices, so there may be more.`;
  // The one that is due first comes first.
  sign.sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9"));
  const sum = new Map<string, number>();
  for (const w of sign) sum.set(w.currency, (sum.get(w.currency) ?? 0) + w.cents);
  const total = [...sum].map(([c, v]) => money(c, v, l)).join(nl ? " en " : " and ");
  lines.push({ text: (!sign.length ? (nl ? "Er wacht niets op je handtekening." : "Nothing waits for your signature.")
    : nl ? `${count(sign.length, l)} ${sign.length === 1 ? "factuur wacht" : "facturen wachten"} op je handtekening${sign.length > 1 ? `, samen ${total}` : ""}.`
      : `${count(sign.length, l)} ${sign.length === 1 ? "invoice waits" : "invoices wait"} for your signature${sign.length > 1 ? `, ${total} together` : ""}.`) + bound });
  for (const w of sign.slice(0, EACH.sign)) {
    const late = !!w.due && w.due.slice(0, 10) < today;
    lines.push({ text: `${w.vendor}, ${money(w.currency, w.cents, l)}${w.due ? (nl ? `, ${late ? "had betaald moeten zijn op" : "te betalen voor"} ${day(w.due, l)}` : `, ${late ? "was due on" : "due on"} ${day(w.due, l)}`) : ""}.`, item: { ...w, state: "sign" } });
  }
  if (sign.length > EACH.sign) lines.push({ text: nl ? `En nog ${sign.length - EACH.sign}.` : `And ${sign.length - EACH.sign} more.` });
  if (unsure.length) {
    const one = unsure.length === 1, n = count(unsure.length, l);
    lines.push({ text: nl ? `${n} ${one ? "betaling kan" : "betalingen kunnen"} al gedaan zijn. Kijk eerst bij de bank, en betaal ${one ? "hem" : "ze"} niet nog een keer.` : `${n} ${one ? "payment" : "payments"} may have been made already. Look at the bank first, and do not pay ${one ? "it" : "them"} again.` });
    for (const w of unsure.slice(0, EACH.unsure)) lines.push({ text: `${w.vendor}, ${money(w.currency, w.cents, l)}. ${nl ? "Hij kan al betaald zijn." : "It may have been paid already."}`, item: { ...w, state: "unsure" } });
    if (unsure.length > EACH.unsure) lines.push({ text: nl ? `En nog ${unsure.length - EACH.unsure}.` : `And ${unsure.length - EACH.unsure} more.` });
  }
  if (back.length) {
    const one = back.length === 1, n = count(back.length, l).toLowerCase();
    lines.push({ text: nl ? `Van ${n} ${one ? "betaling" : "betalingen"} stuurde je bank het geld terug.` : `Your bank sent the money of ${n} ${one ? "payment" : "payments"} back.` });
    for (const w of back.slice(0, EACH.back)) lines.push({ text: `${w.vendor}, ${money(w.currency, w.cents, l)}. ${w.why ?? ""}.`, item: { ...w, state: "sent_back" } });
    if (back.length > EACH.back) lines.push({ text: nl ? `En nog ${back.length - EACH.back}.` : `And ${back.length - EACH.back} more.` });
  }
  if (held.length) {
    lines.push({ text: nl ? `${count(held.length, l)} ${held.length === 1 ? "factuur wordt" : "facturen worden"} vastgehouden. Daar wordt niets van betaald.` : `${count(held.length, l)} ${held.length === 1 ? "invoice is" : "invoices are"} held. Nothing of that is paid.` });
    for (const w of held.slice(0, EACH.held)) lines.push({ text: `${w.vendor}, ${money(w.currency, w.cents, l)}. ${w.why ?? ""}`.replace(/\s*\.?\s*$/, "."), item: { ...w, state: "held" } });
    if (held.length > EACH.held) lines.push({ text: nl ? `En nog ${held.length - EACH.held}.` : `And ${held.length - EACH.held} more.` });
  }
  if (sign.length) lines.push({ text: nl ? "Tekenen doe je zelf, in Purser. Met je stem kan dat niet." : "You sign yourself, in Purser. Your voice can't." });
  return { lines, sign: sign.length, unsure: unsure.length, back: back.length, held: held.length, more };
}
